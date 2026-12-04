#!/usr/bin/env node
// Creación masiva de ubicaciones (tabla `locations`).
//
// Uso:
//   node scripts/create-locations.mjs --file ubicaciones.xlsx           # dry-run (por defecto)
//   node scripts/create-locations.mjs --file ubicaciones.xlsx --write   # inserta en la BD
//   node scripts/create-locations.mjs --seed --write                    # usa SEED_PATHS de abajo
//   node scripts/create-locations.mjs --file ubicaciones.csv --write --user <uuid>
//   node scripts/create-locations.mjs --help
//
// Formato del archivo (.xlsx o .csv): UNA columna llamada "ruta", con valores
// separados por "/" que arrancan en la raíz existente (normalmente "Hotel"):
//
//   ruta
//   Hotel/Torre A/Piso 1/Habitación 101
//   Hotel/Torre A/Piso 1/Habitación 102
//   Hotel/Torre A/Piso 2/Área común
//
// Reglas (idénticas a las del edge function m1-import-assets):
//   - `kind` por profundidad: nivel 1 → building, nivel 2 → floor, ≥3 → zone.
//   - `depth` lo calcula el trigger de la BD (máximo 5 niveles desde la raíz).
//   - Idempotente: lo que ya existe se omite (UNIQUE (parent_id, name)).
//   - No modifica ni reubica nada existente: solo inserta nodos nuevos.

import { readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// ============ Definición propia (flag --seed) ============
// Rutas a crear escritas a mano. Se usan con `--seed` (combinable con --file).
const SEED_PATHS = [
  // 'Hotel/Torre A/Piso 1/Habitación 101',
  // 'Hotel/Torre A/Piso 1/Habitación 102',
]

const HELP = `Creación masiva de ubicaciones (tabla locations).

Uso:
  node scripts/create-locations.mjs --file ubicaciones.xlsx           # dry-run (por defecto)
  node scripts/create-locations.mjs --file ubicaciones.xlsx --write   # inserta en la BD
  node scripts/create-locations.mjs --seed --write                    # usa SEED_PATHS de abajo
  node scripts/create-locations.mjs --file ubicaciones.csv --write --user <uuid> [--verbose]
  node scripts/create-locations.mjs --help

Formato del archivo (.xlsx o .csv): UNA columna llamada "ruta", con valores
separados por "/" que arrancan en la raíz existente (normalmente "Hotel"):

  ruta
  Hotel/Torre A/Piso 1/Habitación 101
  Hotel/Torre A/Piso 1/Habitación 102
  Hotel/Torre A/Piso 2/Área común

Reglas (idénticas a las del edge function m1-import-assets):
  - kind por profundidad: nivel 1 → building, nivel 2 → floor, ≥3 → zone.
  - depth lo calcula el trigger de la BD (máximo 5 niveles desde la raíz).
  - Idempotente: lo que ya existe se omite (UNIQUE (parent_id, name)).
  - No modifica ni reubica nada existente: solo inserta nodos nuevos.`

// ============ CLI ============

const args = process.argv.slice(2)
const opts = { file: null, seed: false, write: false, user: null, verbose: false }

for (let i = 0; i < args.length; i++) {
  const arg = args[i]
  if (arg === '--file') opts.file = args[++i]
  else if (arg === '--seed') opts.seed = true
  else if (arg === '--write') opts.write = true
  else if (arg === '--user') opts.user = args[++i]
  else if (arg === '--verbose' || arg === '-v') opts.verbose = true
  else if (arg === '--help' || arg === '-h') {
    console.log(HELP)
    process.exit(0)
  } else {
    console.error(`Argumento desconocido: ${arg} (usa --help)`)
    process.exit(1)
  }
}

if (!opts.file && !opts.seed) {
  console.error('Falta la fuente: pasa --file <archivo.xlsx|.csv> o --seed.')
  console.error('Uso: node scripts/create-locations.mjs --file ubicaciones.xlsx [--write] [--user <uuid>] [--verbose]')
  process.exit(1)
}

// ============ Entorno (.env.local, mismo patrón que create-admin.mjs) ============

const envPath = path.join(root, '.env.local')
if (!existsSync(envPath)) {
  console.error(`No existe ${envPath}`)
  process.exit(1)
}
const env = {}
for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
  const i = line.indexOf('=')
  if (i > 0 && !line.startsWith('#')) env[line.slice(0, i).trim()] = line.slice(i + 1).trim()
}

