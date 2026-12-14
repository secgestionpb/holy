// Capa de datos del Módulo 9 — Reportes Externos (V9.1–V9.6, F9.1–F9.6)
// Patrón apiFetch/getJson de apps/web (auth.ts). Todas las queries van con
// JWT de usuario; RLS has_role('administrador') filtra en el servidor.
import { apiFetch } from '@/lib/auth'

// ============ Tipos ============

export type ReportLabel = {
  id: string
  name: string
  description: string | null
  damage_eligible: boolean
  is_active: boolean
  sort_order: number
}

export type LabelLink = {
  label_id: string
  source: 'llm' | 'manual'
  report_labels: Pick<ReportLabel, 'id' | 'name' | 'damage_eligible' | 'is_active'> | null
}

export type ScrapedReport = {
  id: string
  description: string
  image_url: string | null
  room_number: string | null
  urgent: boolean
  created_by: string | null
  source_created_at: string
  resolved: boolean
  resolved_at: string | null
  resolved_by: string | null
  resolution_notes: string | null
  first_seen_at: string
  last_synced_at: string
  llm_classified_at: string | null
  damage_exported_at: string | null
  damage_report_id: string | null
  scraped_report_labels?: LabelLink[]
  /** Payload crudo de la web (attempts, resolutionImageUrl, … — M9.5). */
  raw?: Record<string, unknown> | null
}

export type ScraperRun = {
  id: string
  started_at: string
  finished_at: string | null
  status: 'running' | 'success' | 'partial' | 'failed'
  fetched_count: number
  new_count: number
  updated_count: number
  classified_count: number
  error_message: string | null
  detail: Record<string, unknown> | null
}

export type ScraperStateView = {
  id: boolean
  session_active: boolean
  cookie_expires_at: string | null
  last_login_at: string | null
  seed_completed: boolean
  seed_cutoff_at: string | null
  updated_at: string
}

export type ReportSettings = {
  id: boolean
  email_enabled: boolean
  email_recipients: string
  min_age_hours: number
  llm_batch_size: number
  llm_max_per_run: number
  seed_size: number
  last_email_at: string | null
  last_email_status: 'sent' | 'failed' | 'skipped' | null
  last_email_error: string | null
  updated_at: string
}

export type ExportResult = {
  ok: boolean
  created?: { id: string; report_id: string }[]
  rejected?: { id: string; reason: string }[]
  message?: string
  error?: string
}

// ============ Helpers ============

type PgError = { message?: string; code?: string }

async function restErrorMessage(response: Response, fallback: string): Promise<string> {
  if (response.status === 403 || response.status === 401) {
    return 'No tienes permisos para esta operación.'
  }
  const body = (await response.json().catch(() => null)) as PgError | null
  return body?.message ?? fallback
}

async function getJson<T>(path: string, fallback: string): Promise<T> {
  const response = await apiFetch(path)
  if (!response.ok) throw new Error(await restErrorMessage(response, fallback))
  return (await response.json()) as T
}

/** POST con body JSON vacío — patrón para funciones RPC sin argumentos. */
async function rpcPost<T>(path: string, fallback: string): Promise<T> {
  const response = await apiFetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  })
  if (!response.ok) throw new Error(await restErrorMessage(response, fallback))
  return (await response.json()) as T
}

const LABELS_SELECT =
  '*,scraped_report_labels(label_id,source,report_labels(id,name,damage_eligible,is_active))'

// ============ V9.1 — Estado (vista + corridas) ============

export function fetchScraperState(): Promise<ScraperStateView[]> {
  return getJson('/rest/v1/v9_scraper_state?select=*&order=id', 'No se pudo leer el estado del scraper.')
}

export function fetchRuns(limit = 25): Promise<ScraperRun[]> {
  return getJson(
    `/rest/v1/scraper_runs?select=*&order=started_at.desc&limit=${limit}`,
    'No se pudo leer el historial de corridas.',
  )
}

// ============ V9.2 — Reportes no resueltos ============

/**
 * Filtro de tarjetas (decisión 9.5): resolved=false + sin exportar +
 * antigüedad > min_age_hours. Devuelve etiquetas embebidas (chips).
 */
