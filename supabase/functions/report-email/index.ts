// Edge Function: report-email (F9.5 — Módulo 9)
// dispatch (pg_cron lunes 07:00 local, sin auth) | send_now (JWT + admin)
// Email semanal Brevo HTML (sin adjunto) con el resumen de la semana;
// registra last_email_* en report_settings (visible en V9.6).
import { createClient } from "npm:@supabase/supabase-js@2";
import { requireActor } from "../_shared/roles.ts";
import { jsonResponse } from "../_shared/cookies.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const BREVO_API_KEY = Deno.env.get("BREVO_API_KEY") ?? "";
const BREVO_FROM = Deno.env.get("BREVO_FROM") ?? "cmms@hotel.local";

const svc = createClient(SUPABASE_URL, SERVICE_KEY);

type Settings = {
  email_enabled: boolean;
  email_recipients: string;
  min_age_hours: number;
};

function validEmails(raw: string): string[] {
  return [...new Set(
    raw.split(/[,\s;]+/).map((e) => e.trim().toLowerCase())
      .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)),
  )];
}

// ============ Agregados de la semana (F9.5 paso 2) ============

type Stats = {
  from: string;
  created: number;
  resolved: number;
  exported: number;
  unlabeled: number;
  pendingOverAge: number;
  byLabel: { name: string; count: number }[];
  topRooms: { room: string; count: number }[];
  runs: { total: number; failed: number; partial: number };
};

async function buildStats(minAgeHours: number): Promise<Stats> {
  const from = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
  const ageCutoff = new Date(Date.now() - Math.max(0, minAgeHours) * 3600 * 1000).toISOString();

  const [
    createdRes, resolvedRes, exportedRes, unlabeledRes, pendingRes,
    labelRes, roomRes, runsRes,
  ] = await Promise.all([
    svc.from("scraped_reports").select("id", { count: "exact", head: true })
      .gte("source_created_at", from),
    svc.from("scraped_reports").select("id", { count: "exact", head: true })
      .gte("resolved_at", from),
    svc.from("scraped_reports").select("id", { count: "exact", head: true })
      .gte("damage_exported_at", from),
    svc.from("scraped_reports").select("id", { count: "exact", head: true })
      .is("llm_classified_at", null),
    svc.from("scraped_reports").select("id", { count: "exact", head: true })
      .eq("resolved", false).is("damage_exported_at", null)
      .lt("source_created_at", ageCutoff),
    svc.from("scraped_report_labels")
      .select("report_id, report_labels(name)"),
    svc.from("scraped_reports").select("room_number")
      .eq("resolved", false).is("damage_exported_at", null)
      .not("room_number", "is", null)
      .limit(500),
    svc.from("scraper_runs").select("status")
      .gte("started_at", from).limit(500),
  ]);

  for (const r of [createdRes, resolvedRes, exportedRes, unlabeledRes, pendingRes, labelRes, roomRes, runsRes]) {
    if (r.error) throw new Error(r.error.message);
  }

  // Conteo por etiqueta (multi-etiqueta: un reporte cuenta en cada una)
  const labelCounts = new Map<string, number>();
  for (const row of labelRes.data ?? []) {
    const name = (row.report_labels as unknown as { name: string } | null)?.name ?? "?";
    labelCounts.set(name, (labelCounts.get(name) ?? 0) + 1);
  }

  // Top habitaciones de los pendientes
  const roomCounts = new Map<string, number>();
  for (const row of roomRes.data ?? []) {
    const room = row.room_number as string;
    roomCounts.set(room, (roomCounts.get(room) ?? 0) + 1);
  }

  const runs = runsRes.data ?? [];
  return {
    from,
    created: createdRes.count ?? 0,
    resolved: resolvedRes.count ?? 0,
    exported: exportedRes.count ?? 0,
    unlabeled: unlabeledRes.count ?? 0,
    pendingOverAge: pendingRes.count ?? 0,
    byLabel: [...labelCounts.entries()].map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count),
    topRooms: [...roomCounts.entries()].map(([room, count]) => ({ room, count }))
      .sort((a, b) => b.count - a.count).slice(0, 5),
    runs: {
      total: runs.length,
      failed: runs.filter((r) => r.status === "failed").length,
      partial: runs.filter((r) => r.status === "partial").length,
    },
  };
}