const SUPABASE_URL = env.SUPABASE_URL
const SERVICE_KEY = env.SUPABASE_SERVICE_ROLE_KEY
if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error('Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY en .env.local')
  process.exit(1)
}

const headers = {
  'Content-Type': 'application/json',
  apikey: SERVICE_KEY,
  Authorization: `Bearer ${SERVICE_KEY}`,
}

// ============ Helpers ============

/** Mayúsculas + sin acentos + espacios simples (misma regla que m1-import.ts). */
function normLabel(value) {
  return String(value)
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** kind por profundidad: 1 → building, 2 → floor, ≥3 → zone (mismo criterio que m1-import-assets). */
function kindForDepth(depth) {
  return depth <= 1 ? 'building' : depth === 2 ? 'floor' : 'zone'
}

function segmentsOf(rawPath) {
  return String(rawPath)
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean)
}

// ============ Lectura del archivo ============

function cellToString(value) {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  if (Array.isArray(value)) return value.map((p) => (typeof p === 'string' ? p : p.text ?? '')).join('')
  if (typeof value === 'object') {
    if (typeof value.text === 'string') return value.text
    if (Array.isArray(value.richText)) return value.richText.map((p) => p.text ?? '').join('')
    if (value.result !== undefined && value.result !== null) return String(value.result)
    if (typeof value.hyperlink === 'string') return value.hyperlink
    return ''
  }
  return String(value)
}

function parseCsv(text) {
  const clean = text.replace(/^\uFEFF/, '')
  const firstLine = clean.split(/\r?\n/)[0] ?? ''
  const delimiter = [';', '\t', '|'].reduce(
    (best, d) => (firstLine.split(d).length > firstLine.split(best).length ? d : best),
    ',',
  )
  const rows = []
  let row = []
  let field = ''
  let inQuotes = false
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"'
          i++
        } else inQuotes = false
      } else field += ch
    } else if (ch === '"') inQuotes = true
    else if (ch === delimiter) {
      row.push(field)
      field = ''
    } else if (ch === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else if (ch !== '\r') field += ch
  }
  if (field !== '' || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

async function readRows(filePath) {
  if (!existsSync(filePath)) {
    console.error(`No existe el archivo: ${filePath}`)
    process.exit(1)
  }
  if (/\.csv$/i.test(filePath)) {
    return parseCsv(readFileSync(filePath, 'utf8')).map((cells, i) => ({ row: i + 1, cells }))
  }
  if (!/\.xlsx$/i.test(filePath)) {
    console.error('Formato no soportado: usa .xlsx o .csv')
    process.exit(1)
  }
  // exceljs es dependencia de apps/web; se resuelve desde ahí (pnpm) para no
  // agregar dependencias nuevas al root.
  let ExcelJS
  try {
    const webRequire = createRequire(path.join(root, 'apps', 'web', 'package.json'))
    ExcelJS = webRequire('exceljs')
  } catch (err) {
    console.error(`No se pudo cargar exceljs desde apps/web: ${err.message}`)
    process.exit(1)
  }
  const workbook = new ExcelJS.Workbook()
  try {
    await workbook.xlsx.readFile(filePath)
  } catch (err) {
    console.error(`No se pudo leer el .xlsx (${err.message}). Verifica que sea un archivo válido.`)
    process.exit(1)
  }
  const sheet = workbook.worksheets[0]
  if (!sheet) {
    console.error('El archivo no tiene hojas.')
    process.exit(1)
  }
  const out = []
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    const cells = []
    row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      cells[colNumber - 1] = cellToString(cell.value)
    })
    out.push({ row: rowNumber, cells })
  })
  return out
}

/** Extrae las rutas: columna "ruta" (o la única columna del archivo). */
function extractPaths(rows) {
  if (rows.length === 0) {
    console.error('El archivo no tiene filas.')
    process.exit(1)
  }
  const firstCells = rows[0].cells.map((c) => String(c ?? '').trim())
  const colRuta = firstCells.map((c) => normLabel(c)).indexOf('RUTA')
  let col = colRuta
  let start = 1
  if (col === -1) {
    const nonEmpty = firstCells.filter((c) => c !== '')
    if (nonEmpty.length > 1) {
      console.error(
        `No se encontró la columna "ruta" (se espera una sola columna). Encabezados: ${firstCells.filter(Boolean).join(' | ')}`,
      )
      process.exit(1)
    }
    col = 0
    // Una única columna: si la primera celda parece una ruta (contiene "/"),
    // el archivo no tiene encabezado y esa fila es el primer dato.
    if (nonEmpty.length === 1 && nonEmpty[0].includes('/')) start = 0
    if (nonEmpty.length === 0) start = 0
  }
  if (rows.length <= start) {
    console.error('El archivo no tiene filas de datos.')
    process.exit(1)
  }
  return rows.slice(start).map(({ row, cells }) => ({ row, path: String(cells[col] ?? '').trim() }))
}

