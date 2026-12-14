import { useCallback, useEffect, useRef, useState } from 'react'
import { ImagePlus, Loader2, UserPlus } from 'lucide-react'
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { toast } from 'sonner'
import { isAdmin, useAuth } from '@/lib/auth-store'
import { compressImage, fileSizeError } from '@/lib/upload-utils'
import {
  assignReport,
  fetchAssignableUsers,
  fmtDateTime,
  resolveReport,
  type AssignableUser,
  type ScrapedReport,
} from '@/lib/m9'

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

function reportTitle(description: string): string {
  const clean = (description ?? '').trim().replace(/\s+/g, ' ')
  if (!clean) return 'Reporte sin descripción'
  return clean.length > 60 ? `${clean.slice(0, 60)}…` : clean
}

/** Asignación vigente según el payload crudo de la web (F9.10 — 9.30). */
function readAssigned(
  raw: Record<string, unknown> | null | undefined,
): { username: string; at: string | null } | null {
  const list = Array.isArray(raw?.assignedTo) ? raw.assignedTo : []
  const names = list.filter((v): v is string => typeof v === 'string' && v.length > 0)
  if (names.length === 0) return null
  return {
    username: names.join(', '),
    at: typeof raw?.assignedAt === 'string' ? raw.assignedAt : null,
  }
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

  // --- Asignación (F9.10 — decisión 9.30) ---
  const roles = useAuth((s) => s.roles)
  const canAssign = isAdmin(roles) || roles.includes('mantenimiento')
  const [users, setUsers] = useState<AssignableUser[]>([])
  const [usersLoading, setUsersLoading] = useState(false)
  const [usersError, setUsersError] = useState<string | null>(null)
  const [selectedUser, setSelectedUser] = useState('')
  const [assigning, setAssigning] = useState(false)
  const [assigned, setAssigned] = useState<
    { id: string; username: string; at: string | null } | null
  >(null)
  const initedIdRef = useRef<string | null>(null)
  const usersSeqRef = useRef(0)

  const loadUsers = useCallback(async () => {
    const seq = ++usersSeqRef.current
    setUsersLoading(true)
    setUsersError(null)
    try {
      const list = await fetchAssignableUsers()
      if (seq !== usersSeqRef.current) return
      setUsers(list)
    } catch (err) {
      if (seq !== usersSeqRef.current) return
      setUsersError(err instanceof Error ? err.message : 'No se pudo cargar la lista de usuarios.')
    } finally {
      if (seq === usersSeqRef.current) setUsersLoading(false)
    }
  }, [])

  // Al abrir con un reporte: indicador desde raw + (si el rol asigna) lista
  // Una sola vez por reporte — el polling de V9.7 reemplaza el objeto cada
  // 60 s y no debe pisar la selección del usuario (mismo id → no re-inicia).
  useEffect(() => {
    if (!open || !report || initedIdRef.current === report.id) return
    initedIdRef.current = report.id
    // Re-apertura del mismo reporte: conserva lo ya asignado (raw puede ir
    // hasta 60 s atrasado tras el sync); con otro reporte toma raw.
    const fromRaw = readAssigned(report.raw)
    setAssigned((prev) =>
      prev && prev.id === report.id
        ? prev
        : fromRaw
          ? { id: report.id, ...fromRaw }
          : null,
    )
    setSelectedUser('')
    setUsersError(null)
    if (!canAssign) {
      setUsers([])
      setUsersLoading(false)
      return
    }
    // Solo si la lista quedó vacía (error o primera carga) — reintenta
    if (users.length === 0) void loadUsers()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, report, canAssign, loadUsers])

  // Refresco del indicador cuando el sync trae assignedTo nuevo
  useEffect(() => {
    if (!report) return
    const next = readAssigned(report.raw)
    if (!next) return
    setAssigned((prev) => {
      const value = { id: report.id, ...next }
      return prev &&
        prev.id === value.id &&
        prev.username === value.username &&
        prev.at === value.at
        ? prev
        : value
    })
  }, [report])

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
      // re-al abrir: relee raw.assignedTo y recarga la lista (9.30)
      initedIdRef.current = null
      setSelectedUser('')
      setAssigning(false)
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

  async function submitAssign() {
    if (!report || !selectedUser || assigning) return
    const displayName = users.find((u) => u.username === selectedUser)?.displayName ?? selectedUser
    setAssigning(true)
    try {
      const result = await assignReport({ reportId: report.id, username: selectedUser })
      if (!result.ok) {
        toast.error(result.message ?? 'No se pudo asignar el reporte.')
        return
      }
      const payload = readAssigned(result.report)
      setAssigned(
        payload
          ? { id: report.id, ...payload }
          : { id: report.id, username: displayName, at: new Date().toISOString() },
      )
      toast.success(`Reporte asignado a ${displayName}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo asignar el reporte.')
    } finally {
      setAssigning(false)
    }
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
        toast.success('Reporte resuelto', {
          description: 'Se reintentará el cierre en la web.',
        })
      } else {
        toast.success('Reporte resuelto')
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

  const links = report.scraped_report_labels ?? []
  // solo el indicador del reporte en pantalla (el estado puede traer el anterior)
  const shownAssigned = assigned && assigned.id === report.id ? assigned : null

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

            {/* Asignación (F9.10 — decisión 9.30) */}
            {canAssign && (
              <div className="space-y-2 rounded-md border border-border bg-muted/40 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label
                    htmlFor="assign-user"
                    className="text-xs font-medium tracking-wide text-muted-foreground uppercase"
                  >
                    <UserPlus className="mr-1 inline size-3.5" aria-hidden />
                    Asignar a
                  </Label>
                  {shownAssigned && (
                    <span className="text-xs text-muted-foreground">
                      Asignado a{' '}
                      <span className="font-medium text-foreground">{shownAssigned.username}</span>
                      {shownAssigned.at ? ` · ${fmtDateTime(shownAssigned.at)}` : ''}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Select
                    value={selectedUser || undefined}
                    onValueChange={setSelectedUser}
                    disabled={usersLoading || usersError !== null}
                  >
                    <SelectTrigger
                      id="assign-user"
                      className="h-9 min-w-56 flex-1"
                      aria-label="Usuario de Mantenimiento a asignar"
                    >
                      <SelectValue
                        placeholder={
                          usersLoading
                            ? 'Cargando usuarios…'
                            : usersError
                              ? 'Lista no disponible'
                              : 'Selecciona un usuario'
                        }
                      />
                    </SelectTrigger>
                    <SelectContent>
                      {users.map((user) => (
                        <SelectItem key={user.username} value={user.username}>
                          {user.displayName}
                          {user.cargo ? ` — ${user.cargo}` : ''}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    size="sm"
                    onClick={() => void submitAssign()}
                    disabled={!selectedUser || assigning || usersLoading}
                  >
                    {assigning && <Loader2 className="size-4 animate-spin" aria-hidden />}
                    Asignar
                  </Button>
                </div>
                {usersError && <p className="text-xs text-destructive">{usersError}</p>}
              </div>
            )}
            {!canAssign && shownAssigned && (
              <p className="text-xs text-muted-foreground">
                Asignado a{' '}
                <span className="font-medium text-foreground">{shownAssigned.username}</span>
                {shownAssigned.at ? ` · ${fmtDateTime(shownAssigned.at)}` : ''}
              </p>
            )}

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