export async function fetchUnresolved(minAgeHours: number): Promise<ScrapedReport[]> {
  const cutoff = new Date(Date.now() - Math.max(0, minAgeHours) * 3600 * 1000).toISOString()
  const params = new URLSearchParams({
    select: LABELS_SELECT,
    resolved: 'is.false',
    damage_exported_at: 'is.null',
    source_created_at: `lt.${cutoff}`,
    order: 'source_created_at.desc',
    limit: '500',
  })
  return getJson(`/rest/v1/scraped_reports?${params}`, 'No se pudieron cargar los reportes.')
}

// ============ V9.7 — Bandeja "Reportes del App" (decisión 9.22) ============

/**
 * Filtro de la bandeja: resolved=false + sin exportar, SIN el filtro de
 * antigüedad de V9.2 (esta vista muestra TODOS los no resueltos), orden
 * SIEMPRE decreciente por source_created_at (9.19).
 */
export async function fetchAppInbox(): Promise<ScrapedReport[]> {
  const params = new URLSearchParams({
    select: LABELS_SELECT,
    resolved: 'is.false',
    damage_exported_at: 'is.null',
    order: 'source_created_at.desc',
    limit: '200',
  })
  return getJson(`/rest/v1/scraped_reports?${params}`, 'No se pudieron cargar los reportes.')
}

// ============ V9.4 — Explorador ============

export type ExplorerFilters = {
  description?: string
  room?: string
  status?: 'all' | 'open' | 'resolved'
  urgent?: boolean
  exported?: boolean
  labelId?: string
  from?: string
  to?: string
}

export type PageResult<T> = { rows: T[]; total: number }

export async function fetchExplorer(
  filters: ExplorerFilters,
  page: number,
  pageSize = 25,
): Promise<PageResult<ScrapedReport>> {
  // !inner en el select: sin etiqueta que coincida, el reporte no aparece
  const select = filters.labelId
    ? '*,scraped_report_labels!inner(label_id,source,report_labels(id,name,damage_eligible,is_active))'
    : LABELS_SELECT
  const params = new URLSearchParams({ select, order: 'source_created_at.desc' })
  if (filters.description) params.set('description', `ilike.*${filters.description}*`)
  if (filters.room) params.set('room_number', `ilike.*${filters.room}*`)
  if (filters.status === 'open') params.set('resolved', 'is.false')
  if (filters.status === 'resolved') params.set('resolved', 'is.true')
  if (filters.urgent !== undefined) params.set('urgent', `eq.${filters.urgent}`)
  if (filters.exported !== undefined) params.set('damage_exported_at', filters.exported ? 'not.is.null' : 'is.null')
  if (filters.labelId) params.set('scraped_report_labels.label_id', `eq.${filters.labelId}`)

  // Rango de fechas: PostgREST no admite el mismo operador dos veces en un
  // parámetro repetido → usar and=(op.col,op.col)
  const range: string[] = []
  if (filters.from) range.push(`source_created_at.gte.${filters.from}`)
  if (filters.to) range.push(`source_created_at.lte.${filters.to}`)
  if (range.length > 0) params.set('and', `(${range.join(',')})`)

  const start = page * pageSize
  const response = await apiFetch(`/rest/v1/scraped_reports?${params}`, {
    headers: {
      Prefer: 'count=exact',
      Range: `${start}-${start + pageSize - 1}`,
      RangeUnit: 'items',
    },
  })
  if (!response.ok) throw new Error(await restErrorMessage(response, 'No se pudo cargar el explorador.'))
  const total = Number(response.headers.get('content-range')?.split('/')[1] ?? 0)
  const rows = (await response.json()) as ScrapedReport[]
  return { rows, total }
}

// ============ V9.3 — Estadísticas ============

export type Stats = {
  total: number
  unresolved: number
  exported: number
  unlabeled: number
  urgentOpen: number
  byLabel: { id: string; name: string; count: number; damage_eligible: boolean }[]
  byDay: { day: string; count: number }[]
  topRooms: { room: string; count: number }[]
  runs: { total: number; failed: number; partial: number; success: number }
}

/** Agregados calculados en cliente (el volumen del módulo es acotado:
 *  semilla + reportes nuevos; PostagREST no soporta GROUP BY). */
