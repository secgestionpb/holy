// Edge Function: report-export (F9.3 — Módulo 9)
// REQUIERE JWT + rol administrador (requireActor). Re-valida server-side cada
// reporte (edad, estado, elegibilidad, dedup) y inserta en damage_reports con
// origin='external_app' — nunca confía en el front (decisión 9.5).
import { requireActor, svcClient } from "../_shared/roles.ts";
import { corsHeaders, jsonResponse } from "../_shared/cookies.ts";

const svc = svcClient();

// Usuario sistema para reported_by (decisión 9.9) — creado por
// scripts/create-report-system-user.mjs (email fijo para este lookup).
const SYSTEM_USER_EMAIL = "reportes-externos@sistema.local";

type ScrapeRow = {
  id: string;
  description: string;
  room_number: string | null;
  source_created_at: string;
  resolved: boolean;
  damage_exported_at: string | null;
};

type Eligibility = { eligible: boolean; unlabeled: boolean };

/** Opción B (9.5): ≥ 1 etiqueta damage_eligible = true; sin etiquetas NO pasa. */
async function checkEligibility(reportIds: string[]): Promise<Map<string, Eligibility>> {
  const result = new Map<string, Eligibility>();
  for (const id of reportIds) result.set(id, { eligible: false, unlabeled: false });

  const { data: links, error } = await svc
    .from("scraped_report_labels")
    .select("report_id, report_labels(damage_eligible)")
    .in("report_id", reportIds);
  if (error) throw new Error(`Etiquetas: ${error.message}`);

  const eligible = new Set<string>();
  const labeled = new Set<string>();
  for (const row of links ?? []) {
    labeled.add(row.report_id);
    if ((row.report_labels as unknown as { damage_eligible: boolean })?.damage_eligible) {
      eligible.add(row.report_id);
    }
  }
  for (const id of reportIds) {
    result.set(id, { eligible: eligible.has(id), unlabeled: !labeled.has(id) });
  }
  return result;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders(req) });
  if (req.method !== "POST") return jsonResponse(req, { error: "method_not_allowed" }, 405);

  const actor = await requireActor(req, ["administrador"]);
  if (actor.kind === "denied") {
    return jsonResponse(req, { error: "forbidden", message: actor.message }, actor.status);
  }

  const body = (await req.json().catch(() => null)) as { ids?: unknown } | null;
  const ids = Array.isArray(body?.ids)
    ? [...new Set((body!.ids as unknown[]).filter((v): v is string => typeof v === "string"))]
    : [];
  if (ids.length === 0) {
    return jsonResponse(req, { error: "validation", message: "Falta la lista de ids." }, 400);
  }
  if (ids.length > 100) {
    return jsonResponse(req, { error: "validation", message: "Máximo 100 reportes por export." }, 400);
  }

  try {
    // --- Configuración y usuario sistema ---
    const { data: settings, error: setErr } = await svc
      .from("report_settings").select("min_age_hours").eq("id", true).single();
    if (setErr || !settings) throw new Error("No se pudo leer report_settings.");
    const minAgeMs = Math.max(0, settings.min_age_hours) * 3600 * 1000;
    const cutoff = Date.now() - minAgeMs;

    const { data: systemUser, error: usrErr } = await svc
      .from("users").select("id").eq("email", SYSTEM_USER_EMAIL).maybeSingle();
    if (usrErr) throw new Error(`Usuario sistema: ${usrErr.message}`);
    if (!systemUser) {
      throw new Error(
        "Usuario sistema no existe — ejecuta: pnpm report:user",
      );
    }

    // --- Carga de reportes candidatos ---
    const { data: rows, error: repErr } = await svc
      .from("scraped_reports")
      .select("id, description, room_number, source_created_at, resolved, damage_exported_at")
      .in("id", ids);
    if (repErr) throw new Error(`Reportes: ${repErr.message}`);

    const byId = new Map((rows ?? []).map((r) => [r.id, r as ScrapeRow]));
    const eligibility = await checkEligibility(ids);

    // --- Dedup adicional: external_ref ya en damage_reports ---
    const { data: dupes, error: duErr } = await svc
      .from("damage_reports").select("external_ref").in("external_ref", ids);
    if (duErr) throw new Error(`Dedup: ${duErr.message}`);
    const already = new Set((dupes ?? []).map((d) => d.external_ref));

    // --- Validación individual (nunca confiar en el front) ---
    const rejected: { id: string; reason: string }[] = [];
    const valid: ScrapeRow[] = [];
    for (const id of ids) {
      const row = byId.get(id);
      if (!row) { rejected.push({ id, reason: "no_existe" }); continue; }
      if (row.damage_exported_at) { rejected.push({ id, reason: "ya_exportado" }); continue; }
      if (already.has(id)) { rejected.push({ id, reason: "ya_exportado" }); continue; }
      if (row.resolved) { rejected.push({ id, reason: "ya_resuelto" }); continue; }
      if (new Date(row.source_created_at).getTime() > cutoff) {
        rejected.push({ id, reason: "muy_reciente" }); continue;
      }
      const el = eligibility.get(id);
      if (!el?.eligible) {
        rejected.push({ id, reason: el?.unlabeled ? "sin_etiqueta" : "sin_etiqueta_elegible" });
        continue;
      }
      valid.push(row);
    }

    // --- INSERT + marcaje de export (F9.3 pasos 3–4) ---
    const created: { id: string; report_id: string }[] = [];
    for (const row of valid) {
      const room = row.room_number?.trim() || null;
      const where = room ? ` [Habitación ${room}]` : "";
      const { data: inserted, error: insErr } = await svc
        .from("damage_reports")
        .insert({
          description: `${row.description}${where}`.slice(0, 2000),
          // CHECK dr_asset_or_location exige activo O ubicación no vacía:
          // sin habitación se registra una ubicación placeholder editable.
          location: room ?? "Reporte externo sin habitación",
          origin: "external_app",
          external_ref: row.id,               // UUID de la web (dedup)
          reported_by: systemUser.id,
          status: "pending_review",
        })
        .select("id")
        .single();
      if (insErr) {
        // Carrera entre dos exports: el segundo recibe el fallo de dedup
        rejected.push({ id: row.id, reason: insErr.code === "23505" ? "ya_exportado" : insErr.message });
        continue;
      }

      const { error: mkErr } = await svc.from("scraped_reports").update({
        damage_exported_at: new Date().toISOString(),
        damage_report_id: inserted.id,
      }).eq("id", row.id).is("damage_exported_at", null);
      if (mkErr) throw new Error(`Marcar exportado: ${mkErr.message}`);

      created.push({ id: row.id, report_id: inserted.id });
    }

    return jsonResponse(req, { ok: true, created, rejected });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return jsonResponse(req, { error: "export_failed", message: msg }, 500);
  }
});
