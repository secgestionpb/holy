// _shared/pbweb.ts — web externa de reportes de Playa Blanca (Módulo 9):
// login + cookie pb_session (F9.1), cifrado AES-GCM de las credenciales
// POR USUARIO con el secreto PB_ENCRYPT_KEY (decisión 9.18), sesión por
// usuario con fallback a la cuenta del scraper y push del resolve
// (contrato 9.25: multipart resolved → notes → image; 200 con HTML =
// sesión expirada; 404 = ya no existe en la web).
import { svcClient } from "./roles.ts";

export const PB_BASE = "https://playa-blanca-reportes.vercel.app";

const SCRAPER_USERNAME = Deno.env.get("PB_REPORT_USERNAME") ?? "";
const SCRAPER_PASSWORD = Deno.env.get("PB_REPORT_PASSWORD") ?? "";
const COOKIE_TTL_MS = 30 * 24 * 3600 * 1000; // Max-Age 2592000 que da la web

const svc = svcClient();

// ============ AES-GCM (secreto PB_ENCRYPT_KEY — 9.18) ============
// Formato "v1.<iv_b64>.<ct_b64>": la clave se deriva con SHA-256 del
// secreto (acepta texto libre o base64). Solo la descifran las edge
// functions (service role) — jamás el front ni una vista de BD.

function b64(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += String.fromCharCode(b);
  return btoa(out);
}

function fromB64(value: string): Uint8Array {
  const bin = atob(value);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function encKey(): Promise<CryptoKey> {
  const secret = Deno.env.get("PB_ENCRYPT_KEY");
  if (!secret) throw new Error("Falta el secreto PB_ENCRYPT_KEY.");
  const digest = await crypto.subtle.digest(
    "SHA-256", new TextEncoder().encode(secret),
  );
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function encryptSecret(plain: string): Promise<string> {
  const key = await encKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv }, key, new TextEncoder().encode(plain),
  );
  return `v1.${b64(iv)}.${b64(new Uint8Array(ct))}`;
}

export async function decryptSecret(value: string): Promise<string> {
  const [version, ivB64, ctB64] = value.split(".");
  if (version !== "v1" || !ivB64 || !ctB64) {
    throw new Error("Formato de contraseña cifrada no reconocido.");
  }
  const key = await encKey();
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromB64(ivB64) }, key, fromB64(ctB64),
  );
  return new TextDecoder().decode(plain);
}

// ============ Login / cookie pb_session (F9.1) ============

export function parseSetCookie(
  resp: Response,
): { value: string; maxAge: number | null } | null {
  // getSetCookie() evita partir el header en comas (Expires=Wed, 01 ...)
  const cookies = typeof resp.headers.getSetCookie === "function"
    ? resp.headers.getSetCookie()
    : [resp.headers.get("set-cookie") ?? ""];
  const pb = cookies.find((c) => c.startsWith("pb_session="));
  if (!pb) return null;
  const value = pb.slice("pb_session=".length).split(";")[0];
  const maxAgeMatch = pb.match(/Max-Age=(\d+)/i);
  return { value, maxAge: maxAgeMatch ? Number(maxAgeMatch[1]) : null };
}

export async function pbLogin(
  username: string,
  password: string,
): Promise<{ cookie: string; expiresAt: string | null }> {
  if (!username || !password) throw new Error("Faltan credenciales de la web externa.");
  const resp = await fetch(`${PB_BASE}/api/login`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ username, password, next: "/" }),
    redirect: "manual",
  });
  const parsed = parseSetCookie(resp);
  if (!parsed?.value) {
    throw new Error(`Login rechazado por la web externa (HTTP ${resp.status}).`);
  }
  const expiresAt = parsed.maxAge
    ? new Date(Date.now() + parsed.maxAge * 1000).toISOString()
    : null;
  return { cookie: parsed.value, expiresAt };
}

// ============ Push del resolve (F9.8 — contrato 9.25) ============

export type PushOutcome =
  | { kind: "ok"; body: unknown }
  | { kind: "html" } // 200 con HTML de login → sesión expirada (re-login 1 vez)
  | { kind: "not_found"; message: string } // 404 → ya no existe (no reintentar)
  | { kind: "error"; message: string };

/** Extensión de archivo para la imagen (nombre en el multipart). */
export function imageExtFor(mime: string): string {
  if (mime.includes("png")) return "png";
  if (mime.includes("webp")) return "webp";
  if (mime.includes("gif")) return "gif";
  return "jpg";
}

