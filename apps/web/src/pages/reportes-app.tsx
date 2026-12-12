import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Loader2, RefreshCw, ShoppingCart, Wrench } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import ResolveDialog from '@/components/externos/resolve-dialog'
import { fetchAppInbox, fmtDateTime, type ScrapedReport } from '@/lib/m9'

/** Título de la tarjeta: primeras ~60 letras de la descripción (9.22). */
function reportTitle(description: string): string {
  const clean = (description ?? '').trim().replace(/\s+/g, ' ')
  if (!clean) return 'Reporte sin descripción'
  return clean.length > 60 ? `${clean.slice(0, 60)}…` : clean
}

/**
 * V9.7 — "Reportes del App" (decisión 9.22): bandeja mobile-first en el
 * grupo Operación (roles admin | mantenimiento | técnico). Tarjetas
 * striped con SOLO fecha/hora, título, descripción, ubicación y acciones;
 * polling cada 60 s (9.19). "Pasar a Compra" queda inactivo hasta tener
 * el endpoint de la web (último paso de la iteración).
 */
export default function ReportesApp() {
  const [reports, setReports] = useState<ScrapedReport[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [detailId, setDetailId] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const rows = await fetchAppInbox()
      setReports(rows)
      setError(null)
    } catch (err) {
      // en el polling se conserva la última lista buena y solo se avisa
      setError(err instanceof Error ? err.message : 'Error cargando los reportes.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    let alive = true
    const timer = window.setInterval(() => {
      if (alive) void load()
    }, 60_000) // decisión 9.19 — primer intervalo de polling del repo
    void load()
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [load])

  const detailReport = reports.find((r) => r.id === detailId) ?? null

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="size-6 animate-spin text-primary" aria-label="Cargando" />
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3 px-4">
        <div>
          <h1 className="font-heading text-2xl font-bold">Reportes del App</h1>
          <p className="text-sm text-muted-foreground">
            {reports.length === 0
              ? 'Sin reportes pendientes del app'
              : `${reports.length} pendiente${reports.length === 1 ? '' : 's'} · se actualiza cada 60 s`}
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

      {reports.length === 0 && !error && (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            Sin reportes pendientes del app
          </CardContent>
        </Card>
      )}

      {reports.length > 0 && (
        <div className="divide-y divide-border overflow-hidden rounded-lg border border-border">
          {reports.map((report) => (
            <div
              key={report.id}
              className="flex flex-col gap-3 p-4 even:bg-muted/40 sm:flex-row sm:items-start"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-xs font-medium text-muted-foreground">
                  {fmtDateTime(report.source_created_at)}
                </p>
                <h2 className="text-sm font-semibold leading-snug">
                  {reportTitle(report.description)}
                </h2>
                <p className="whitespace-pre-wrap text-sm text-muted-foreground">
                  {report.description || 'Sin descripción'}
                </p>
                <p className="text-xs text-muted-foreground/80">
                  {report.room_number ? `Habitación ${report.room_number}` : 'Sin ubicación'}
                </p>
              </div>
              <div className="flex shrink-0 gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled
                  title="Próximamente: pendiente del endpoint de la web externa"
                >
                  <ShoppingCart className="size-3.5" aria-hidden />
                  Pasar a Compra
                </Button>
                <Button size="sm" onClick={() => setDetailId(report.id)}>
                  <Wrench className="size-3.5" aria-hidden />
                  Atender
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      <ResolveDialog
        report={detailReport}
        open={detailReport !== null}
        onOpenChange={(open) => {
          if (!open) setDetailId(null)
        }}
        onResolved={() => void load()}
      />
    </div>
  )
}
