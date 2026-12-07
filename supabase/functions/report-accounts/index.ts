// Edge Function: report-accounts (S9.1 / M9.7 — Módulo 9 iteración 2)
// REQUIERE JWT + rol administrador. CRUD de external_accounts con la
// contraseña cifrada AES-GCM (PB_ENCRYPT_KEY): la tabla NO tiene policies
// (solo la service role escribe/cifra — decisión 9.18) y la lectura del
// tablero es la función fn_v9_external_accounts(). Al cambiar username o
// contraseña se invalida la sesión pb_session cacheada (el próximo resolve
// re-loguea con lo nuevo). La auditoría la hace el trigger de la BD
// (entity_type 'external_account') — esta función jamás registra la
// contraseña ni la devuelve.
import { requireActor, svcClient } from "../_shared/roles.ts";
import { corsHeaders, jsonResponse } from "../_shared/cookies.ts";
import { encryptSecret } from "../_shared/pbweb.ts";

const svc = svcClient();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Body = {
  action?: "create" | "update" | "delete";
  userId?: unknown;
  pbUsername?: unknown;
  pbPassword?: unknown;
  isActive?: unknown;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders(req) });
  if (req.method !== "POST") return jsonResponse(req, { error: "method_not_allowed" }, 405);

  const actor = await requireActor(req, ["administrador"]);
  if (actor.kind === "denied") {
    return jsonResponse(req, { error: "forbidden", message: actor.message }, actor.status);
  }

  const body = (await req.json().catch(() => null)) as Body | null;
  const action = body?.action;
  const userId = typeof body?.userId === "string" ? body.userId.trim() : "";
  if (!["create", "update", "delete"].includes(action ?? "")) {
    return jsonResponse(req, { error: "validation", message: "Acción inválida." }, 400);
  }
  if (!UUID_RE.test(userId)) {
    return jsonResponse(req, { error: "validation", message: "Usuario inválido." }, 400);
  }

  try {
    if (action === "create") {
      const pbUsername = typeof body?.pbUsername === "string" ? body.pbUsername.trim() : "";
      const pbPassword = typeof body?.pbPassword === "string" ? body.pbPassword : "";
      if (!pbUsername) {
        return jsonResponse(req, { error: "validation", message: "Falta el username en la web." }, 400);
      }
      if (!pbPassword) {
        return jsonResponse(req, { error: "validation", message: "Falta la contraseña." }, 400);
      }
      const enc = await encryptSecret(pbPassword);
      const { error } = await svc.from("external_accounts").insert({
        user_id: userId,
        pb_username: pbUsername,
        pb_password_enc: enc,
        is_active: true,
        created_by: actor.userId,
      });
      if (error) {
        if (error.code === "23505") {
          return jsonResponse(req, {
            error: "conflict", message: "Ese usuario ya tiene una cuenta vinculada.",
          }, 409);
        }
        throw new Error(`Alta de cuenta: ${error.message}`);
      }
      return jsonResponse(req, { ok: true });
    }

    const { data: existing, error: exErr } = await svc
      .from("external_accounts")
      .select("user_id")
      .eq("user_id", userId)
      .maybeSingle();
    if (exErr) throw new Error(`Cuenta: ${exErr.message}`);
    if (!existing) {
      return jsonResponse(req, { error: "not_found", message: "La cuenta no existe." }, 404);
    }

    if (action === "delete") {
      const { error } = await svc.from("external_accounts").delete().eq("user_id", userId);
      if (error) throw new Error(`Baja de cuenta: ${error.message}`);
      // external_sessions cae en cascada (FK ON DELETE CASCADE)
      return jsonResponse(req, { ok: true });
    }

    // --- update ---
    const patch: Record<string, unknown> = {};
    let invalidateSession = false;
    if (body?.pbUsername !== undefined) {
      const pbUsername = typeof body.pbUsername === "string" ? body.pbUsername.trim() : "";
      if (!pbUsername) {
        return jsonResponse(req, { error: "validation", message: "El username no puede estar vacío." }, 400);
      }
      patch.pb_username = pbUsername;
      invalidateSession = true;
    }
    if (body?.pbPassword !== undefined) {
      const pbPassword = typeof body.pbPassword === "string" ? body.pbPassword : "";
      if (!pbPassword) {
        return jsonResponse(req, { error: "validation", message: "La contraseña no puede estar vacía." }, 400);
      }
      patch.pb_password_enc = await encryptSecret(pbPassword);
      invalidateSession = true;
    }
    if (body?.isActive !== undefined) {
      patch.is_active = body.isActive === true;
    }
    if (Object.keys(patch).length === 0) {
      return jsonResponse(req, { error: "validation", message: "Sin cambios para aplicar." }, 400);
    }

    const { error } = await svc.from("external_accounts")
      .update(patch).eq("user_id", userId);
    if (error) throw new Error(`Actualizar cuenta: ${error.message}`);

    if (invalidateSession) {
      // credenciales nuevas → el próximo resolve re-loguea (9.18)
      await svc.from("external_sessions").delete().eq("user_id", userId);
    }
    return jsonResponse(req, { ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return jsonResponse(req, { error: "account_failed", message: msg }, 500);
  }
});