export async function pushResolve(opts: {
  cookie: string;
  reportId: string;
  notes: string;
  /** Vista independiente (su .buffer es exactamente la imagen). */
  imageBytes: Uint8Array;
  imageMime: string;
}): Promise<PushOutcome> {
  try {
    const form = new FormData();
    // El orden de los campos es el orden de validación de la web (9.25)
    form.append("resolved", "true");
    form.append("notes", opts.notes);
    form.append(
      "image",
      new Blob([opts.imageBytes.buffer as ArrayBuffer], {
        type: opts.imageMime || "image/jpeg",
      }),
      `evidencia.${imageExtFor(opts.imageMime)}`,
    );
    const resp = await fetch(`${PB_BASE}/api/reports/${opts.reportId}/resolve`, {
      method: "POST",
      headers: { Cookie: `pb_session=${opts.cookie}` },
      body: form,
      redirect: "manual",
    });
    const text = await resp.text().catch(() => "");
    if (resp.status === 404) {
      return { kind: "not_found", message: text.slice(0, 200) || "Solicitud no encontrada." };
    }
    if (resp.status >= 300 && resp.status < 400) {
      const location = resp.headers.get("location") ?? "";
      return location.includes("login")
        ? { kind: "html" }
        : { kind: "error", message: `HTTP ${resp.status} hacia ${location || "(sin ubicación)"}.` };
    }
    if (!resp.ok) {
      return { kind: "error", message: `HTTP ${resp.status}: ${text.slice(0, 200)}` };
    }
    // Sin cookie la web responde 200 con el HTML de login (no 401 — 9.25)
    if (/^\s*<(!doctype|html)/i.test(text)) return { kind: "html" };
    try {
      return { kind: "ok", body: JSON.parse(text) };
    } catch {
      return { kind: "ok", body: text };
    }
  } catch (err) {
    return { kind: "error", message: err instanceof Error ? err.message : String(err) };
  }
}

// ============ Sesión por usuario + fallback scraper (9.18) ============

export type PbSession = { cookie: string; pbUsername: string; via: "user" | "scraper" };

async function getScraperSession(force: boolean): Promise<PbSession> {
  if (!SCRAPER_USERNAME || !SCRAPER_PASSWORD) {
    throw new Error("Sin credenciales de usuario ni secretos PB_REPORT_* para la web externa.");
  }
  if (!force) {
    const { data: state } = await svc
      .from("scraper_state")
      .select("session_cookie, cookie_expires_at")
      .eq("id", true)
      .maybeSingle();
    if (state?.session_cookie && state.cookie_expires_at &&
        new Date(state.cookie_expires_at) > new Date()) {
      return { cookie: state.session_cookie, pbUsername: SCRAPER_USERNAME, via: "scraper" };
    }
  }
  const { cookie, expiresAt } = await pbLogin(SCRAPER_USERNAME, SCRAPER_PASSWORD);
  const { error } = await svc.from("scraper_state").update({
    session_cookie: cookie,
    cookie_expires_at: expiresAt ?? new Date(Date.now() + COOKIE_TTL_MS).toISOString(),
    last_login_at: new Date().toISOString(),
  }).eq("id", true);
  if (error) throw new Error(`Guardar sesión del scraper: ${error.message}`);
  return { cookie, pbUsername: SCRAPER_USERNAME, via: "scraper" };
}

/**
 * Sesión para resolver con la identidad del usuario que atiende (9.18):
 * cuenta vinculada → cookie cacheada en external_sessions → login bajo
 * demanda → FALLBACK a la cuenta del scraper si no hay cuenta, la
 * contraseña falla o el cifrado es ilegible (AF9.1/AF9.3).
 */
export async function getSessionForUser(
  userId: string | null,
  force = false,
): Promise<PbSession> {
  if (userId) {
    const { data: acct } = await svc
      .from("external_accounts")
      .select("pb_username, pb_password_enc, is_active")
      .eq("user_id", userId)
      .maybeSingle();
    if (acct?.is_active) {
      if (!force) {
        const { data: sess } = await svc
          .from("external_sessions")
          .select("session_cookie, cookie_expires_at")
          .eq("user_id", userId)
          .maybeSingle();
        if (sess?.session_cookie && sess.cookie_expires_at &&
            new Date(sess.cookie_expires_at) > new Date()) {
          return { cookie: sess.session_cookie, pbUsername: acct.pb_username, via: "user" };
        }
      }
      try {
        const password = await decryptSecret(acct.pb_password_enc);
        const { cookie, expiresAt } = await pbLogin(acct.pb_username, password);
        const { error } = await svc.from("external_sessions").upsert({
          user_id: userId,
          session_cookie: cookie,
          cookie_expires_at: expiresAt ?? new Date(Date.now() + COOKIE_TTL_MS).toISOString(),
          last_login_at: new Date().toISOString(),
        }, { onConflict: "user_id" });
        if (error) throw new Error(`Guardar sesión: ${error.message}`);
        return { cookie, pbUsername: acct.pb_username, via: "user" };
      } catch {
        // credenciales inválidas / cifrado ilegible → fallback (AF9.3)
      }
    }
  }
  return getScraperSession(force);
}