// ============ Carga de ubicaciones existentes ============

let locations = []
let childrenOf = new Map()

function indexLocations() {
  childrenOf = new Map()
  for (const loc of locations) {
    const key = loc.parent_id ?? ''
    const list = childrenOf.get(key) ?? []
    list.push(loc)
    childrenOf.set(key, list)
  }
}

async function fetchLocations() {
  locations = []
  const pageSize = 1000
  for (let offset = 0; ; offset += pageSize) {
    const url =
      `${SUPABASE_URL}/rest/v1/locations` +
      `?select=id,parent_id,name,depth,is_active&order=depth.asc,name.asc` +
      `&limit=${pageSize}&offset=${offset}`
    const res = await fetch(url, { headers })
    if (!res.ok) {
      console.error(`No se pudieron leer las ubicaciones: ${res.status} ${await res.text()}`)
      process.exit(1)
    }
    const page = await res.json()
    locations.push(...page)
    if (page.length < pageSize) break
  }
  indexLocations()
}

// ============ Resolución / creación ============

const synthetic = { n: 0 }

/**
 * Devuelve la cadena faltante para completar `rawPath`.
 * { exists: true } | { cursor, missing: [] } | { error }
 */
function resolvePath(rawPath) {
  const segments = segmentsOf(rawPath)
  if (segments.length === 0) return { error: 'Falta la ruta de ubicación.' }

  const roots = locations.filter((l) => l.parent_id === null)
  if (roots.length === 0) return { error: 'No hay ubicaciones raíz en la BD.' }

  // La ruta debe arrancar en una raíz existente: evita crear ramas huérfanas
  // por un error de tipeo en el primer segmento.
  const root = roots.find((r) => normLabel(r.name) === normLabel(segments[0]))
  if (!root) {
    return {
      error: `El primer segmento no coincide con ninguna raíz existente (${roots.map((r) => r.name).join(', ')}).`,
    }
  }

  let cursor = root
  let idx = 1
  while (idx < segments.length) {
    const child = (childrenOf.get(cursor.id) ?? []).find(
      (l) => normLabel(l.name) === normLabel(segments[idx]),
    )
    if (!child) break
    if (!child.is_active) {
      return { error: `La ubicación "${segments.slice(0, idx + 1).join(' / ')}" está desactivada.` }
    }
    cursor = child
    idx++
  }
  if (idx === segments.length) return { exists: true, cursor }

  const missing = segments.slice(idx)
  if (cursor.depth + missing.length > 5) {
    return { error: `La ruta "${rawPath}" excede la profundidad máxima de 5 niveles.` }
  }
  return { cursor, missing }
}

async function insertNode(parent, name) {
  const body = { parent_id: parent.id, name, kind: kindForDepth(parent.depth + 1) }
  if (opts.user) body.created_by = opts.user
  const res = await fetch(`${SUPABASE_URL}/rest/v1/locations`, {
    method: 'POST',
    headers: { ...headers, Prefer: 'return=representation' },
    body: JSON.stringify(body),
  })
  if (res.ok) return { ok: true, row: (await res.json())[0] }
  const text = await res.text()
  if (res.status === 409) {
    // UNIQUE (parent_id, name): reutiliza el nodo que ganó la carrera.
    const url =
      `${SUPABASE_URL}/rest/v1/locations?select=id,parent_id,name,depth,is_active` +
      `&parent_id=eq.${parent.id}&name=eq.${encodeURIComponent(name)}`
    const retry = await fetch(url, { headers })
    const rows = retry.ok ? await retry.json() : []
    if (rows.length > 0) return { ok: true, row: rows[0], raced: true }
  }
  return { ok: false, message: `${res.status} ${text}` }
}

function trackNode(row) {
  locations.push(row)
  const key = row.parent_id ?? ''
  const list = childrenOf.get(key) ?? []
  list.push(row)
  childrenOf.set(key, list)
}

/** Ruta completa (para el reporte): camina hacia arriba hasta la raíz. */
function fullRoute(node) {
  const parts = [node.name]
  let cursor = node
  while (cursor.parent_id) {
    const parent = locations.find((l) => l.id === cursor.parent_id)
    if (!parent) break
    parts.unshift(parent.name)
    cursor = parent
  }
  return parts.join(' / ')
}

