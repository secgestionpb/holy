import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { toast } from 'sonner'
import { useAuth } from '@/lib/auth-store'
import {
  assignLabel,
  fetchLabels,
  removeLabel,
  type ReportLabel,
  type ScrapedReport,
} from '@/lib/m9'

type Props = {
  report: ScrapedReport | null
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Recarga la tarjeta tras cambiar etiquetas (chips + recuela al LLM). */
  onChanged: () => void
}

/**
 * M9.1 — Picker de etiquetas de un reporte (F9.6). Poner/quitamos con
 * source='manual'; al quitar la última, fn_requeue_unlabeled_reports
 * devuelve el reporte a la cola del LLM (decisión 9.13).
 */
export default function LabelPicker({ report, open, onOpenChange, onChanged }: Props) {
  const [labels, setLabels] = useState<ReportLabel[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(false)
  // Escritura de F9.6 = CRUD de Administrador (RLS report_labels /
  // scraped_report_labels); Mantenimiento y Técnico solo leen (V9.2/V9.7).
  const canEdit = useAuth((s) => s.roles).includes('administrador')

  useEffect(() => {
    if (!open || !report) return
    setLoading(true)
    setSelected(new Set((report.scraped_report_labels ?? []).map((l) => l.label_id)))
    void fetchLabels()
      .then(setLabels)
      .catch((err) => toast.error(err instanceof Error ? err.message : 'Error cargando etiquetas'))
      .finally(() => setLoading(false))
  }, [open, report])

  async function toggle(label: ReportLabel, checked: boolean) {
    if (!report || busy) return
    setBusy(true)
    try {
      const result = checked
        ? await assignLabel(report.id, label.id)
        : await removeLabel(report.id, label.id)
      if (!result.ok) {
        toast.error(result.message ?? 'No se pudo actualizar la etiqueta.')
        return
      }
      setSelected((prev) => {
        const next = new Set(prev)
        if (checked) next.add(label.id)
        else next.delete(label.id)
        return next
      })
      onChanged()
    } finally {
      setBusy(false)
    }
  }

  if (!report) return null

  const activeCount = selected.size

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Etiquetas del reporte</DialogTitle>
          <DialogDescription>
            {report.room_number ? `Habitación ${report.room_number} · ` : ''}
            multi-etiqueta: marca todas las que apliquen. Si quitas la última, el reporte vuelve a
            la cola de clasificación automática.
          </DialogDescription>
        </DialogHeader>

        <p className="rounded-md bg-muted px-3 py-2 text-[13px] text-muted-foreground">
          {report.description.slice(0, 220)}
          {report.description.length > 220 ? '…' : ''}
        </p>

        {loading ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="size-5 animate-spin text-primary" aria-label="Cargando" />
          </div>
        ) : (
          <>
            {!canEdit && (
              <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-[12.5px] text-muted-foreground">
                Vista de solo lectura: solo Administrador puede asignar o quitar etiquetas.
              </p>
            )}
            <div className="max-h-80 space-y-1 overflow-y-auto pr-1">
              {labels.map((label) => {
                const checked = selected.has(label.id)
                return (
                  <label
                    key={label.id}
                    className={`flex items-start gap-3 rounded-md border border-border px-3 py-2.5 ${
                      canEdit ? 'cursor-pointer hover:bg-muted/60' : ''
                    }`}
                  >
                    <Checkbox
                      checked={checked}
                      disabled={busy || !canEdit}
                      onCheckedChange={(v) => void toggle(label, v === true)}
                      className="mt-0.5"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-medium">{label.name}</span>
                        {!label.damage_eligible && (
                          <Badge variant="secondary" className="text-[10px]">
                            no es daño
                          </Badge>
                        )}
                        {!label.is_active && (
                          <Badge variant="outline" className="text-[10px]">
                            inactiva
                          </Badge>
                        )}
                      </span>
                      {label.description && (
                        <span className="mt-0.5 block text-xs text-muted-foreground">
                          {label.description}
                        </span>
                      )}
                    </span>
                  </label>
                )
              })}
            </div>
          </>
        )}

        <DialogFooter className="items-center justify-between sm:justify-between">
          <span className="text-xs text-muted-foreground">
            {activeCount} etiqueta{activeCount === 1 ? '' : 's'} asignada
            {activeCount === 1 ? '' : 's'}
          </span>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Cerrar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