export async function fetchStats(): Promise<Stats> {
  const params = new URLSearchParams({
    select: 'id,room_number,source_created_at,resolved,damage_exported_at,llm_classified_at,urgent,scraped_report_labels(label_id,report_labels(id,name,damage_eligible))',
    limit: '5000',
  })
  const [reports, runs] = await Promise.all([
    getJson<ScrapedReport[]>(`/rest/v1/scraped_reports?${params}`, 'No se pudieron cargar los datos.'),
    getJson<ScraperRun[]>('/rest/v1/scraper_runs?select=status&limit=1000', 'No se pudo leer el historial.'),
  ])

  const labelCounts = new Map<string, { id: string; count: number; eligible: boolean }>()
  const dayCounts = new Map<string, number>()
  const roomCounts = new Map<string, number>()
  let unresolved = 0
  let exported = 0
  let unlabeled = 0
  let urgentOpen = 0

  for (const r of reports) {
    if (r.damage_exported_at) exported++
    if (r.resolved) continue
    unresolved++
    if (r.urgent) urgentOpen++
    const day = r.source_created_at.slice(0, 10)
    dayCounts.set(day, (dayCounts.get(day) ?? 0) + 1)
    if (r.room_number) roomCounts.set(r.room_number, (roomCounts.get(r.room_number) ?? 0) + 1)

    const links = r.scraped_report_labels ?? []
    if (links.length === 0) unlabeled++
    for (const link of links) {
      const name = link.report_labels?.name ?? '?'
      const prev = labelCounts.get(name) ?? {
        id: link.report_labels?.id ?? link.label_id,
        count: 0,
        eligible: link.report_labels?.damage_eligible ?? true,
      }
      prev.count++
      labelCounts.set(name, prev)
    }
  }

  const byDay = [...dayCounts.entries()]
    .map(([day, count]) => ({ day, count }))
    .sort((a, b) => a.day.localeCompare(b.day))

  return {
    total: reports.length,
    unresolved,
    exported,
    unlabeled,
    urgentOpen,
    byLabel: [...labelCounts.entries()]
      .map(([name, v]) => ({ id: v.id, name, count: v.count, damage_eligible: v.eligible }))
      .sort((a, b) => b.count - a.count),
    byDay,
    topRooms: [...roomCounts.entries()]
      .map(([room, count]) => ({ room, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8),
    runs: {
      total: runs.length,
      success: runs.filter((r) => r.status === 'success').length,
      partial: runs.filter((r) => r.status === 'partial').length,
      failed: runs.filter((r) => r.status === 'failed').length,
    },
  }
}

// ============ V9.5 — Etiquetas (CRUD) ============

export function fetchLabels(): Promise<ReportLabel[]> {
  return getJson('/rest/v1/report_labels?select=*&order=sort_order,name', 'No se pudo cargar el catálogo.')
}

export function fetchLabelCounts(): Promise<{ label_id: string; n: number }[]> {
  // Conteo por etiqueta: se trae solo label_id y se cuenta en cliente
  return getJson(
    '/rest/v1/scraped_report_labels?select=label_id&limit=20000',
    'No se pudieron contar las asignaciones.',
  )
}

export async function saveLabel(
  label: Partial<ReportLabel> & { name: string },
  id?: string,
): Promise<{ ok: boolean; message?: string }> {
  const path = id ? `/rest/v1/report_labels?id=eq.${id}` : '/rest/v1/report_labels'
  const response = await apiFetch(path, {
    method: id ? 'PATCH' : 'POST',
    headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: JSON.stringify(label),
  })
  if (!response.ok) return { ok: false, message: await restErrorMessage(response, 'No se pudo guardar la etiqueta.') }
  return { ok: true }
}

export async function deleteLabel(id: string): Promise<{ ok: boolean; message?: string }> {
  const response = await apiFetch(`/rest/v1/report_labels?id=eq.${id}`, { method: 'DELETE' })
  if (!response.ok) return { ok: false, message: await restErrorMessage(response, 'No se pudo eliminar la etiqueta.') }
  // Reportes que quedaron sin ninguna etiqueta → recola al LLM (decisión 9.13)
  await requeueUnlabeled()
  return { ok: true }
}

// ============ F9.6 — Asignación manual de etiquetas ============

export async function assignLabel(reportId: string, labelId: string): Promise<{ ok: boolean; message?: string }> {
  const response = await apiFetch('/rest/v1/scraped_report_labels', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ report_id: reportId, label_id: labelId, source: 'manual' }),
  })
  if (!response.ok && response.status !== 409) {
    return { ok: false, message: await restErrorMessage(response, 'No se pudo asignar la etiqueta.') }
  }
  return { ok: true }
}

