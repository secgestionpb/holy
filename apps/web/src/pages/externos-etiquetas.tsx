import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Loader2, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react'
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
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { toast } from 'sonner'
import {
  deleteLabel,
  fetchLabelCounts,
  fetchLabels,
  saveLabel,
  type ReportLabel,
} from '@/lib/m9'

type DraftLabel = {
  name: string
  description: string
  damage_eligible: boolean
  is_active: boolean
  sort_order: number
}

const EMPTY_DRAFT: DraftLabel = {
  name: '',
  description: '',
  damage_eligible: true,
  is_active: true,
  sort_order: 0,
}

/**
 * V9.5 + M9.2 — Catálogo de etiquetas (F9.4): CRUD con conteo de reportes.
 * Cambios de is_active/damage_eligible afectan al LLM y al filtro de export;
 * borrar una etiqueta dispara la recuela de reportes sin etiquetas (9.13).
 */
export default function Etiquetas() {
  const [labels, setLabels] = useState<ReportLabel[]>([])
  const [counts, setCounts] = useState<Map<string, number>>(new Map())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [dialogOpen, setDialogOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState<DraftLabel>(EMPTY_DRAFT)
  const [saving, setSaving] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setError(null)
    try {
      const [labelRows, countRows] = await Promise.all([fetchLabels(), fetchLabelCounts()])
      setLabels(labelRows)
      const map = new Map<string, number>()
      for (const row of countRows) map.set(row.label_id, (map.get(row.label_id) ?? 0) + 1)
      setCounts(map)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error cargando el catálogo.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  function openCreate() {
    setEditingId(null)
    setDraft({ ...EMPTY_DRAFT, sort_order: labels.length + 1 })
    setDialogOpen(true)
  }

  function openEdit(label: ReportLabel) {
    setEditingId(label.id)
    setDraft({
      name: label.name,
      description: label.description ?? '',
      damage_eligible: label.damage_eligible,
      is_active: label.is_active,
      sort_order: label.sort_order,
    })
    setDialogOpen(true)
  }

  async function handleSave() {
    if (saving) return
    const name = draft.name.trim()
    if (!name) {
      toast.error('Escribe un nombre para la etiqueta.')
      return
    }
    const duplicate = labels.some(
      (l) => l.id !== editingId && l.name.trim().toLowerCase() === name.toLowerCase(),
    )
    if (duplicate) {
      toast.error('Ya existe una etiqueta con ese nombre.')
      return
    }
    setSaving(true)
    try {
      const result = await saveLabel(
        { ...draft, name, description: draft.description.trim() || null },
        editingId ?? undefined,
      )
      if (!result.ok) {
        toast.error(result.message ?? 'No se pudo guardar.')
        return
      }
      toast.success(editingId ? 'Etiqueta actualizada.' : 'Etiqueta creada.')
      setDialogOpen(false)
      await load()
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(label: ReportLabel) {
    if (deletingId) return
    const used = counts.get(label.id) ?? 0
    const message =
      used > 0
        ? `La etiqueta "${label.name}" está en ${used} reporte${used === 1 ? '' : 's'}. ` +
          'Se quitarán esas asignaciones y los reportes que queden sin etiquetas volverán a la cola del LLM. ¿Continuar?'
        : `¿Eliminar la etiqueta "${label.name}"?`
    if (!window.confirm(message)) return
    setDeletingId(label.id)
    try {
      const result = await deleteLabel(label.id)
      if (!result.ok) {
        toast.error(result.message ?? 'No se pudo eliminar.')
        return
      }
      toast.success('Etiqueta eliminada.')
      await load()
    } finally {
      setDeletingId(null)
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
          <h1 className="font-heading text-2xl font-bold">Etiquetas</h1>
          <p className="text-sm text-muted-foreground">
            Catálogo que usa la IA para clasificar · las de <em>daño</em> habilitan el export a
            Reportes de Daño
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => void load()}>
            <RefreshCw className="size-4" aria-hidden />
            Actualizar
          </Button>
          <Button size="sm" onClick={openCreate}>
            <Plus className="size-4" aria-hidden />
            Nueva etiqueta
          </Button>
        </div>
      </header>

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <AlertTriangle className="size-4 shrink-0" aria-hidden />
          {error}
        </div>
      )}

      <div className="rounded-lg border border-border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-12">#</TableHead>
              <TableHead>Nombre</TableHead>
              <TableHead>Pista para la IA</TableHead>
              <TableHead>Reportes</TableHead>
              <TableHead>Daño</TableHead>
              <TableHead>Activa</TableHead>
              <TableHead className="w-24 text-right">Acciones</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {labels.map((label) => (
              <TableRow key={label.id} className={!label.is_active ? 'opacity-60' : undefined}>
                <TableCell className="text-muted-foreground">{label.sort_order}</TableCell>
                <TableCell className="font-medium">{label.name}</TableCell>
                <TableCell className="max-w-64 truncate text-[13px] text-muted-foreground">
                  {label.description ?? '—'}
                </TableCell>
                <TableCell>
                  <Badge variant="outline" className="tabular-nums">
                    {counts.get(label.id) ?? 0}
                  </Badge>
                </TableCell>
                <TableCell>
                  {label.damage_eligible ? (
                    <Badge variant="default">Sí</Badge>
                  ) : (
                    <Badge variant="secondary">No</Badge>
                  )}
                </TableCell>
                <TableCell>
                  {label.is_active ? (
                    <Badge variant="secondary">Activa</Badge>
                  ) : (
                    <Badge variant="outline">Inactiva</Badge>
                  )}
                </TableCell>
                <TableCell className="text-right">
                  <div className="flex justify-end gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Editar ${label.name}`}
                      onClick={() => openEdit(label)}
                    >
                      <Pencil className="size-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Eliminar ${label.name}`}
                      disabled={deletingId === label.id}
                      onClick={() => void handleDelete(label)}
                    >
                      {deletingId === label.id ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <Trash2 className="size-4" />
                      )}
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
            {labels.length === 0 && (
              <TableRow>
                <TableCell colSpan={7} className="py-8 text-center text-sm text-muted-foreground">
                  No hay etiquetas. Crea la primera para que la IA pueda clasificar.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingId ? 'Editar etiqueta' : 'Nueva etiqueta'}</DialogTitle>
            <DialogDescription>
              El nombre debe coincidir exactamente con el que usa la IA. Los cambios se aplican en
              la próxima clasificación.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="label-name">Nombre *</Label>
              <Input
                id="label-name"
                placeholder="p. ej. Fugas de Agua"
                value={draft.name}
                onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="label-description">Pista para la IA (few-shot)</Label>
              <Textarea
                id="label-description"
                placeholder="agua goteando, humedad, manchas, grifos, drenaje…"
                rows={2}
                value={draft.description}
                onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
              />
              <p className="text-xs text-muted-foreground">
                Ayuda al modelo a decidir; se muestra como descripción en el picker.
              </p>
            </div>
            <div className="flex items-center justify-between rounded-md border border-border px-3 py-2.5">
              <div>
                <Label htmlFor="label-eligible">Habilita export a Daños</Label>
                <p className="text-xs text-muted-foreground">
                  Solo los reportes con esta etiqueta (o varias) pasan la validación de export.
                </p>
              </div>
              <Switch
                id="label-eligible"
                checked={draft.damage_eligible}
                onCheckedChange={(v) => setDraft((d) => ({ ...d, damage_eligible: v }))}
              />
            </div>
            <div className="flex items-center justify-between rounded-md border border-border px-3 py-2.5">
              <div>
                <Label htmlFor="label-active">Activa para la IA</Label>
                <p className="text-xs text-muted-foreground">
                  Inactiva = el modelo deja de asignarla; las asignaciones viejas se conservan.
                </p>
              </div>
              <Switch
                id="label-active"
                checked={draft.is_active}
                onCheckedChange={(v) => setDraft((d) => ({ ...d, is_active: v }))}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="label-order">Orden</Label>
              <Input
                id="label-order"
                type="number"
                min={0}
                className="w-24"
                value={draft.sort_order}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, sort_order: Number(e.target.value) || 0 }))
                }
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)} disabled={saving}>
              Cancelar
            </Button>
            <Button onClick={() => void handleSave()} disabled={saving}>
              {saving && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Guardar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
