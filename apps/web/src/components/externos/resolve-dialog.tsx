import { useEffect, useRef, useState } from 'react'
import { ImagePlus, Loader2 } from 'lucide-react'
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
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { toast } from 'sonner'
import { compressImage, fileSizeError } from '@/lib/upload-utils'
import { fmtDateTime, resolveReport, type ScrapedReport } from '@/lib/m9'

type Props = {
  report: ScrapedReport | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onResolved: () => void
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{label}</dt>
      <dd className="mt-0.5 text-sm">{value ?? '—'}</dd>
    </div>
  )
}

/** Mejor esfuerzo: intentos[] del payload crudo (attempts de la web). */
function attemptLabel(attempt: unknown): string {
  if (attempt && typeof attempt === 'object') {
    const o = attempt as Record<string, unknown>
    const who = String(o.assignedTo ?? o.username ?? o.user ?? o.name ?? '').trim()
    const when = o.at ?? o.createdAt ?? o.date
    const parts = [who, when ? fmtDateTime(String(when)) : ''].filter(Boolean)
    if (parts.length > 0) return parts.join(' · ')
    return JSON.stringify(o).slice(0, 60)
  }
  return String(attempt)
}

function reportTitle(description: string): string {
  const clean = (description ?? '').trim().replace(/\s+/g, ' ')
  if (!clean) return 'Reporte sin descripción'
  return clean.length > 60 ? `${clean.slice(0, 60)}…` : clean
}

/**
 * M9.5 + M9.6 (decisión 9.27 — dos pasos): "Atender" solo MUESTRA el
 * resto de la información + imagen con onError; "Resolve" despliega el
 * formulario obligatorio (notas + foto) que se envía a report-resolve.
 * Volver a M9.5 conserva lo ya escrito en el formulario.
 */