export async function removeLabel(reportId: string, labelId: string): Promise<{ ok: boolean; message?: string }> {
  const response = await apiFetch(
    `/rest/v1/scraped_report_labels?report_id=eq.${reportId}&label_id=eq.${labelId}`,
    { method: 'DELETE' },
  )
  if (!response.ok) return { ok: false, message: await restErrorMessage(response, 'No se pudo quitar la etiqueta.') }
  // Si quedó sin ninguna → vuelve a la cola del LLM (9.13)
  await requeueUnlabeled()
  return { ok: true }
}

async function requeueUnlabeled(): Promise<void> {
  await apiFetch('/rest/v1/rpc/fn_requeue_unlabeled_reports', { method: 'POST' })
}

// ============ F9.8 — Resolución desde el CMMS (Edge Function) ============

export type ResolveResult = {
  ok: boolean
  push_status?: 'ok' | 'failed'
  push_error?: string
  resolved_via?: 'user' | 'scraper_fallback' | null
  evidence_path?: string
  message?: string
  error?: string
}

/**
 * F9.8: multipart a report-resolve (reportId, notes, image) con el JWT del
 * usuario; el servidor re-valida y escribe el cierre en la web externa.
 * push_status='failed' NO es error para el usuario: la resolución local
 * quedó y F9.9 reintenta (9.28) — el caller solo avisa.
 */
export async function resolveReport(input: {
  reportId: string
  notes: string
  file: File
}): Promise<ResolveResult> {
  const form = new FormData()
  form.append('reportId', input.reportId)
  form.append('notes', input.notes)
  form.append('image', input.file)
  // Sin Content-Type: el browser pone el boundary del multipart
  const response = await apiFetch('/functions/v1/report-resolve', { method: 'POST', body: form })
  const data = (await response.json().catch(() => null)) as ResolveResult | null
  if (!data) return { ok: false, message: 'No se pudo resolver el reporte.' }
  if (!data.ok) {
    return { ok: false, message: data.message ?? data.error ?? 'No se pudo resolver el reporte.' }
  }
  return data
}

// ============ F9.10 — Asignación a Mantenimiento (decisión 9.30) ============

export type AssignableUser = { username: string; displayName: string; cargo: string }

export type AssignResult = {
  ok: boolean
  report?: Record<string, unknown> | null
  message?: string
}

/** Usuarios del grupo Mantenimiento vía report-assign (lista de la web). */
export async function fetchAssignableUsers(): Promise<AssignableUser[]> {
  const data = await getJson<{ users?: AssignableUser[] } | AssignableUser[]>(
    '/functions/v1/report-assign?action=list',
    'No se pudo cargar la lista de usuarios.',
  )
  return Array.isArray(data) ? data : (data.users ?? [])
}

/**
 * Asigna el reporte a un usuario de la web (push — el CMMS no persiste
 * nada: assignedTo/At/By vuelven en raw con el siguiente sync).
 */
export async function assignReport(input: {
  reportId: string
  username: string
}): Promise<AssignResult> {
  const response = await apiFetch('/functions/v1/report-assign', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reportId: input.reportId, assignedTo: [input.username] }),
  })
  const data = (await response.json().catch(() => null)) as AssignResult | null
  if (!response.ok || !data?.ok) {
    return { ok: false, message: data?.message ?? 'No se pudo asignar el reporte.' }
  }
  return data
}

// ============ S9.1 — Cuentas externas (V9.6 — decisión 9.18) ============

export type ExternalAccount = {
  user_id: string
  full_name: string | null
  email: string
  pb_username: string
  is_active: boolean
  last_login_at: string | null
  cookie_expires_at: string | null
  session_active: boolean
  created_at: string
  updated_at: string
}

/** La tabla no tiene policies: la ÚNICA lectura admin es esta función. */
export function fetchExternalAccounts(): Promise<ExternalAccount[]> {
  return rpcPost<ExternalAccount[]>(
    '/rest/v1/rpc/fn_v9_external_accounts',
    'No se pudieron cargar las cuentas externas.',
  )
}