// ============ HTML del correo ============

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

function buildHtml(stats: Stats, minAgeHours: number): string {
  const labelRows = stats.byLabel.length
    ? stats.byLabel.map((l) =>
        `<tr><td style="padding:6px 12px;border-bottom:1px solid #e5e7eb;">${esc(l.name)}</td>` +
        `<td style="padding:6px 12px;border-bottom:1px solid #e5e7eb;text-align:right;">${l.count}</td></tr>`).join("")
    : `<tr><td colspan="2" style="padding:6px 12px;color:#6b7280;">Sin datos</td></tr>`;

  const roomRows = stats.topRooms.length
    ? stats.topRooms.map((r, i) =>
        `<tr><td style="padding:6px 12px;border-bottom:1px solid #e5e7eb;">${i + 1}. ${esc(r.room)}</td>` +
        `<td style="padding:6px 12px;border-bottom:1px solid #e5e7eb;text-align:right;">${r.count}</td></tr>`).join("")
    : `<tr><td colspan="2" style="padding:6px 12px;color:#6b7280;">Sin pendientes</td></tr>`;

  const metric = (label: string, value: string, hint = "") =>
    `<td style="padding:12px;text-align:center;width:25%;">` +
    `<div style="font-size:24px;font-weight:700;color:#111827;">${value}</div>` +
    `<div style="font-size:13px;color:#6b7280;">${label}</div>` +
    (hint ? `<div style="font-size:11px;color:#9ca3af;">${hint}</div>` : "") + `</td>`;

  return `<!doctype html><html><body style="margin:0;padding:24px;background:#f3f4f6;font-family:Arial,Helvetica,sans-serif;">
<div style="max-width:640px;margin:0 auto;background:#ffffff;border-radius:8px;border:1px solid #e5e7eb;">
  <div style="padding:20px 24px;border-bottom:1px solid #e5e7eb;">
    <h1 style="margin:0;font-size:18px;color:#111827;">Reportes Externos — Resumen semanal</h1>
    <p style="margin:4px 0 0;font-size:13px;color:#6b7280;">Últimos 7 días · CMMS Hotelero</p>
  </div>
  <table style="width:100%;border-collapse:collapse;">
    <tr>
      ${metric("Nuevos reportes", String(stats.created))}
      ${metric("Resueltos en la web", String(stats.resolved))}
      ${metric("Exportados al CMMS", String(stats.exported))}
      ${metric("Pendientes &gt; " + minAgeHours + " h", String(stats.pendingOverAge))}
    </tr>
  </table>
  <div style="padding:8px 24px 0;">
    ${stats.unlabeled > 0
      ? `<p style="margin:8px 0;padding:10px 12px;background:#fef3c7;border-radius:6px;font-size:13px;color:#92400e;">⚠ ${stats.unlabeled} reportes sin etiquetar — revisa la clasificación automática.</p>`
      : `<p style="margin:8px 0;font-size:13px;color:#059669;">✓ Todos los reportes están etiquetados.</p>`}
    ${stats.runs.failed > 0
      ? `<p style="margin:4px 0;padding:10px 12px;background:#fee2e2;border-radius:6px;font-size:13px;color:#991b1b;">⚠ ${stats.runs.failed} corridas de sincronización fallaron esta semana.</p>`
      : ""}
  </div>
  <div style="padding:16px 24px 0;">
    <h2 style="font-size:14px;margin:0 0 8px;color:#374151;">Reportes por etiqueta</h2>
    <table style="width:100%;border-collapse:collapse;font-size:13px;border:1px solid #e5e7eb;border-radius:6px;">${labelRows}</table>
  </div>
  <div style="padding:16px 24px 0;">
    <h2 style="font-size:14px;margin:0 0 8px;color:#374151;">Top habitaciones pendientes</h2>
    <table style="width:100%;border-collapse:collapse;font-size:13px;border:1px solid #e5e7eb;border-radius:6px;">${roomRows}</table>
  </div>
  <div style="padding:20px 24px;font-size:12px;color:#9ca3af;border-top:1px solid #e5e7eb;margin-top:16px;">
    Correo automático del tablero de Reportes Externos · Configura destinatarios y frecuencia en Configuración.
  </div>
</div></body></html>`;
}