export default function ResolveDialog({ report, open, onOpenChange, onResolved }: Props) {
  const [step, setStep] = useState<'detail' | 'form'>('detail')
  const [notes, setNotes] = useState('')
  const [notesError, setNotesError] = useState<string | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [imgFailed, setImgFailed] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Revoke del object URL al cambiar la foto o al desmontar
  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview)
    }
  }, [preview])

  function handleClose(next: boolean) {
    if (!next) {
      setStep('detail')
      setNotes('')
      setNotesError(null)
      setFile(null)
      setFileError(null)
      setPreview(null)
      setImgFailed(false)
      setSubmitting(false)
    }
    onOpenChange(next)
  }

  function onFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const chosen = event.target.files?.[0] ?? null
    setFileError(null)
    if (!chosen) {
      setFile(null)
      setPreview(null)
      return
    }
    if (!chosen.type.startsWith('image/')) {
      setFileError('El archivo debe ser una imagen.')
      event.target.value = ''
      return
    }
    const sizeError = fileSizeError(chosen)
    if (sizeError) {
      setFileError(sizeError)
      event.target.value = ''
      return
    }
    setFile(chosen)
    setPreview(URL.createObjectURL(chosen))
    event.target.value = '' // permite re-seleccionar el mismo archivo
  }

  async function submit() {
    if (!report || submitting) return
    const trimmed = notes.trim()
    let hasError = false
    if (!trimmed) {
      setNotesError('Falta la nota.')
      hasError = true
    } else setNotesError(null)
    if (!file) {
      setFileError('Falta la foto.')
      hasError = true
    }
    if (hasError || !file) return

    setSubmitting(true)
    try {
      // Patrón m2.uploadEvidence: comprimir a ≤500 KB antes de enviar
      const compressed = await compressImage(file)
      const result = await resolveReport({ reportId: report.id, notes: trimmed, file: compressed })
      if (!result.ok) {
        toast.error(result.message ?? 'No se pudo resolver el reporte.')
        return
      }
      if (result.push_status === 'failed') {
        toast.success('Reporte resuelto.', {
          description: 'El cierre en la web externa falló: se reintentará automáticamente.',
        })
      } else {
        toast.success('Reporte resuelto.')
      }
      onResolved()
      handleClose(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo resolver el reporte.')
    } finally {
      setSubmitting(false)
    }
  }

  if (!report) return null

  const raw = report.raw ?? {}
  const attempts = Array.isArray(raw.attempts) ? (raw.attempts as unknown[]) : []
  const links = report.scraped_report_labels ?? []

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        {step === 'detail' ? (
          <>
            <DialogHeader>
              <DialogTitle>
                {report.room_number ? `Habitación ${report.room_number}` : 'Reporte sin habitación'}
                {report.urgent && (
                  <Badge variant="destructive" className="ml-2 align-middle">
                    Urgente
                  </Badge>
                )}
              </DialogTitle>
              <DialogDescription>
                Reportado por {report.created_by ?? 'desconocido'} ·{' '}
                {fmtDateTime(report.source_created_at)}
              </DialogDescription>
            </DialogHeader>

            <p className="whitespace-pre-wrap rounded-md bg-muted px-3 py-2 text-sm">
              {report.description || 'Sin descripción'}
            </p>

            {report.image_url && !imgFailed && (
              <img
                src={report.image_url}
                alt="Foto del reporte"
                onError={() => setImgFailed(true)}
                className="max-h-72 w-full rounded-md border border-border object-contain"
              />
            )}
            {report.image_url && imgFailed && (
              <div className="flex min-h-32 items-center justify-center rounded-md border border-dashed border-border bg-muted text-sm text-muted-foreground">
                imagen no disponible
              </div>
            )}

            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
              <Field label="Reportado el" value={fmtDateTime(report.source_created_at)} />
              <Field label="Habitación" value={report.room_number ?? '—'} />
              <Field label="Urgente" value={report.urgent ? 'Sí' : 'No'} />
              <Field
                label="Intentos"
                value={attempts.length > 0 ? attempts.map(attemptLabel).join(' · ') : '—'}
              />
              {report.resolution_notes && (
                <Field
                  label="Resolución previa (web)"
                  value={`${report.resolution_notes}${report.resolved_by ? ` — ${report.resolved_by}` : ''}`}
                />
              )}
              <div className="sm:col-span-3">
                <dt className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                  Etiquetas
                </dt>
                <dd className="mt-1 flex flex-wrap gap-1.5">
                  {links.length === 0 ? (
                    <span className="text-sm text-muted-foreground">Sin etiquetas</span>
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
                </dd>
              </div>
            </dl>

            <DialogFooter>
              <Button variant="outline" onClick={() => handleClose(false)}>
                Cerrar
              </Button>
              <Button onClick={() => setStep('form')}>Resolve</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Resolver reporte</DialogTitle>
              <DialogDescription>{reportTitle(report.description)}</DialogDescription>
            </DialogHeader>

            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="resolve-notes">Notas de resolución *</Label>
                <Textarea
                  id="resolve-notes"
                  rows={4}
                  maxLength={1000}
                  placeholder="Describe cómo se resolvió…"
                  value={notes}
                  onChange={(e) => {
                    setNotes(e.target.value)
                    if (e.target.value.trim()) setNotesError(null)
                  }}
                />
                {notesError && <p className="text-xs text-destructive">{notesError}</p>}
              </div>

              <div className="space-y-1.5">
                <Label>Evidencia fotográfica *</Label>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={onFileChange}
                />
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <ImagePlus className="size-4" aria-hidden />
                    {file ? 'Cambiar foto' : 'Seleccionar foto'}
                  </Button>
                  {file && (
                    <span className="truncate text-sm text-muted-foreground">
                      {file.name} · {Math.max(1, Math.round(file.size / 1024))} KB
                    </span>
                  )}
                </div>
                {preview && (
                  <img
                    src={preview}
                    alt="Vista previa de la evidencia"
                    className="max-h-40 rounded-md border border-border object-contain"
                  />
                )}
                {fileError && <p className="text-xs text-destructive">{fileError}</p>}
              </div>
            </div>

            <DialogFooter>
              <Button variant="outline" onClick={() => setStep('detail')} disabled={submitting}>
                Volver
              </Button>
              <Button onClick={() => void submit()} disabled={submitting}>
                {submitting && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Resolve
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
