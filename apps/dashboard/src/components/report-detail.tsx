import { Badge } from '@/components/ui/badge'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Separator } from '@/components/ui/separator'
import { fmtDateTime, type ScrapedReport } from '@/lib/m9'

type Props = {
  report: ScrapedReport | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{label}</dt>
      <dd className="mt-0.5 text-sm">{value ?? '—'}</dd>
    </div>
  )
}

/** M9.4 — Detalle completo de un reporte scrapeado (incluye datos crudos). */
export default function ReportDetail({ report, open, onOpenChange }: Props) {
  if (!report) return null
  const raw = JSON.stringify(report as unknown as Record<string, unknown>, null, 2)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {report.room_number ? `Habitación ${report.room_number}` : 'Reporte sin habitación'}
            {report.urgent && (
              <Badge variant="destructive" className="ml-2 align-middle">
                Urgente
              </Badge>
            )}
          </DialogTitle>
          <DialogDescription>Reportado por {report.created_by ?? 'desconocido'}</DialogDescription>
        </DialogHeader>

        <p className="whitespace-pre-wrap rounded-md bg-muted px-3 py-2 text-sm">
          {report.description || 'Sin descripción'}
        </p>

        {report.image_url && (
          <a href={report.image_url} target="_blank" rel="noreferrer" className="block">
            <img
              src={report.image_url}
              alt="Foto del reporte"
              className="max-h-72 w-full rounded-md border border-border object-contain"
            />
          </a>
        )}

        <Separator />

        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
          <Field label="Reportado el" value={fmtDateTime(report.source_created_at)} />
          <Field
            label="Estado en la web"
            value={
              report.resolved ? (
                <Badge variant="secondary">Resuelto</Badge>
              ) : (
                <Badge variant="outline">Pendiente</Badge>
              )
            }
          />
          <Field label="Resuelto el" value={fmtDateTime(report.resolved_at)} />
          <Field label="Resuelto por" value={report.resolved_by ?? '—'} />
          <Field label="Notas de resolución" value={report.resolution_notes ?? '—'} />
          <Field label="Etiquetado por IA" value={fmtDateTime(report.llm_classified_at)} />
          <Field label="Exportado" value={fmtDateTime(report.damage_exported_at)} />
          <Field label="Primera vez visto" value={fmtDateTime(report.first_seen_at)} />
          <Field label="Última sincronización" value={fmtDateTime(report.last_synced_at)} />
        </dl>

        <Separator />

        <div>
          <p className="mb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Etiquetas
          </p>
          <div className="flex flex-wrap gap-1.5">
            {(report.scraped_report_labels ?? []).length === 0 ? (
              <span className="text-sm text-muted-foreground">Sin etiquetas</span>
            ) : (
              (report.scraped_report_labels ?? []).map((link) => (
                <Badge key={link.label_id} variant={link.source === 'manual' ? 'default' : 'secondary'}>
                  {link.report_labels?.name ?? '?'}
                  {link.source === 'manual' && ' · manual'}
                </Badge>
              ))
            )}
          </div>
        </div>

        <details className="rounded-md border border-border">
          <summary className="cursor-pointer px-3 py-2 text-xs font-medium text-muted-foreground">
            Payload crudo de la web
          </summary>
          <pre className="max-h-56 overflow-auto border-t border-border bg-muted/50 px-3 py-2 text-[11px]">
            {raw}
          </pre>
        </details>
      </DialogContent>
    </Dialog>
  )
}
