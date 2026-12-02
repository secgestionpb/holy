import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Usuario sistema para reported_by de los exports del Módulo 9 (decisión 9.9).
// SIN rol (no ingresa al sistema); el email fijo hace de lookup en report-export.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const envPath = path.join(root, '.env.local')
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

// Email fijo: debe coincidir con SYSTEM_USER_EN en supabase/functions/report-export
const EMAIL = 'reportes-externos@sistema.local'
const FULL_NAME = 'Reportes Externos (sistema)'
const PASSWORD = `Pb${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}A1`

const headers = {
  'Content-Type': 'application/json',
  apikey: SERVICE_KEY,
  Authorization: `Bearer ${SERVICE_KEY}`,
}

// ¿Ya existe?
const listRes = await fetch(
  `${SUPABASE_URL}/auth/v1/admin/users?page=1&per_page=200`,
  { headers },
)
if (listRes.ok) {
  const list = await listRes.json()
  const users = Array.isArray(list) ? list : list.users ?? []
  const existing = users.find((u) => u.email?.toLowerCase() === EMAIL)
  if (existing) {
    console.log(`Ya existe: ${EMAIL} (${existing.id})`)
    process.exit(0)
  }
}

const authRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users`, {
  method: 'POST',
  headers,
  body: JSON.stringify({ email: EMAIL, password: PASSWORD, email_confirm: true }),
})
if (!authRes.ok) {
  console.error('auth.admin create falló:', authRes.status, await authRes.text())
  process.exit(1)
}
const authUser = await authRes.json()

const profileRes = await fetch(`${SUPABASE_URL}/rest/v1/users`, {
  method: 'POST',
  headers: { ...headers, Prefer: 'return=representation' },
  body: JSON.stringify({
    id: authUser.id,
    full_name: FULL_NAME,
    email: authUser.email,
    is_active: true,
    must_change_password: false,
  }),
})
if (!profileRes.ok) {
  console.error('insert users falló:', profileRes.status, await profileRes.text())
  process.exit(1)
}

// SIN fila en user_roles (decisión 9.9: no tiene rol, nunca ingresa)
console.log(`Usuario sistema creado: ${EMAIL} (${authUser.id})`)
console.log('  - sin rol (no ingresa al sistema)')
console.log('  - usado por report-export como reported_by')
