import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  CheckSquare,
  Eye,
  Loader2,
  RefreshCw,
  Square,
  Tags,
  Timer,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Card, CardContent } from '@/components/ui/card'
import ExportConfirm from '@/components/externos/export-confirm'
import LabelPicker from '@/components/externos/label-picker'
import ReportDetail from '@/components/externos/report-detail'
import {
  fetchSettings,
  fetchUnresolved,
  fmtDateTime,
  hoursOld,
  type ReportSettings,
  type ScrapedReport,
} from '@/lib/m9'

function ReportCard({
  report,
  selected,
  onToggle,
  onLabels,
  onDetail,
}: {
  report: ScrapedReport
  selected: boolean
  onToggle: (checked: boolean) => void
  onLabels: () => void
  onDetail: () => void
}) {
  const age = hoursOld(report.source_created_at)
  const links = report.scraped_report_labels ?? []
  const eligible = links.some((l) => l.report_labels?.damage_eligible)

  return (
    <Card className={selected ? 'border-primary/60 ring-1 ring-primary/40' : ''}>
      <CardContent className="gap-3 p-4">
        <div className="flex items-start gap-3">
          <Checkbox
            checked={selected}
            onCheckedChange={(v) => onToggle(v === true)}
            aria-label="Seleccionar reporte"
            className="mt-1"
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">
                {report.room_number ? `Habitación ${report.room_number}` : 'Sin habitación'}
              </span>
              {report.urgent && (
                <Badge variant="destructive" className="text-[10px]">
                  Urgente
                </Badge>
              )}
              <Badge variant={age >= 24 ? 'outline' : 'secondary'} className="gap-1 text-[10px]">
                <Timer className="size-3" aria-hidden />
                {age} h
              </Badge>
              {!eligible && links.length > 0 && (
                <Badge variant="secondary" className="text-[10px]">
                  no es daño
                </Badge>
              )}
            </div>
            <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">
              {report.description || 'Sin descripción'}
            </p>
            <p className="mt-1 text-xs text-muted-foreground/80">
              {report.created_by ?? '—'} · {fmtDateTime(report.source_created_at)}
            </p>
            <div className="mt-2 flex flex-wrap gap-1">
              {links.length === 0 ? (
                <span className="text-xs text-amber-700 dark:text-amber-400">Sin etiquetas</span>
              ) : (
                links.map((link) => (
                  <Badge
                    key={link.label_id}
                    variant={link.source === 'manual' ? 'default' : 'secondary'}
                    className="text-[10px]"
                  >
                    {link.report_labels?.name ?? '?'}
                  </Badge>
                ))
              )}
            </div>
          </div>
          <div className="flex shrink-0 flex-col gap-1.5 sm:flex-row">
            <Button variant="outline" size="sm" onClick={onLabels}>
              <Tags className="size-3.5" aria-hidden />
              Etiquetas
            </Button>
            <Button variant="ghost" size="sm" onClick={onDetail} aria-label="Ver detalle">
              <Eye className="size-3.5" aria-hidden />
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

/**
 * V9.2 — "Reportes no resueltos" (decisión 9.5): resolved=false + sin exportar
 * + antigüedad > min_age_hours. Selección múltiple → M9.3 (export manual).
 */
export default function NoResueltos() {
  const [settings, setSettings] = useState<ReportSettings | null>(null)
  const [reports, setReports] = useState<ScrapedReport[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [pickerId, setPickerId] = useState<string | null>(null)
  const [detailId, setDetailId] = useState<string | null>(null)
  const [exportOpen, setExportOpen] = useState(false)

  const load = useCallback(async () => {
    setError(null)
    try {
      const settingsRows = await fetchSettings()
      const cfg = settingsRows[0] ?? null
      setSettings(cfg)
      const rows = await fetchUnresolved(cfg?.min_age_hours ?? 5)
      setReports(rows)
      setSelected((prev) => {
        // limpiar selección de reportes que ya no califican
        const ids = new Set(rows.map((r) => r.id))
        return new Set([...prev].filter((id) => ids.has(id)))
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error cargando los reportes.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const selectedReports = useMemo(
    () => reports.filter((r) => selected.has(r.id)),
    [reports, selected],
  )
  const pickerReport = reports.find((r) => r.id === pickerId) ?? null
  const detailReport = reports.find((r) => r.id === detailId) ?? null

  function toggle(id: string, checked: boolean) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (checked) next.add(id)
      else next.delete(id)
      return next
    })
  }

  function toggleAll(checked: boolean) {
    setSelected(checked ? new Set(reports.map((r) => r.id)) : new Set())
  }

  function handleExported(ids: string[]) {
    setReports((prev) => prev.filter((r) => !ids.includes(r.id)))
    setSelected((prev) => {
      const next = new Set(prev)
      for (const id of ids) next.delete(id)
      return next
    })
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
          <h1 className="font-heading text-2xl font-bold">Reportes no resueltos</h1>
          <p className="text-sm text-muted-foreground">
            Pendientes en la web con más de {settings?.min_age_hours ?? 5} h de antigüedad y sin
            exportar al CMMS
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void load()}>
            <RefreshCw className="size-4" aria-hidden />
            Actualizar
          </Button>
          <Button size="sm" disabled={selected.size === 0} onClick={() => setExportOpen(true)}>
            Exportar seleccionados ({selected.size})
          </Button>
        </div>
      </header>

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <AlertTriangle className="size-4 shrink-0" aria-hidden />
          {error}
        </div>
      )}

      {reports.length > 0 && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Button variant="ghost" size="sm" onClick={() => toggleAll(selected.size !== reports.length)}>
            {selected.size === reports.length ? (
              <CheckSquare className="size-4" aria-hidden />
            ) : (
              <Square className="size-4" aria-hidden />
            )}
            {selected.size === reports.length ? 'Deseleccionar todo' : 'Seleccionar todo'}
          </Button>
          <span>
            {selected.size} de {reports.length} seleccionados
          </span>
        </div>
      )}

      {reports.length === 0 && !error && (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            No hay reportes pendientes con esa antigüedad. 🎉
          </CardContent>
        </Card>
      )}

      <div className="space-y-3">
        {reports.map((report) => (
          <ReportCard
            key={report.id}
            report={report}
            selected={selected.has(report.id)}
            onToggle={(checked) => toggle(report.id, checked)}
            onLabels={() => setPickerId(report.id)}
            onDetail={() => setDetailId(report.id)}
          />
        ))}
      </div>

      <LabelPicker
        report={pickerReport}
        open={pickerReport !== null}
        onOpenChange={(open) => {
          if (!open) setPickerId(null)
        }}
        onChanged={() => void load()}
      />
      <ReportDetail
        report={detailReport}
        open={detailReport !== null}
        onOpenChange={(open) => {
          if (!open) setDetailId(null)
        }}
      />
      <ExportConfirm
        reports={selectedReports}
        minAgeHours={settings?.min_age_hours ?? 5}
        open={exportOpen}
        onOpenChange={setExportOpen}
        onExported={handleExported}
      />
    </div>
  )
}
