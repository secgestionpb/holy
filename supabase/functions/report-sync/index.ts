// Edge Function: report-sync (F9.1 + F9.2 + F9.9 — Módulo 9)
// dispatch (pg_cron '* * * * *' cada 60 s, sin auth): login a la web externa →
// GET /api/reports → semilla (100) / upsert de nuevos + estado (sin pisar
// resoluciones CMMS — 9.20) → reintento de pushes pendientes (F9.9) →
// clasificación Gemini en lotes → log en scraper_runs (success | partial | failed).
import { createClient } from "npm:@supabase/supabase-js@2";
import { jsonResponse } from "../_shared/cookies.ts";
import { pbLogin, pushResolveForUser } from "../_shared/pbweb.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const PB_BASE = "https://playa-blanca-reportes.vercel.app";
const PB_USERNAME = Deno.env.get("PB_REPORT_USERNAME") ?? "";
const PB_PASSWORD = Deno.env.get("PB_REPORT_PASSWORD") ?? "";
const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY") ?? "";
const GEMINI_MODEL = Deno.env.get("GEMINI_MODEL") ?? "gemini-2.5-flash";
const GEMINI_URL =
  `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

const svc = createClient(SUPABASE_URL, SERVICE_KEY);

// ============ Tipos ============

type WebReport = {
  id: string;
  description?: string | null;
  imageUrl?: string | null;
  roomNumber?: string | null;
  urgent?: boolean | null;
  createdBy?: string | null;
  createdAt: string;
  resolved?: boolean | null;
  resolvedAt?: string | null;
  resolvedBy?: string | null;
  resolutionNotes?: string | null;
};

type Label = { id: string; name: string; description: string | null };

type Settings = {
  min_age_hours: number;
  llm_batch_size: number;
  llm_max_per_run: number;
  seed_size: number;
};

type State = {
  session_cookie: string | null;
  cookie_expires_at: string | null;
  seed_completed: boolean;
  seed_cutoff_at: string | null;
};

// ============ Login / fetch de la web externa (F9.1) ============

async function login(): Promise<{ cookie: string; expiresAt: string | null }> {
  if (!PB_USERNAME || !PB_PASSWORD) throw new Error("Faltan secretos PB_REPORT_USERNAME/PB_REPORT_PASSWORD.");
  return pbLogin(PB_USERNAME, PB_PASSWORD);
}

async function fetchReports(cookie: string): Promise<WebReport[]> {
  const resp = await fetch(`${PB_BASE}/api/reports`, {
    headers: { Cookie: `pb_session=${cookie}` },
    redirect: "manual",
  });
  if (resp.status === 401 || resp.status === 302 || resp.status === 303) {
    throw Object.assign(new Error("Sesión expirada en la web externa."), { authExpired: true });
  }
  if (!resp.ok) throw new Error(`GET /api/reports falló (HTTP ${resp.status}).`);
  const data = (await resp.json()) as { reports?: WebReport[] };
  if (!Array.isArray(data.reports)) throw new Error("Respuesta inesperada de /api/reports.");
  return data.reports;
}

async function getReports(state: State): Promise<{
  reports: WebReport[];
  cookie: string | null;
  expiresAt: string | null;
  reLoggedIn: boolean;
}> {
  if (state.session_cookie && state.cookie_expires_at &&
      new Date(state.cookie_expires_at) > new Date()) {
    try {
      const reports = await fetchReports(state.session_cookie);
      return { reports, cookie: null, expiresAt: null, reLoggedIn: false };
    } catch (err) {
      if (!(err as { authExpired?: boolean }).authExpired) throw err;
      // cookie inválida → cae al re-login
    }
  }
  const session = await login();
  const reports = await fetchReports(session.cookie);
  return { reports, cookie: session.cookie, expiresAt: session.expiresAt, reLoggedIn: true };
}

// ============ Upsert en scraped_reports (F9.1 paso 3–4) ============

function toRow(r: WebReport) {
  return {
    id: r.id,
    description: r.description ?? "",
    image_url: r.imageUrl ?? null,
    room_number: r.roomNumber ?? null,
    urgent: r.urgent === true,
    created_by: r.createdBy ?? null,
    source_created_at: r.createdAt,
    resolved: r.resolved === true,
    resolved_at: r.resolvedAt ?? null,
    resolved_by: r.resolvedBy ?? null,
    resolution_notes: r.resolutionNotes ?? null,
    // Primera vez que la web refleja el cierre → 'web' (9.20); los
    // INSERT de semilla/nuevos son los únicos que lo escriben vía toRow
    resolved_source: r.resolved === true ? "web" : null,
    raw: r as unknown as Record<string, unknown>,
  };
}

const STATE_FIELDS = [
  "description", "image_url", "room_number", "urgent", "created_by",
  "resolved", "resolved_at", "resolved_by", "resolution_notes", "raw",
] as const;

// Campos que pertenecen a la RESOLUCIÓN: jamás se pisan cuando
// resolved_source = 'cmms' (anti-sobreescritura — decisión 9.20)
const RESOLUTION_FIELDS = new Set<string>([
  "resolved", "resolved_at", "resolved_by", "resolution_notes",
]);

/** JSON.stringify con claves ordenadas — jsonb reordena claves al guardar. */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(",")}}`;
}

