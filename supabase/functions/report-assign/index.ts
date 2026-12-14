// Edge Function: report-assign (F9.10 — Módulo 9, decisión 9.30)
// REQUIERE JWT + rol administrador | mantenimiento (el técnico NO asigna).
// Proxy de la web externa — la web exige cookie pb_session y no sirve
// CORS, así que el front jamás la llama directo (patrón report-resolve):
//   GET  ?action=list                → GET  /api/users/assignable
//                                       (grupo "maintenance")
//   POST {reportId, assignedTo:[u]}  → PATCH /api/reports/<id>/assign
// Re-valida el reporte server-side (404 / 409 ya resuelto) y usa la
// identidad del usuario que asigna con fallback a la cuenta del scraper
// (9.18). La asignación vive SOLO en la web externa: esta función NO
// escribe en el CMMS — assignedTo/At/By llegan en raw con el sync (60 s)
// y M9.5 los muestra como indicador.
import { requireActor, svcClient } from "../_shared/roles.ts";
import { corsHeaders, jsonResponse } from "../_shared/cookies.ts";
import { listAssignableUsersForUser, pushAssignForUser } from "../_shared/pbweb.ts";

const svc = svcClient();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Body = { reportId?: unknown; assignedTo?: unknown };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders(req) });

  const actor = await requireActor(req, ["administrador", "mantenimiento"]);
  if (actor.kind === "denied") {
    return jsonResponse(req, { error: "forbidden", message: actor.message }, actor.status);
  }

  try {
    // --- GET ?action=list: usuarios del grupo Mantenimiento (AF9.14) ---
    if (req.method === "GET") {
      const action = new URL(req.url).searchParams.get("action");
      if (action !== "list") {
        return jsonResponse(req, { error: "validation", message: "Acción inválida." }, 400);
      }
      const list = await listAssignableUsersForUser(actor.userId);
      if (list.kind === "ok") return jsonResponse(req, { ok: true, users: list.users });
      if (list.kind === "html") {
        return jsonResponse(
          req,
          { error: "session", message: "La web externa rechazó la sesión (re-login fallido)." },
          502,
        );
      }
      return jsonResponse(req, { error: "list_failed", message: list.message }, 502);
    }

    if (req.method !== "POST") {
      return jsonResponse(req, { error: "method_not_allowed" }, 405);
    }

    // --- POST: asignar ---
    const body = (await req.json().catch(() => null)) as Body | null;
    const reportId = typeof body?.reportId === "string" ? body.reportId.trim() : "";
    const assignedTo = Array.isArray(body?.assignedTo)
      ? body.assignedTo
          .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
          .map((v) => v.trim())
      : [];
    if (!UUID_RE.test(reportId)) {
      return jsonResponse(req, { error: "validation", message: "Reporte inválido." }, 400);
    }
    if (assignedTo.length === 0) {
      return jsonResponse(req, { error: "validation", message: "Falta el usuario asignado." }, 400);
    }

    // Re-validación server-side (jamás confiar en el front)
    const { data: report, error: repErr } = await svc
      .from("scraped_reports")
      .select("id, resolved")
      .eq("id", reportId)
      .maybeSingle();
    if (repErr) throw new Error(`Reporte: ${repErr.message}`);
    if (!report) {
      return jsonResponse(req, { error: "not_found", message: "El reporte ya no existe." }, 404);
    }
    if (report.resolved) {
      return jsonResponse(req, { error: "already_resolved", message: "El reporte ya fue resuelto." }, 409);
    }

    // Push a la web con la identidad del usuario (fallback scraper)
    const push = await pushAssignForUser({ userId: actor.userId, reportId, assignedTo });
    if (!push.ok) {
      if (push.notFound) {
        return jsonResponse(req, { error: "not_found", message: "El reporte ya no existe en la web." }, 404);
      }
      return jsonResponse(req, { error: "assign_failed", message: push.message }, 502);
    }

    const payload = (push.body ?? {}) as { report?: Record<string, unknown> };
    return jsonResponse(req, { ok: true, report: payload.report ?? null });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return jsonResponse(req, { error: "assign_failed", message: msg }, 500);
  }
});