// ============ Envío ============

async function sendBrevo(to: string[], subject: string, html: string): Promise<string | null> {
  if (!BREVO_API_KEY) return "BREVO_API_KEY no configurada.";
  const resp = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      "api-key": BREVO_API_KEY,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      sender: { name: "CMMS Hotelero", email: BREVO_FROM },
      to: to.map((email) => ({ email })),
      subject,
      htmlContent: html,
      textContent: subject + "\n\nAbre el tablero para ver el detalle completo.",
    }),
  });
  if (!resp.ok) {
    const detail = await resp.text().catch(() => "");
    return `Brevo ${resp.status}: ${detail.slice(0, 300)}`;
  }
  return null;
}

async function recordResult(status: "sent" | "failed" | "skipped", error: string | null) {
  await svc.from("report_settings").update({
    last_email_at: new Date().toISOString(),
    last_email_status: status,
    last_email_error: error,
  }).eq("id", true);
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return jsonResponse(req, { error: "method_not_allowed" }, 405);
  const body = (await req.json().catch(() => null)) as { action?: unknown } | null;
  const action = String(body?.action ?? "dispatch");

  // send_now (V9.6) exige JWT + rol administrador; dispatch viene de pg_cron.
  if (action === "send_now") {
    const actor = await requireActor(req, ["administrador"]);
    if (actor.kind === "denied") {
      return jsonResponse(req, { error: "forbidden", message: actor.message }, actor.status);
    }
  } else if (action !== "dispatch") {
    return jsonResponse(req, { error: "validation", message: "Acción no reconocida." }, 400);
  }

  try {
    const { data: settings, error: setErr } = await svc
      .from("report_settings").select("*").eq("id", true).single();
    if (setErr || !settings) throw new Error("No se pudo leer report_settings.");
    const cfg = settings as Settings;

    // Paso 1: desactivado o sin destinatarios → skipped (sin errores)
    if (!cfg.email_enabled) {
      await recordResult("skipped", "Email semanal desactivado.");
      return jsonResponse(req, { ok: true, status: "skipped", reason: "disabled" });
    }
    const recipients = validEmails(cfg.email_recipients);
    if (recipients.length === 0) {
      await recordResult("skipped", "Sin destinatarios configurados.");
      return jsonResponse(req, { ok: true, status: "skipped", reason: "no_recipients" });
    }

    // Pasos 2–3: agregar + enviar
    const stats = await buildStats(cfg.min_age_hours);
    const html = buildHtml(stats, cfg.min_age_hours);
    const from = new Date(stats.from).toISOString().slice(0, 10);
    const sendError = await sendBrevo(
      recipients,
      `[CMMS] Reportes Externos — semana al ${new Date().toISOString().slice(0, 10)}`,
      html,
    );

    if (sendError) {
      await recordResult("failed", sendError);
      return jsonResponse(req, { ok: true, status: "failed", reason: sendError, period_from: from });
    }
    await recordResult("sent", null);
    return jsonResponse(req, { ok: true, status: "sent", recipients: recipients.length, period_from: from });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await recordResult("failed", msg);
    return jsonResponse(req, { ok: true, status: "failed", reason: msg }, 200);
  }
});