export type ResolvePush = {
  ok: boolean;
  status: "ok" | "failed";
  notFound: boolean; // 404 definitivo → F9.9 no lo reintenta en bucle
  via?: "user" | "scraper"; // cuenta usada (undefined = ninguna disponible)
  pbUsername?: string;
  message: string | null;
};

/**
 * F9.8 pasos 3–4: push con la credencial del usuario, RE-LOGIN único si la
 * web devuelve HTML de login (AF9.2) y mapeo de resultados (404 =
 * permanente). Nunca lanza: sin cuenta ni secretos devuelve failed para
 * que la resolución local igual proceda (AF9.3 — 9.28).
 */
export async function pushResolveForUser(o: {
  userId: string | null;
  reportId: string;
  notes: string;
  imageBytes: Uint8Array;
  imageMime: string;
}): Promise<ResolvePush> {
  const args = {
    reportId: o.reportId,
    notes: o.notes,
    imageBytes: o.imageBytes,
    imageMime: o.imageMime,
  };
  try {
    let sess = await getSessionForUser(o.userId);
    let push = await pushResolve({ cookie: sess.cookie, ...args });
    if (push.kind === "html") {
      // AF9.2: cookie caducada en pleno resolve → re-login 1 vez y reintenta
      sess = await getSessionForUser(o.userId, true);
      push = await pushResolve({ cookie: sess.cookie, ...args });
    }
    const base = { via: sess.via, pbUsername: sess.pbUsername };
    if (push.kind === "ok") {
      return { ok: true, status: "ok", notFound: false, message: null, ...base };
    }
    if (push.kind === "not_found") {
      return {
        ok: false, status: "failed", notFound: true,
        message: `[404] ${push.message}`, ...base,
      };
    }
    if (push.kind === "html") {
      return {
        ok: false, status: "failed", notFound: false,
        message: "La web externa devolvió la página de login (sesión rechazada).",
        ...base,
      };
    }
    return { ok: false, status: "failed", notFound: false, message: push.message, ...base };
  } catch (err) {
    // Sin cuenta ni secretos: la resolución local igual procede (AF9.3)
    return {
      ok: false, status: "failed", notFound: false,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

// ============ Asignación a Mantenimiento (F9.10 — decisión 9.30) ============

export type AssignableUser = { username: string; displayName: string; cargo: string };

export type PbUsersOutcome =
  | { kind: "ok"; users: AssignableUser[] }
  | { kind: "html" } // 307/HTML de login → sesión rechazada
  | { kind: "error"; message: string };

const LOGIN_RE = /^\s*<(!doctype|html)/i;

function isLoginRedirect(resp: Response, text: string): boolean {
  if (resp.status >= 300 && resp.status < 400) {
    return (resp.headers.get("location") ?? "").includes("login");
  }
  return LOGIN_RE.test(text);
}

/**
 * GET /api/users/assignable con la cookie pb_session. La web responde
 * {groups:[{id,label,users:[{username,displayName,cargo}]}]} con 15
 * grupos; el CMMS usa SOLO el grupo "maintenance" (el select de M9.5).
 */
export async function fetchAssignableUsers(cookie: string): Promise<PbUsersOutcome> {
  try {
    const resp = await fetch(`${PB_BASE}/api/users/assignable`, {
      headers: { Cookie: `pb_session=${cookie}`, Accept: "application/json" },
      redirect: "manual",
    });
    const text = await resp.text().catch(() => "");
    if (isLoginRedirect(resp, text)) return { kind: "html" };
    if (!resp.ok) {
      return { kind: "error", message: `HTTP ${resp.status}: ${text.slice(0, 200)}` };
    }
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      return { kind: "error", message: "La web externa no devolvió JSON." };
    }
    const groups = (data as { groups?: Array<{ id?: string; users?: Array<Record<string, unknown>> }> }).groups ?? [];
    const maintenance = groups.find((g) => g.id === "maintenance");
    if (!maintenance) {
      return { kind: "error", message: "La web externa no devolvió el grupo Mantenimiento." };
    }
    const users = (maintenance.users ?? [])
      .map((u) => ({
        username: String(u.username ?? ""),
        displayName: String(u.displayName ?? u.username ?? ""),
        cargo: String(u.cargo ?? ""),
      }))
      .filter((u) => u.username)
      .sort((a, b) => a.displayName.localeCompare(b.displayName, "es"));
    return { kind: "ok", users };
  } catch (err) {
    return { kind: "error", message: err instanceof Error ? err.message : String(err) };
  }
}

/** PATCH /api/reports/<id>/assign — contrato de la web (9.30: solo PATCH; GET/POST/PUT → 405). */
export async function pushAssign(opts: {
  cookie: string;
  reportId: string;
  assignedTo: string[];
}): Promise<PushOutcome> {
  try {
    const resp = await fetch(`${PB_BASE}/api/reports/${opts.reportId}/assign`, {
      method: "PATCH",
      headers: { Cookie: `pb_session=${opts.cookie}`, "Content-Type": "application/json" },
      body: JSON.stringify({ assignedTo: opts.assignedTo }),
      redirect: "manual",
    });
    const text = await resp.text().catch(() => "");
    if (resp.status === 404) {
      return { kind: "not_found", message: text.slice(0, 200) || "Solicitud no encontrada." };
    }
    if (isLoginRedirect(resp, text)) return { kind: "html" };
    if (!resp.ok) {
      return { kind: "error", message: `HTTP ${resp.status}: ${text.slice(0, 200)}` };
    }
    try {
      return { kind: "ok", body: JSON.parse(text) };
    } catch {
      return { kind: "ok", body: text };
    }
  } catch (err) {
    return { kind: "error", message: err instanceof Error ? err.message : String(err) };
  }
}

/** Lista de asignables con la identidad del usuario + re-login 1 vez (AF9.14). */
export async function listAssignableUsersForUser(userId: string | null): Promise<PbUsersOutcome> {
  try {
    let sess = await getSessionForUser(userId);
    let list = await fetchAssignableUsers(sess.cookie);
    if (list.kind === "html") {
      sess = await getSessionForUser(userId, true);
      list = await fetchAssignableUsers(sess.cookie);
    }
    return list;
  } catch (err) {
    return { kind: "error", message: err instanceof Error ? err.message : String(err) };
  }
}

export type AssignPush = {
  ok: boolean;
  status: "ok" | "failed";
  notFound: boolean;
  via?: "user" | "scraper";
  pbUsername?: string;
  /** Payload {report:{…assignedTo,assignedAt,assignedBy}} de la web. */
  body: unknown;
  message: string | null;
};

/**
 * Push de la asignación con la credencial del usuario, RE-LOGIN único si
 * la web devuelve HTML de login (mismo patrón AF9.2 que
 * pushResolveForUser) y mapeo de resultados (404 = permanente). Nunca
 * lanza: cualquier fallo vuelve ok=false para el toast de error (9.30).
 */
export async function pushAssignForUser(o: {
  userId: string | null;
  reportId: string;
  assignedTo: string[];
}): Promise<AssignPush> {
  const args = { reportId: o.reportId, assignedTo: o.assignedTo };
  try {
    let sess = await getSessionForUser(o.userId);
    let push = await pushAssign({ cookie: sess.cookie, ...args });
    if (push.kind === "html") {
      sess = await getSessionForUser(o.userId, true);
      push = await pushAssign({ cookie: sess.cookie, ...args });
    }
    const base = { via: sess.via, pbUsername: sess.pbUsername };
    if (push.kind === "ok") {
      return { ok: true, status: "ok", notFound: false, body: push.body, message: null, ...base };
    }
    if (push.kind === "not_found") {
      return { ok: false, status: "failed", notFound: true, body: null, message: `[404] ${push.message}`, ...base };
    }
    if (push.kind === "html") {
      return {
        ok: false, status: "failed", notFound: false, body: null,
        message: "La web externa devolvió la página de login (sesión rechazada).",
        ...base,
      };
    }
    return { ok: false, status: "failed", notFound: false, body: null, message: push.message, ...base };
  } catch (err) {
    return {
      ok: false, status: "failed", notFound: false, body: null,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}