/** Nodo simulado para que el dry-run y los duplicados internos se comporten igual que en la escritura. */
function simulateNode(parent, name) {
  const row = {
    id: `dry-${++synthetic.n}`,
    parent_id: parent.id,
    name,
    depth: parent.depth + 1,
    is_active: true,
    _dry: true,
  }
  trackNode(row)
  return row
}

// ============ Main ============

const entries = []

if (opts.file) {
  const fileRows = await readRows(path.resolve(root, opts.file))
  entries.push(...extractPaths(fileRows))
}
if (opts.seed) {
  if (SEED_PATHS.length === 0) {
    console.error('SEED_PATHS está vacío: edita el arreglo al inicio de scripts/create-locations.mjs.')
    process.exit(1)
  }
  SEED_PATHS.forEach((p, i) => entries.push({ row: `seed-${i + 1}`, path: p }))
}

await fetchLocations()
const roots = locations.filter((l) => l.parent_id === null)
console.log(`Ubicaciones existentes en la BD: ${locations.length} (raíz: ${roots.map((r) => r.name).join(', ') || 'ninguna'})`)
console.log(`Modo: ${opts.write ? 'ESCRITURA' : 'dry-run (sin escribir; usa --write para insertar)'}\n`)

const created = []
const existing = []
const emptyRows = []
const dupRows = []
const errors = []
const seen = new Set()

for (const { row, path: rawPath } of entries) {
  const raw = String(rawPath ?? '').trim()
  if (!raw) {
    emptyRows.push({ row, path: '(celda vacía)' })
    continue
  }
  const key = normLabel(raw).replace(/\s*\/\s*/g, '/')
  if (seen.has(key)) {
    dupRows.push({ row, path: raw })
    continue
  }
  seen.add(key)

  const resolved = resolvePath(raw)
  if (resolved.error) {
    errors.push({ row, path: raw, message: resolved.error })
    continue
  }
  if (resolved.exists) {
    existing.push({ row, path: raw })
    if (opts.verbose) console.log(`  = ${raw}`)
    continue
  }

  let cursor = resolved.cursor
  const parentName = cursor.name
  let failed = null
  for (const segment of resolved.missing) {
    if (!opts.write) {
      const node = simulateNode(cursor, segment)
      created.push({ row, path: raw, name: segment, depth: node.depth, route: fullRoute(node), dry: true })
      cursor = node
      continue
    }
    const result = await insertNode(cursor, segment)
    if (!result.ok) {
      failed = `No se pudo crear "${segment}": ${result.message}`
      break
    }
    trackNode(result.row)
    created.push({ row, path: raw, name: segment, depth: result.row.depth, route: fullRoute(result.row), parent: parentName })
    cursor = result.row
  }
  if (failed) {
    errors.push({ row, path: raw, message: failed })
    continue
  }
  if (opts.write) {
    console.log(`  + ${resolved.missing.join(' / ')}   (bajo: ${parentName})`)
  }
}

// ============ Reporte ============

if (!opts.write && created.length > 0) {
  console.log('Nodos que se crearían:')
  for (const item of created) {
    console.log(`  ${item.route}   [nivel ${item.depth}]`)
  }
  console.log('')
}

if (dupRows.length > 0) {
  console.log(`Rutas repetidas dentro del archivo (se crean una sola vez): ${dupRows.length}`)
  if (opts.verbose) for (const s of dupRows) console.log(`  ~ fila ${s.row}: ${s.path}`)
}
if (emptyRows.length > 0 && opts.verbose) {
  console.log(`Celdas vacías ignoradas: ${emptyRows.length} (filas ${emptyRows.map((e) => e.row).join(', ')})`)
}

if (errors.length > 0) {
  console.log(`\nErrores: ${errors.length}`)
  for (const e of errors) console.error(`  ! fila ${e.row}: ${e.path} → ${e.message}`)
}

console.log(
  `\nResumen: ${created.length} nodo(s) ${opts.write ? 'creado(s)' : 'a crear'}, ` +
    `${existing.length} ruta(s) ya existían, ${dupRows.length} repetida(s), ` +
    `${emptyRows.length} vacía(s), ${errors.length} error(es).`,
)
if (!opts.write && created.length > 0) console.log('Para insertarlos: añade --write.')

process.exit(errors.length > 0 ? 1 : 0)
