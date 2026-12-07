// Edge Function: report-resolve (F9.8 — Módulo 9 iteración 2)
// REQUIERE JWT + rol administrador | mantenimiento | técnico (9.22).
// multipart (reportId, notes, image) → re-valida el reporte server-side →
// sube la foto a ot_evidencias/<report_id>/ (9.21) → escribe el cierre en
// la web externa con las credenciales del usuario que atiende, con
// fallback a la cuenta del scraper (9.18) → UPDATE de scraped_reports
// AUNQUE el push falle (el CMMS es fuente de verdad local — 9.28), con
// condición resolved = false como candado lógico (AF9.10).
import { requireActor, svcClient } from "../_shared/roles.ts";
import { corsHeaders, jsonResponse } from "../_shared/cookies.ts";
import { imageExtFor, pushResolveForUser } from "../_shared/pbweb.ts";

const svc = svcClient();
const BUCKET = "ot_evidencias";
const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // mismo tope que el front (fileSizeError)
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders(req) });
  if (req.method !== "POST") return jsonResponse(req, { error: "method_not_allowed" }, 405);

  const actor = await requireActor(req, ["administrador", "mantenimiento", "tecnico"]);
  if (actor.kind === "denied") {
    return jsonResponse(req, { error: "forbidden", message: actor.message }, actor.status);
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return jsonResponse(req, { error: "validation", message: "Se esperaba multipart/form-data." }, 400);
  }

  // --- Validación en el MISMO orden que la web (resolved → notes → image)
  //     (9.23/9.25); `resolved` lo arma siempre esta función con "true". ---
  const reportId = String(form.get("reportId") ?? "").trim();
  const notes = String(form.get("notes") ?? "").trim();
  const image = form.get("image");

  if (!UUID_RE.test(reportId)) {
    return jsonResponse(req, { error: "validation", message: "Reporte inválido." }, 400);
  }
  if (!notes) {
    return jsonResponse(req, { error: "validation", message: "Falta la nota." }, 400);
  }
  if (!(image instanceof File)) {
    return jsonResponse(req, { error: "validation", message: "Falta la foto." }, 400);
  }
  if (image.type && !image.type.startsWith("image/")) {
    return jsonResponse(req, { error: "validation", message: "La evidencia debe ser una imagen." }, 400);
  }
  if (image.size > MAX_IMAGE_BYTES) {
    return jsonResponse(req, { error: "validation", message: "La imagen no puede superar 5 MB." }, 400);
  }

  try {
    // --- F9.8 paso 1: re-validación server-side (jamás confiar en el front) ---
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

    const { data: user } = await svc
      .from("users").select("email").eq("id", actor.userId).maybeSingle();

    // --- F9.8 paso 2: evidencia en el bucket existente (9.21) ---
    const bytes = new Uint8Array(await image.arrayBuffer());
    const mime = image.type || "image/jpeg";
    const objectPath =
      `${reportId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${imageExtFor(mime)}`;
    const { error: upErr } = await svc.storage.from(BUCKET).upload(objectPath, bytes, {
      contentType: mime,
      upsert: false,
    });
    if (upErr) throw new Error(`Evidencia: ${upErr.message}`);
    const evidencePath = `${BUCKET}/${objectPath}`;

    // --- F9.8 pasos 3–4: push a la web con la identidad del usuario ---
    const push = await pushResolveForUser({
      userId: actor.userId,
      reportId,
      notes,
      imageBytes: bytes,
      imageMime: mime,
    });
    const via = push.via === "scraper" ? "scraper_fallback" : push.via === "user" ? "user" : null;

    // --- F9.8 paso 5: UPDATE local aunque el push falle (9.28) ---
    const { data: updated, error: mkErr } = await svc.from("scraped_reports").update({
      resolved: true,
      resolved_at: new Date().toISOString(),
      resolved_source: "cmms",
      resolved_by: push.pbUsername ?? null, // username de la web usado en el push
      resolved_by_cmms: user?.email ?? null, // usuario del CMMS que atendió
      resolution_notes: notes,
      cmms_evidence_path: evidencePath,
      resolve_push_status: push.status,
      resolve_push_error: push.message,
      resolved_via: via,
    })
      .eq("id", reportId)
      .eq("resolved", false) // candado lógico (AF9.10)
      .select("id");
    if (mkErr) throw new Error(`Marcar resuelto: ${mkErr.message}`);
    if (!updated || updated.length === 0) {
      // Otro usuario lo resolvió entre la re-validación y el UPDATE:
      // la evidencia quedó huérfana → se limpia (AF9.10)
      await svc.storage.from(BUCKET).remove([objectPath]).catch(() => undefined);
      return jsonResponse(req, { error: "already_resolved", message: "El reporte ya fue resuelto." }, 409);
    }

    // --- F9.8 paso 6: respuesta al front (el detalle del push no se
    //     expone más allá de ok/advertencia — 9.28) ---
    return jsonResponse(req, {
      ok: true,
      push_status: push.status,
      ...(push.message ? { push_error: push.message } : {}),
      resolved_via: via,
      evidence_path: evidencePath,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return jsonResponse(req, { error: "resolve_failed", message: msg }, 500);
  }
});