/** Normaliza un campo para comparar DB vs web (evita falsos positivos:
 *  jsonb reordena claves y PostgREST devuelve timestamps con otro formato). */
function normField(field: string, value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (field === "raw") return stableStringify(value);
  if (field === "resolved_at") {
    const ms = Date.parse(String(value));
    return Number.isNaN(ms) ? String(value) : String(ms);
  }
  return JSON.stringify(value);
}

async function syncReports(reports: WebReport[], state: State, settings: Settings) {
  const sorted = [...reports].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );
  let newCount = 0;
  let updatedCount = 0;
  let cutoff = state.seed_cutoff_at;

  // --- Semilla (decisión 9.2): solo la primera corrida, últimos N ---
  if (!state.seed_completed) {
    const seed = sorted.slice(0, Math.max(1, settings.seed_size));
    if (seed.length === 0) throw new Error("La web externa no devolvió reportes.");
    const { error } = await svc.from("scraped_reports").upsert(
      seed.map(toRow), { onConflict: "id", ignoreDuplicates: true });
    if (error) throw new Error(`Semilla: ${error.message}`);
    newCount = seed.length;
    cutoff = seed[seed.length - 1].createdAt;
    const { error: stErr } = await svc.from("scraper_state").update({
      seed_completed: true, seed_cutoff_at: cutoff,
    }).eq("id", true);
    if (stErr) throw new Error(`scraper_state: ${stErr.message}`);
  }

  // --- Ongoing: solo createdAt ≥ corte (decisión 9.2) ---
  const cutoffMs = cutoff ? new Date(cutoff).getTime() : 0;
  const candidates = sorted.filter(
    (r) => new Date(r.createdAt).getTime() >= cutoffMs,
  );
  if (candidates.length > 0 && cutoff) {
    // Existente ≥ corte en una sola consulta por rango (no por lista de ids:
    // con el tiempo la lista crecería sin límite y rompería la URL).
    const { data: existing, error: exErr } = await svc
      .from("scraped_reports")
      .select(`id, resolved_source, ${STATE_FIELDS.join(", ")}`)
      .gte("source_created_at", cutoff)
      .limit(5000); // PostgREST corta en 1000 sin límite explícito
    if (exErr) throw new Error(`Select existentes: ${exErr.message}`);

    const byId = new Map((existing ?? []).map((row) => [row.id as string, row]));
    const inserts: ReturnType<typeof toRow>[] = [];
    const updates: Record<string, unknown>[] = [];

    for (const r of candidates) {
      const row = toRow(r);
      const prev = byId.get(r.id);
      if (!prev) {
        inserts.push(row);
        continue;
      }
      // 9.20 — anti-sobreescritura: una resolución hecha desde el CMMS
      // jamás se revierte con lo que diga la web (solo se reflejan los
      // demás campos: descripción, habitación, raw, …).
      const prevSource = (prev.resolved_source ?? null) as string | null;
      const isCmms = prevSource === "cmms";
      const effective = isCmms
        ? STATE_FIELDS.filter((f) => !RESOLUTION_FIELDS.has(f))
        : STATE_FIELDS;
      // La web resolvió un reporte que aún no marcaba origen → 'web'
      const extra: Record<string, unknown> = {};
      if (!isCmms && r.resolved === true && !prevSource) {
        extra.resolved_source = "web";
      }
      const changed = effective.some(
        (f) => normField(f, prev[f]) !== normField(f, row[f]),
      ) || Object.keys(extra).length > 0;
      if (!changed) continue;
      const fields: Record<string, unknown> = { id: r.id };
      for (const f of effective) fields[f] = row[f];
      Object.assign(fields, extra);
      updates.push(fields);
    }

    if (inserts.length > 0) {
      const { error } = await svc.from("scraped_reports").upsert(
        inserts, { onConflict: "id", ignoreDuplicates: true });
      if (error) throw new Error(`Insert nuevos: ${error.message}`);
      newCount += inserts.length;
    }
    for (const u of updates) {
      const { id, ...fields } = u;
      const { error } = await svc.from("scraped_reports")
        .update(fields).eq("id", id as string);
      if (error) throw new Error(`Update estado: ${error.message}`);
    }
    updatedCount += updates.length;
  }

  return { newCount, updatedCount, cutoff };
}

