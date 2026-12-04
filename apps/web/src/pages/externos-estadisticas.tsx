import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, ArrowRight, Loader2, RefreshCw } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { fetchStats, type Stats } from '@/lib/m9'

function MetricCard({
  label,
  value,
  hint,
  accent,
}: {
  label: string
  value: number | string
  hint?: string
  accent?: 'primary' | 'destructive' | 'muted'
}) {
  const color =
    accent === 'destructive'
      ? 'text-destructive'
      : accent === 'primary'
        ? 'text-primary'
        : 'text-foreground'
  return (
    <Card>
      <CardHeader className="pb-1">
        <CardDescription>{label}</CardDescription>
        <CardTitle className={`text-3xl ${color}`}>{value}</CardTitle>
      </CardHeader>
      {hint && <CardContent className="pb-3 text-xs text-muted-foreground">{hint}</CardContent>}
    </Card>
  )
}

function Bars({
  data,
  hrefFor,
}: {
  data: { key: string; label: string; count: number }[]
  /** Drill-down al Explorador (V9.4) con el filtro precargado. */
  hrefFor?: (key: string) => string
}) {
  const peak = Math.max(1, ...data.map((d) => d.count))
  if (data.length === 0) {
    return <p className="py-4 text-sm text-muted-foreground">Sin datos en el periodo.</p>
  }
  return (
    <div className="space-y-2">
      {data.map((d) => {
        const bar = (
          <>
            <span className="w-40 shrink-0 truncate text-[13px] text-muted-foreground" title={d.label}>
              {d.label}
            </span>
            <div className="h-5 min-w-0 flex-1 overflow-hidden rounded bg-muted">
              <div
                className="h-full rounded bg-primary/70 transition-all"
                style={{ width: `${Math.max(4, (d.count / peak) * 100)}%` }}
              />
            </div>
            <span className="w-10 text-right text-[13px] font-medium tabular-nums">{d.count}</span>
          </>
        )
        const className = 'flex w-full items-center gap-3 rounded-md px-1 py-0.5 text-left hover:bg-muted/60'
        return hrefFor ? (
          <Link key={d.key} to={hrefFor(d.key)} className={className}>
            {bar}
            <ArrowRight className="size-3.5 shrink-0 text-muted-foreground/60" aria-hidden />
          </Link>
        ) : (
          <div key={d.key} className={className}>
            {bar}
          </div>
        )
      })}
    </div>
  )
}

/**
 * V9.3 — Estadísticas (F9.7). Drill-down: cada bloque enlaza al Explorador
 * (V9.4) precargado con el filtro correspondiente vía query params.
 */
export default function Estadisticas() {
  const [stats, setStats] = useState<Stats | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  async function load() {
    setError(null)
    setLoading(true)
    try {
      setStats(await fetchStats())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error cargando las estadísticas.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (loading && !stats) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="size-6 animate-spin text-primary" aria-label="Cargando" />
      </div>
    )
  }

  const s = stats
  const recentDays = s?.byDay.slice(-14) ?? []

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-heading text-2xl font-bold">Estadísticas</h1>
          <p className="text-sm text-muted-foreground">
            Histórico del módulo · clic en cualquier dato para ver el detalle en el Explorador
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={`size-4 ${loading ? 'animate-spin' : ''}`} aria-hidden />
          Actualizar
        </Button>
      </header>

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <AlertTriangle className="size-4 shrink-0" aria-hidden />
          {error}
        </div>
      )}

      {s && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <MetricCard label="Total sincronizados" value={s.total} />
            <MetricCard
              label="No resueltos"
              value={s.unresolved}
              accent="primary"
              hint="Pendientes en la web"
            />
            <MetricCard label="Exportados al CMMS" value={s.exported} />
            <MetricCard
              label="Sin etiquetar"
              value={s.unlabeled}
              accent={s.unlabeled > 0 ? 'destructive' : undefined}
              hint={s.unlabeled > 0 ? 'En cola del LLM' : 'Todo etiquetado ✓'}
            />
            <MetricCard
              label="Urgentes abiertos"
              value={s.urgentOpen}
              accent={s.urgentOpen > 0 ? 'destructive' : undefined}
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Reportes por etiqueta</CardTitle>
                <CardDescription>
                  Multi-etiqueta: un reporte puede contar en varias · clic para filtrar
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Bars
                  data={s.byLabel.map((l) => ({
                    key: l.id,
                    label: l.name,
                    count: l.count,
                  }))}
                  hrefFor={(id) => `/app/externos/explorador?label=${id}`}
                />
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Habitaciones con más pendientes</CardTitle>
                <CardDescription>Clic para ver sus reportes en el Explorador</CardDescription>
              </CardHeader>
              <CardContent>
                <Bars
                  data={s.topRooms.map((r) => ({ key: r.room, label: r.room, count: r.count }))}
                  hrefFor={(room) => `/app/externos/explorador?room=${encodeURIComponent(room)}&status=open`}
                />
                {s.topRooms.length === 0 && (
                  <p className="py-4 text-sm text-muted-foreground">Sin pendientes.</p>
                )}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Nuevos reportes por día</CardTitle>
              <CardDescription>Últimos 14 días con actividad</CardDescription>
            </CardHeader>
            <CardContent>
              <Bars
                data={recentDays.map((d) => ({ key: d.day, label: d.day, count: d.count }))}
                hrefFor={(day) => `/app/externos/explorador?from=${day}&to=${day}`}
              />
            </CardContent>
          </Card>

          <div className="grid gap-4 sm:grid-cols-2">
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Corridas de sincronización</CardTitle>
                <CardDescription>Últimas 100 corridas registradas</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                <Badge variant="default">{s.runs.success} exitosas</Badge>
                <Badge variant="secondary">{s.runs.partial} parciales</Badge>
                <Badge variant="destructive">{s.runs.failed} fallidas</Badge>
                <Badge variant="outline">{s.runs.total} en total</Badge>
              </CardContent>
            </Card>

            <Card className="flex flex-col justify-center">
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Explorador completo</CardTitle>
                <CardDescription>
                  Combina filtros de texto, habitación, estado, etiqueta y fechas
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Button asChild variant="outline">
                  <Link to="/app/externos/explorador">
                    Abrir Explorador
                    <ArrowRight className="size-4" aria-hidden />
                  </Link>
                </Button>
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  )
}
