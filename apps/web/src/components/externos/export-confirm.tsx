import { useState } from 'react'
import { Loader2, TriangleAlert } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { toast } from 'sonner'
import { exportReports, hoursOld, rejectReason, type ScrapedReport } from '@/lib/m9'

type Props = {
  reports: ScrapedReport[]
  minAgeHours: number
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Exportados con éxito → el padre quita las tarjetas de la lista. */
  onExported: (ids: string[]) => void
}

/**
 * M9.3 — Confirmación del export manual (F9.3). El servidor re-valida todo
 * (edad, resolved, dedup external_ref, ≥1 etiqueta elegible): aquí solo
 * mostramos lo que espera el usuario y los rechazos que devuelva.
 */
export default function ExportConfirm({ reports, minAgeHours, open, onOpenChange, onExported }: Props) {
  const [busy, setBusy] = useState(false)

  async function handleExport() {
    if (busy) return
    setBusy(true)
    try {
      const result = await exportReports(reports.map((r) => r.id))
      if (!result.ok) {
        toast.error(result.message ?? 'Falló el export.')
        return
      }
      const created = result.created ?? []
      const rejected = result.rejected ?? []
      if (created.length > 0) {
        toast.success(
          `${created.length} reporte${created.length === 1 ? '' : 's'} exportado${created.length === 1 ? '' : 's'} a Daños.`,
        )
        onExported(created.map((c) => c.id))
      }
      if (rejected.length > 0) {
        const byReason = new Map<string, number>()
        for (const r of rejected) byReason.set(r.reason, (byReason.get(r.reason) ?? 0) + 1)
        toast.warning(
          `${rejected.length} rechazado${rejected.length === 1 ? '' : 's'}: ` +
            [...byReason.entries()].map(([reason, n]) => `${n} ${rejectReason(reason)}`).join(', '),
        )
      }
      if (created.length > 0) onOpenChange(false)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Exportar a Reportes de Daño</DialogTitle>
          <DialogDescription>
            Se crearán {reports.length} reporte{reports.length === 1 ? '' : 's'} en el módulo de
            Daños con estado <Badge variant="outline">Pendiente de revisión</Badge>, origen
            Externo y el usuario de sistema como quien reporta. El export no se puede deshacer
            desde aquí.
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-start gap-2 rounded-md border border-amber-300/50 bg-amber-50 px-3 py-2 text-[13px] text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          El servidor valida de nuevo cada reporte: edad mínima de {minAgeHours} h, no resuelto,
          sin exportar previamente y con al menos una etiqueta de daño. Los que no pasen se
            omiten.
        </div>

        <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
          {reports.map((r) => (
            <div key={r.id} className="rounded-md border border-border px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium">
                  {r.room_number ? `Habitación ${r.room_number}` : 'Sin habitación'}
                </span>
                <span className="text-xs text-muted-foreground">
                  {hoursOld(r.source_created_at)} h de antigüedad
                </span>
              </div>
              <p className="mt-0.5 line-clamp-2 text-[13px] text-muted-foreground">
                {r.description}
              </p>
            </div>
          ))}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancelar
          </Button>
          <Button onClick={() => void handleExport()} disabled={busy}>
            {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Exportar {reports.length}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