// ============ Reintento de push pendiente (F9.9) ============

type PushRetryRow = {
  id: string;
  resolution_notes: string | null;
  cmms_evidence_path: string | null;
  resolved_by_cmms: string | null;
  resolve_push_error: string | null;
};

// Errores permanentes: NO se reintenta en bucle cada 60 s (404 = borrado
// en la web; [evidencia] = la foto ya no está en Storage) — revisión manual.
const PERMANENT_PUSH_ERROR = /^\[(404|evidencia)\]/;

async function markPush(
  id: string,
  status: "ok" | "failed",
  message: string | null,
): Promise<void> {
  const { error } = await svc.from("scraped_reports").update({
    resolve_push_status: status,
    resolve_push_error: message,
  }).eq("id", id);
  if (error) throw new Error(`Marcar push (${id}): ${error.message}`);
}

async function retryPendingPushes(): Promise<{
  attempted: number; ok: number; failed: number; skipped: number;
}> {
  const { data: rows, error } = await svc
    .from("scraped_reports")
    .select("id, resolution_notes, cmms_evidence_path, resolved_by_cmms, resolve_push_error")
    .eq("resolved_source", "cmms")
    .in("resolve_push_status", ["pending", "failed"])
    .order("resolved_at", { ascending: true })
    .limit(50); // tope por corrida (60 s) — el resto va en la siguiente
  if (error) throw new Error(`Cola de push: ${error.message}`);

  const pending = ((rows ?? []) as PushRetryRow[]).filter(
    (r) => !PERMANENT_PUSH_ERROR.test(r.resolve_push_error ?? ""),
  );
  const skipped = (rows?.length ?? 0) - pending.length;
  let ok = 0;
  let failed = 0;

  for (const row of pending) {
    try {
      // Evidencia original del resolve (ot_evidencias/<report_id>/…)
      if (!row.cmms_evidence_path) {
        await markPush(row.id, "failed", "[evidencia] Sin evidencia registrada.");
        failed++;
        continue;
      }
      const objectPath = row.cmms_evidence_path.replace(/^ot_evidencias\//, "");
      const { data: blob, error: dlErr } = await svc.storage
        .from("ot_evidencias").download(objectPath);
      if (!blob) {
        await markPush(row.id, "failed", `[evidencia] No se pudo leer: ${dlErr?.message ?? ""}`);
        failed++;
        continue;
      }
      // resolved_by_cmms = email del usuario que resolvió → sus
      // credenciales; si ya no existe en el CMMS → fallback scraper (9.18)
      let userId: string | null = null;
      if (row.resolved_by_cmms) {
        const { data: usr } = await svc.from("users")
          .select("id").eq("email", row.resolved_by_cmms).maybeSingle();
        userId = usr?.id ?? null;
      }
      const push = await pushResolveForUser({
        userId,
        reportId: row.id,
        notes: row.resolution_notes ?? "",
        imageBytes: new Uint8Array(await blob.arrayBuffer()),
        imageMime: blob.type || "image/jpeg",
      });
      await markPush(row.id, push.status, push.message);
      if (push.ok) ok++;
      else failed++;
    } catch (err) {
      // fallo transitorio (red/BD) → se reintenta en la siguiente corrida
      failed++;
      const msg = err instanceof Error ? err.message : String(err);
      await svc.from("scraped_reports").update({
        resolve_push_status: "failed",
        resolve_push_error: msg.slice(0, 500),
      }).eq("id", row.id);
    }
  }
  return { attempted: pending.length, ok, failed, skipped };
}

// ============ Clasificación con Gemini (F9.2) ============

function buildPrompt(labels: Label[], batch: WebReport[]): string {
  const catalog = labels
    .map((l) => `- ${l.name}${l.description ? `: ${l.description}` : ""}`)
    .join("\n");
  const items = batch.map((r) => ({
    id: r.id,
    description: (r.description ?? "").slice(0, 500),
    // La cola viene de PostgREST con snake_case (room_number); el scrape
    // crudo usa camelCase (roomNumber) — aceptar ambos.
    room: r.roomNumber ?? (r as unknown as { room_number?: string | null }).room_number ?? null,
    urgent: r.urgent === true,
  }));
  return [
    "Eres un clasificador de reportes de incidencias de un hotel.",
    "Asigna a cada reporte las etiquetas que apliquen del catálogo (1 a 3, la más precisa).",
    "Si ninguna aplica, asigna exactamente [\"Otros\"].",
    "Usa SOLO los nombres exactos del catálogo, sin cambiar mayúsculas ni tildes.",
    "Responde SOLO con JSON válido, sin markdown, con este formato:",
    '{"classifications": [{"id": "<uuid>", "labels": ["<Etiqueta>", ...]}]}',
    "Debe haber UN elemento por cada reporte recibido, con el mismo id.",
    "",
    "Catálogo:",
    catalog,
    "",
    "Reportes:",
    JSON.stringify(items),
  ].join("\n");
}

function extractJson(text: string): unknown {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  return JSON.parse(trimmed);
}

async function callGemini(prompt: string): Promise<{ ids: string[]; labels: string[] }[]> {
  if (!GEMINI_API_KEY) throw new Error("Falta el secreto GEMINI_API_KEY.");
  const resp = await fetch(`${GEMINI_URL}?key=${GEMINI_API_KEY}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.1, responseMimeType: "application/json" },
    }),
  });
  if (resp.status === 429) {
    throw Object.assign(new Error("Cuota/rate limit de Gemini (free tier)."), { quota: true });
  }
  if (!resp.ok) {
    const detail = await resp.text().catch(() => "");
    throw new Error(`Gemini ${resp.status}: ${detail.slice(0, 200)}`);
  }
  const data = await resp.json();
  const text: string | undefined =
    data?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("");
  if (!text) throw new Error("Gemini devolvió una respuesta vacía.");
  const parsed = extractJson(text) as { classifications?: { id?: string; labels?: string[] }[] };
  return (parsed.classifications ?? []).map((c) => ({
    ids: [String(c.id ?? "")],
    labels: (c.labels ?? []).map((l) => String(l)),
  }));
}

async function classifyQueue(settings: Settings): Promise<{ classified: number; error: string | null }> {
  const { data: labels, error: lblErr } = await svc
    .from("report_labels")
    .select("id, name, description")
    .eq("is_active", true)
    .order("sort_order")
    .limit(500);
  if (lblErr) throw new Error(`Catálogo: ${lblErr.message}`);
  if (!labels || labels.length === 0) {
    return { classified: 0, error: "No hay etiquetas activas en el catálogo." };
  }
  const nameToId = new Map(labels.map((l) => [l.name.trim().toLowerCase(), l.id]));
  const fallbackId = nameToId.get("otros") ?? labels[labels.length - 1].id;

  const { data: queue, error: qErr } = await svc
    .from("scraped_reports")
    .select("id, description, room_number, urgent")
    .is("llm_classified_at", null)
    .order("source_created_at")
    .limit(settings.llm_max_per_run);
  if (qErr) throw new Error(`Cola: ${qErr.message}`);
  if (!queue || queue.length === 0) return { classified: 0, error: null };

  let classified = 0;
  let quotaError: string | null = null;
  const batchSize = Math.max(1, settings.llm_batch_size);

  for (let i = 0; i < queue.length && !quotaError; i += batchSize) {
    const batch = queue.slice(i, i + batchSize) as unknown as WebReport[];
    try {
      const results = await callGemini(buildPrompt(labels as Label[], batch));
      for (const res of results) {
        const reportId = res.ids[0];
        if (!reportId || !nameToId.size) continue;
        const labelIds = [
          ...new Set(
            res.labels
              .map((n) => nameToId.get(n.trim().toLowerCase()))
              .filter((id): id is string => Boolean(id)),
          ),
        ];
        // Invariante "todos etiquetados" (decisión 9.3): fallback 'Otros'
        if (labelIds.length === 0) labelIds.push(fallbackId);

        const { error: insErr } = await svc.from("scraped_report_labels").upsert(
          labelIds.map((label_id) => ({ report_id: reportId, label_id, source: "llm" })),
          { onConflict: "report_id,label_id", ignoreDuplicates: true },
        );
        if (insErr) throw new Error(`Asignación: ${insErr.message}`);

        const { error: upErr } = await svc.from("scraped_reports")
          .update({ llm_classified_at: new Date().toISOString() })
          .eq("id", reportId)
          .is("llm_classified_at", null);
        if (upErr) throw new Error(`Marcar clasificado: ${upErr.message}`);
        classified++;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if ((err as { quota?: boolean }).quota || /429|rate limit|quota/i.test(msg)) {
        quotaError = msg; // corta aquí; la siguiente corrida reintenta (9.8)
      } else {
        return { classified, error: msg };
      }
    }
  }
  return { classified, error: quotaError };
}

// ============ Orquestación (F9.1) ============

Deno.serve(async (req) => {
  if (req.method !== "POST") return jsonResponse(req, { error: "method_not_allowed" }, 405);

  const runId = crypto.randomUUID();
  const { error: startErr } = await svc.from("scraper_runs").insert({
    id: runId, status: "running",
  });
  if (startErr) return jsonResponse(req, { error: startErr.message }, 500);

  const finish = async (
    status: "success" | "partial" | "failed",
    counters: { fetched?: number; new?: number; updated?: number; classified?: number },
    errorMessage: string | null,
    detail: Record<string, unknown> | null,
  ) => {
    await svc.from("scraper_runs").update({
      status,
      finished_at: new Date().toISOString(),
      fetched_count: counters.fetched ?? 0,
      new_count: counters.new ?? 0,
      updated_count: counters.updated ?? 0,
      classified_count: counters.classified ?? 0,
      error_message: errorMessage,
      detail,
    }).eq("id", runId);
  };

  try {
    // Cierra corridas huérfanas (running muertas) — patrón de la spec
    await svc.from("scraper_runs").update({
      status: "failed", finished_at: new Date().toISOString(),
      error_message: "Corrida interrumpida (huérfana).",
    }).eq("status", "running").neq("id", runId);

    const [{ data: state, error: stErr }, { data: settings, error: setErr }] = await Promise.all([
      svc.from("scraper_state").select("*").eq("id", true).single(),
      svc.from("report_settings").select("*").eq("id", true).single(),
    ]);
    if (stErr || !state) throw new Error(`scraper_state: ${stErr?.message ?? "sin fila"}`);
    if (setErr || !settings) throw new Error(`report_settings: ${setErr?.message ?? "sin fila"}`);

    const { reports, cookie, expiresAt, reLoggedIn } = await getReports(state as State);

    if (cookie) {
      const { error: cErr } = await svc.from("scraper_state").update({
        session_cookie: cookie,
        // Max-Age real de la web (fallback 30 días si no viene en el header)
        cookie_expires_at: expiresAt ?? new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString(),
        last_login_at: new Date().toISOString(),
      }).eq("id", true);
      if (cErr) throw new Error(`Guardar cookie: ${cErr.message}`);
    }

    const { newCount, updatedCount, cutoff } = await syncReports(
      reports, state as State, settings as Settings,
    );

    // F9.9: reintenta los cierres que fallaron en la web (cada 60 s)
    const pushRetry = await retryPendingPushes();

    const cls = await classifyQueue(settings as Settings);

    const status: "success" | "partial" =
      cls.error === null ? "success" : "partial";
    await finish(status, {
      fetched: reports.length, new: newCount, updated: updatedCount,
      classified: cls.classified,
    }, cls.error, {
      re_login: reLoggedIn,
      seed_cutoff_at: cutoff,
      push_retry: pushRetry,
    });

    return jsonResponse(req, {
      ok: true, status,
      fetched: reports.length, new: newCount, updated: updatedCount,
      classified: cls.classified, error: cls.error,
      push_retry: pushRetry,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await finish("failed", {}, msg, null);
    return jsonResponse(req, { ok: false, error: msg }, 200);
  }
});
