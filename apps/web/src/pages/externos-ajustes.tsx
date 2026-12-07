import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Loader2, Mail, RefreshCw, Save } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { toast } from 'sonner'
import AccountsSection from '@/components/externos/accounts-section'
import {
  fetchScraperState,
  fetchSettings,
  fmtDateTime,
  saveSettings,
  sendEmailNow,
  type ReportSettings,
  type ScraperStateView,
} from '@/lib/m9'

/**
 * V9.6 — Configuración del módulo (F9.4/F9.5): email semanal, edad mínima
 * de las tarjetas, parámetros del LLM y semilla. Botón "Enviar ahora"
 * dispara report-email con action=send_now (JWT + admin).
 */
export default function Configuracion() {
  const [settings, setSettings] = useState<ReportSettings | null>(null)
  const [state, setState] = useState<ScraperStateView | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [sending, setSending] = useState(false)

  const load = useCallback(async () => {
    setError(null)
    try {
      const [settingsRows, stateRows] = await Promise.all([fetchSettings(), fetchScraperState()])
      setSettings(settingsRows[0] ?? null)
      setState(stateRows[0] ?? null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error cargando la configuración.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  function patch(p: Partial<ReportSettings>) {
    setSettings((prev) => (prev ? { ...prev, ...p } : prev))
  }

  async function handleSave() {
    if (!settings || saving) return
    setSaving(true)
    try {
      const result = await saveSettings({
        email_enabled: settings.email_enabled,
        email_recipients: settings.email_recipients,
        min_age_hours: settings.min_age_hours,
        llm_batch_size: settings.llm_batch_size,
        llm_max_per_run: settings.llm_max_per_run,
        seed_size: settings.seed_size,
      })
      if (!result.ok) {
        toast.error(result.message ?? 'No se pudo guardar.')
        return
      }
      toast.success('Ajustes guardados.')
      await load()
    } finally {
      setSaving(false)
    }
  }

  async function handleSendNow() {
    if (sending) return
    setSending(true)
    try {
      const result = await sendEmailNow()
      if (!result.ok) {
        toast.error(result.message ?? 'No se pudo disparar el correo.')
        return
      }
      if (result.status === 'sent') toast.success('Correo enviado.')
      else if (result.status === 'skipped')
        toast.info(`Omitido: ${result.reason === 'disabled' ? 'email desactivado' : 'sin destinatarios'}.`)
      else toast.error(`Falló: ${result.reason ?? 'error desconocido'}`)
      await load()
    } finally {
      setSending(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="size-6 animate-spin text-primary" aria-label="Cargando" />
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-heading text-2xl font-bold">Ajustes de reportes</h1>
          <p className="text-sm text-muted-foreground">
            Parámetros del módulo de reportes externos (se guardan con auditoría)
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => void load()}>
            <RefreshCw className="size-4" aria-hidden />
            Recargar
          </Button>
          <Button size="sm" onClick={() => void handleSave()} disabled={saving || !settings}>
            {saving ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />}
            Guardar
          </Button>
        </div>
      </header>

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <AlertTriangle className="size-4 shrink-0" aria-hidden />
          {error}
        </div>
      )}

      {settings && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Mail className="size-4 text-primary" aria-hidden />
                Email semanal
              </CardTitle>
              <CardDescription>
                Lunes 7:00 AM (hora local asumida UTC-6) · último envío:{' '}
                {fmtDateTime(settings.last_email_at)}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between rounded-md border border-border px-3 py-2.5">
                <div>
                  <Label htmlFor="email-enabled">Enviar resumen semanal</Label>
                  <p className="text-xs text-muted-foreground">
                    Silenciar no borra la configuración.
                  </p>
                </div>
                <Switch
                  id="email-enabled"
                  checked={settings.email_enabled}
                  onCheckedChange={(v) => patch({ email_enabled: v })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="email-recipients">Destinatarios (separados por coma)</Label>
                <Input
                  id="email-recipients"
                  placeholder="gerente@hotel.com, mantto@hotel.com"
                  value={settings.email_recipients}
                  onChange={(e) => patch({ email_recipients: e.target.value })}
                />
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void handleSendNow()}
                  disabled={sending}
                >
                  {sending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                  Enviar ahora
                </Button>
                {settings.last_email_status && (
                  <span className="text-xs text-muted-foreground">
                    Último estado:{' '}
                    {settings.last_email_status === 'sent' && (
                      <Badge variant="default">enviado</Badge>
                    )}
                    {settings.last_email_status === 'skipped' && (
                      <Badge variant="secondary">omitido</Badge>
                    )}
                    {settings.last_email_status === 'failed' && (
                      <Badge variant="destructive">falló</Badge>
                    )}
                  </span>
                )}
              </div>
              {settings.last_email_error && (
                <p className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  {settings.last_email_error}
                </p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Reglas de negocio</CardTitle>
              <CardDescription>
                La edad mínima aplica a las tarjetas de "No resueltos" Y a la validación de export
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="min-age">Edad mínima para exportar (horas)</Label>
                <Input
                  id="min-age"
                  type="number"
                  min={0}
                  max={720}
                  className="w-32"
                  value={settings.min_age_hours}
                  onChange={(e) => patch({ min_age_hours: Number(e.target.value) || 0 })}
                />
                <p className="text-xs text-muted-foreground">
                  Reportes más jóvenes que esto nunca pasan la validación server-side.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="seed-size">Tamaño de semilla (solo antes de la 1ª corrida)</Label>
                <Input
                  id="seed-size"
                  type="number"
                  min={1}
                  max={1000}
                  className="w-32"
                  disabled={state?.seed_completed === true}
                  value={settings.seed_size}
                  onChange={(e) => patch({ seed_size: Number(e.target.value) || 100 })}
                />
                <p className="text-xs text-muted-foreground">
                  {state?.seed_completed
                    ? 'Semilla ya completada: este valor ya no tiene efecto.'
                    : 'Últimos N reportes que importará la primera corrida.'}
                </p>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Clasificación con IA (Gemini)</CardTitle>
              <CardDescription>
                Lotes por corrida; si se acaba la cuota, la siguiente corrida reintenta
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="llm-batch">Reportes por lote</Label>
                <Input
                  id="llm-batch"
                  type="number"
                  min={1}
                  max={200}
                  value={settings.llm_batch_size}
                  onChange={(e) => patch({ llm_batch_size: Number(e.target.value) || 50 })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="llm-max">Máx. por corrida</Label>
                <Input
                  id="llm-max"
                  type="number"
                  min={1}
                  max={2000}
                  value={settings.llm_max_per_run}
                  onChange={(e) => patch({ llm_max_per_run: Number(e.target.value) || 200 })}
                />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Sincronización</CardTitle>
              <CardDescription>Job automático con la web externa</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-sm text-muted-foreground">
              <p>
                Frecuencia:{' '}
                <span className="font-medium text-foreground">cada 60 segundos</span>{' '}
                <span className="text-xs">(decisión 9.19)</span>
              </p>
              <p>
                Fuente: <span className="font-medium text-foreground">playa-blanca-reportes.vercel.app</span>
              </p>
              <p>
                Sesión:{' '}
                {state?.session_active ? (
                  <Badge variant="default">activa</Badge>
                ) : (
                  <Badge variant="secondary">se renovará en la próxima corrida</Badge>
                )}
              </p>
              <p>
                Correo automático: <span className="font-medium text-foreground">lunes 7:00 AM</span>{' '}
                <span className="text-xs">(UTC-6 asumido — confirmar con el hotel)</span>
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      {/* S9.1 — Cuentas externas (decisión 9.18): mapeo usuario → cuenta */}
      <AccountsSection />
    </div>
  )
}
