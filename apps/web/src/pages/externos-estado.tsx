import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, CheckCircle2, Cookie, Loader2, RefreshCw, Sprout } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  fetchRuns,
  fetchScraperState,
  fetchSettings,
  fmtDateTime,
  runStatusLabel,
  type ReportSettings,
  type ScraperRun,
  type ScraperStateView,
} from '@/lib/m9'

const STATUS_VARIANT: Record<ScraperRun['status'], 'default' | 'secondary' | 'destructive' | 'outline'> = {
  running: 'outline',
  success: 'default',
  partial: 'secondary',
  failed: 'destructive',
}

function daysLeft(iso: string | null): string {
  if (!iso) return '—'
  const days = Math.ceil((new Date(iso).getTime() - Date.now()) / 86400000)
  if (days <= 0) return 'vencida'
  return `${days} día${days === 1 ? '' : 's'}`
}

export default function Estado() {
  const [state, setState] = useState<ScraperStateView | null>(null)
  const [runs, setRuns] = useState<ScraperRun[]>([])
  const [settings, setSettings] = useState<ReportSettings | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setError(null)
    try {
      const [states, runRows, settingsRows] = await Promise.all([
        fetchScraperState(),
        fetchRuns(25),
        fetchSettings(),
      ])
      setState(states[0] ?? null)
      setRuns(runRows)
      setSettings(settingsRows[0] ?? null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error cargando el estado.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const lastRun = runs[0]
  const failing = lastRun?.status === 'failed'
  const pendingLabels = runs.reduce((acc, r) => acc + (r.status === 'partial' ? 1 : 0), 0)

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="size-6 animate-spin text-primary" aria-label="Cargando" />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-heading text-2xl font-bold">Estado de la sincronización</h1>
          <p className="text-sm text-muted-foreground">
            Job automático cada 30 minutos · clasificación con IA · semilla de{' '}
            {settings?.seed_size ?? 100} reportes
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void load()}>
          <RefreshCw className="size-4" aria-hidden />
          Actualizar
        </Button>
      </header>

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <AlertTriangle className="size-4 shrink-0" aria-hidden />
          {error}
        </div>
      )}

      {failing && (
        <div className="flex items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <div>
            <p className="font-medium">La última sincronización falló</p>
            <p className="mt-0.5 text-destructive/90">{lastRun?.error_message ?? 'Sin detalle.'}</p>
          </div>
        </div>
      )}

      {pendingLabels > 0 && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-300/50 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          <AlertTriangle className="size-4 shrink-0" aria-hidden />
          {pendingLabels} corrida{pendingLabels === 1 ? '' : 's'} quedó con clasificación incompleta
          (cuota de Gemini). Se reintenta automáticamente en la siguiente corrida.
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1.5">
              <Cookie className="size-3.5" aria-hidden /> Sesión con la web
            </CardDescription>
            <CardTitle className="text-lg">
              {state?.session_active ? 'Activa' : 'Sin sesión'}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-[13px] text-muted-foreground">
            {state?.session_active
              ? `Expira en ${daysLeft(state.cookie_expires_at)}`
              : 'Se creará en la próxima corrida'}
            <br />
            Último login: {fmtDateTime(state?.last_login_at ?? null)}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1.5">
              <Sprout className="size-3.5" aria-hidden /> Semilla
            </CardDescription>
            <CardTitle className="text-lg">
              {state?.seed_completed ? 'Completada' : 'Pendiente'}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-[13px] text-muted-foreground">
            {state?.seed_completed ? (
              <>
                Últimos {settings?.seed_size ?? 100} reportes · corte{' '}
                {fmtDateTime(state.seed_cutoff_at)}
              </>
            ) : (
              'La próxima corrida importará los últimos reportes'
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Última corrida</CardDescription>
            <CardTitle className="text-lg">
              {lastRun ? (
                <Badge variant={STATUS_VARIANT[lastRun.status]}>{runStatusLabel(lastRun.status)}</Badge>
              ) : (
                'Sin corridas'
              )}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-[13px] text-muted-foreground">
            {lastRun ? fmtDateTime(lastRun.started_at) : '—'}
            {lastRun && (
              <>
                <br />
                {lastRun.fetched_count} recibidos · {lastRun.new_count} nuevos ·{' '}
                {lastRun.classified_count} clasificados
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Email semanal</CardDescription>
            <CardTitle className="text-lg">
              {settings?.email_enabled ? 'Activado' : 'Desactivado'}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-[13px] text-muted-foreground">
            Último: {fmtDateTime(settings?.last_email_at ?? null)}
            {settings?.last_email_status && (
              <>
                <br />
                {settings.last_email_status === 'sent' && '✓ enviado'}
                {settings.last_email_status === 'skipped' && 'omitido'}
                {settings.last_email_status === 'failed' && '✗ falló'}
              </>
            )}
            <br />
            <Link to="/app/externos/ajustes" className="text-primary underline-offset-4 hover:underline">
              Configurar
            </Link>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <CheckCircle2 className="size-4 text-primary" aria-hidden />
            Historial de corridas
          </CardTitle>
          <CardDescription>
            Cada sincronización registra contadores y errores (append-only)
          </CardDescription>
        </CardHeader>
        <CardContent>
          {runs.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              Aún no hay corridas registradas. El job corre cada 30 minutos.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Inicio</TableHead>
                    <TableHead>Estado</TableHead>
                    <TableHead className="text-right">Recibidos</TableHead>
                    <TableHead className="text-right">Nuevos</TableHead>
                    <TableHead className="text-right">Actualizados</TableHead>
                    <TableHead className="text-right">Clasificados</TableHead>
                    <TableHead>Error</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {runs.map((run) => (
                    <TableRow key={run.id}>
                      <TableCell className="whitespace-nowrap">{fmtDateTime(run.started_at)}</TableCell>
                      <TableCell>
                        <Badge variant={STATUS_VARIANT[run.status]}>
                          {runStatusLabel(run.status)}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">{run.fetched_count}</TableCell>
                      <TableCell className="text-right">{run.new_count}</TableCell>
                      <TableCell className="text-right">{run.updated_count}</TableCell>
                      <TableCell className="text-right">{run.classified_count}</TableCell>
                      <TableCell className="max-w-64 truncate text-muted-foreground">
                        {run.error_message ?? '—'}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