export type CmmsResolve = {
  resolved_by_cmms: string | null
  resolved_at: string | null
  resolve_push_status: string | null
  resolve_push_error: string | null
  resolved_via: string | null
}

/** Últimos resolves hechos desde el CMMS — estado del push por cuenta (S9.1). */
export function fetchCmmsResolves(limit = 100): Promise<CmmsResolve[]> {
  const params = new URLSearchParams({
    select: 'resolved_by_cmms,resolved_at,resolve_push_status,resolve_push_error,resolved_via',
    resolved_source: 'eq.cmms',
    order: 'resolved_at.desc',
    limit: String(limit),
  })
  return getJson(`/rest/v1/scraped_reports?${params}`, 'No se pudo leer el historial de resoluciones.')
}

export type AccountActionResult = { ok: boolean; message?: string }

/** CRUD vía Edge Function report-accounts (la contraseña NUNCA viaja de vuelta). */
export async function saveExternalAccount(input: {
  action: 'create' | 'update' | 'delete'
  userId: string
  pbUsername?: string
  pbPassword?: string
  isActive?: boolean
}): Promise<AccountActionResult> {
  const response = await apiFetch('/functions/v1/report-accounts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  const data = (await response.json().catch(() => null)) as
    | { ok?: boolean; message?: string; error?: string }
    | null
  if (!response.ok || !data?.ok) {
    return { ok: false, message: data?.message ?? data?.error ?? 'No se pudo guardar la cuenta.' }
  }
  return { ok: true }
}

export type SimpleUser = { id: string; full_name: string | null; email: string; is_active: boolean }

/** Usuarios del CMMS para el select de alta de cuentas (M9.7). */
export function fetchUsersForAccounts(): Promise<SimpleUser[]> {
  return getJson(
    '/rest/v1/users?select=id,full_name,email,is_active&order=full_name.asc',
    'No se pudieron cargar los usuarios.',
  )
}

// ============ F9.3 — Export manual (Edge Function con re-validación) ============

export async function exportReports(ids: string[]): Promise<ExportResult> {
  const response = await apiFetch('/functions/v1/report-export', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids }),
  })
  const data = (await response.json().catch(() => null)) as ExportResult | null
  if (!response.ok || !data) {
    return { ok: false, message: data?.message ?? data?.error ?? 'Falló el export.' }
  }
  return data
}

// ============ F9.5 — Email semanal ============

export function fetchSettings(): Promise<ReportSettings[]> {
  return getJson('/rest/v1/report_settings?select=*', 'No se pudo leer la configuración.')
}

export async function saveSettings(patch: Partial<ReportSettings>): Promise<{ ok: boolean; message?: string }> {
  const response = await apiFetch('/rest/v1/report_settings?id=eq.true', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  })
  if (!response.ok) return { ok: false, message: await restErrorMessage(response, 'No se pudo guardar la configuración.') }
  return { ok: true }
}

export type EmailResult = { ok: boolean; status?: string; reason?: string; message?: string }

export async function sendEmailNow(): Promise<EmailResult> {
  const response = await apiFetch('/functions/v1/report-email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'send_now' }),
  })
  const data = (await response.json().catch(() => null)) as EmailResult | null
  if (!response.ok || !data) return { ok: false, message: 'No se pudo disparar el correo.' }
  return data
}

// ============ Helpers de presentación ============

const RUN_STATUS_LABEL: Record<ScraperRun['status'], string> = {
  running: 'En curso',
  success: 'Exitosa',
  partial: 'Parcial',
  failed: 'Fallida',
}

export function runStatusLabel(status: ScraperRun['status']): string {
  return RUN_STATUS_LABEL[status] ?? status
}

const REJECT_REASON: Record<string, string> = {
  no_existe: 'ya no existe',
  ya_exportado: 'ya estaba exportado',
  ya_resuelto: 'ya está resuelto en la web',
  muy_reciente: 'muy reciente (edad mínima)',
  sin_etiqueta: 'sin etiquetas',
  sin_etiqueta_elegible: 'sin etiquetas de daño elegibles',
}

export function rejectReason(reason: string): string {
  return REJECT_REASON[reason] ?? reason
}

export function fmtDateTime(iso: string | null): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('es-MX', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function fmtDate(iso: string | null): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' })
}

export function hoursOld(iso: string): number {
  return Math.floor((Date.now() - new Date(iso).getTime()) / 3600000)
}
