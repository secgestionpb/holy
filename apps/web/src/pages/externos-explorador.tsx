import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { AlertTriangle, ChevronLeft, ChevronRight, Eye, Loader2, Search } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import ReportDetail from '@/components/externos/report-detail'
import {
  fetchExplorer,
  fetchLabels,
  fmtDateTime,
  hoursOld,
  type ExplorerFilters,
  type ReportLabel,
  type ScrapedReport,
} from '@/lib/m9'

const PAGE_SIZE = 25

/**
 * V9.4 — Explorador (F9.7): filtros combinables + paginación por Range.
 * Lee query params para el drill-down desde V9.3 (?label= ?room= ?from= ?to= ?status=).
 */
export default function Explorador() {
  const [searchParams] = useSearchParams()

  const [labels, setLabels] = useState<ReportLabel[]>([])
  const [rows, setRows] = useState<ScrapedReport[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [detailId, setDetailId] = useState<string | null>(null)

  const initialFilters: ExplorerFilters = useMemo(
    () => ({
      description: searchParams.get('q') ?? undefined,
      room: searchParams.get('room') ?? undefined,
      status: (searchParams.get('status') as ExplorerFilters['status']) ?? undefined,
      labelId: searchParams.get('label') ?? undefined,
      from: searchParams.get('from') ?? undefined,
      to: searchParams.get('to') ? `${searchParams.get('to')}T23:59:59` : undefined,
    }),
    [searchParams],
  )

  const [draft, setDraft] = useState<ExplorerFilters>(initialFilters)
  const [applied, setApplied] = useState<ExplorerFilters>(initialFilters)

  // El drill-down (query params) debe re-aplicarse al navegar desde V9.3
  useEffect(() => {
    setDraft(initialFilters)
    setApplied(initialFilters)
    setPage(0)
  }, [initialFilters])

  useEffect(() => {
    void fetchLabels()
      .then(setLabels)
      .catch(() => setError('No se pudo cargar el catálogo de etiquetas.'))
  }, [])

  const load = useCallback(async () => {
    setError(null)
    setLoading(true)
    try {
      const result = await fetchExplorer(applied, page, PAGE_SIZE)
      setRows(result.rows)
      setTotal(result.total)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error cargando los reportes.')
      setRows([])
      setTotal(0)
    } finally {
      setLoading(false)
    }
  }, [applied, page])

  useEffect(() => {
    void load()
  }, [load])

  function applyFilters() {
    setApplied(draft)
    setPage(0)
  }

  function resetFilters() {
    const empty: ExplorerFilters = {}
    setDraft(empty)
    setApplied(empty)
    setPage(0)
  }

  const detailReport = rows.find((r) => r.id === detailId) ?? null
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const labelName = applied.labelId
    ? labels.find((l) => l.id === applied.labelId)?.name
    : undefined

  return (
    <div className="space-y-5">
      <header>
        <h1 className="font-heading text-2xl font-bold">Explorador de reportes</h1>
        <p className="text-sm text-muted-foreground">
          Combina filtros para encontrar cualquier reporte sincronizado ({total} resultado
          {total === 1 ? '' : 's'})
        </p>
      </header>

      <Card>
        <CardContent className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5">
            <Label htmlFor="f-description">Descripción</Label>
            <Input
              id="f-description"
              placeholder="texto libre…"
              value={draft.description ?? ''}
              onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value || undefined }))}
              onKeyDown={(e) => e.key === 'Enter' && applyFilters()}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="f-room">Habitación</Label>
            <Input
              id="f-room"
              placeholder="p. ej. 101"
              value={draft.room ?? ''}
              onChange={(e) => setDraft((d) => ({ ...d, room: e.target.value || undefined }))}
              onKeyDown={(e) => e.key === 'Enter' && applyFilters()}
            />
          </div>
          <div className="space-y-1.5">
            <Label>Estado</Label>
            <Select
              value={draft.status ?? 'all'}
              onValueChange={(v) =>
                setDraft((d) => ({
                  ...d,
                  status: v === 'all' ? undefined : (v as ExplorerFilters['status']),
                }))
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                <SelectItem value="open">Pendientes</SelectItem>
                <SelectItem value="resolved">Resueltos</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Etiqueta</Label>
            <Select
              value={draft.labelId ?? 'all'}
              onValueChange={(v) =>
                setDraft((d) => ({ ...d, labelId: v === 'all' ? undefined : v }))
              }
            >
              <SelectTrigger>
                <SelectValue placeholder="Todas" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todas</SelectItem>
                {labels.map((l) => (
                  <SelectItem key={l.id} value={l.id}>
                    {l.name}
                    {!l.damage_eligible ? ' (no daño)' : ''}
                    {!l.is_active ? ' (inactiva)' : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="f-from">Desde</Label>
            <Input
              id="f-from"
              type="date"
              value={draft.from ?? ''}
              onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value || undefined }))}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="f-to">Hasta</Label>
            <Input
              id="f-to"
              type="date"
              value={(draft.to ?? '').slice(0, 10)}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  to: e.target.value ? `${e.target.value}T23:59:59` : undefined,
                }))
              }
            />
          </div>
          <div className="space-y-1.5">
            <Label>Exportado</Label>
            <Select
              value={draft.exported === undefined ? 'any' : draft.exported ? 'yes' : 'no'}
              onValueChange={(v) =>
                setDraft((d) => ({
                  ...d,
                  exported: v === 'any' ? undefined : v === 'yes',
                }))
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="any">Indistinto</SelectItem>
                <SelectItem value="no">Sin exportar</SelectItem>
                <SelectItem value="yes">Exportados</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-end gap-2">
            <Button className="flex-1" onClick={applyFilters}>
              <Search className="size-4" aria-hidden />
              Buscar
            </Button>
            <Button variant="ghost" onClick={resetFilters}>
              Limpiar
            </Button>
          </div>
        </CardContent>
      </Card>

      {(labelName || applied.room || applied.from) && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          Filtros activos:
          {labelName && <Badge variant="secondary">etiqueta: {labelName}</Badge>}
          {applied.room && <Badge variant="secondary">habitación: {applied.room}</Badge>}
          {applied.status && (
            <Badge variant="secondary">
              estado: {applied.status === 'open' ? 'pendientes' : 'resueltos'}
            </Badge>
          )}
          {applied.from && <Badge variant="secondary">desde: {applied.from.slice(0, 10)}</Badge>}
          {applied.to && <Badge variant="secondary">hasta: {applied.to.slice(0, 10)}</Badge>}
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <AlertTriangle className="size-4 shrink-0" aria-hidden />
          {error}
        </div>
      )}

      <Card>
        <CardContent className="p-0">
          {loading ? (
            <div className="flex items-center justify-center py-16">
              <Loader2 className="size-6 animate-spin text-primary" aria-label="Cargando" />
            </div>
          ) : rows.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              Ningún reporte coincide con los filtros.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Fecha</TableHead>
                    <TableHead>Habitación</TableHead>
                    <TableHead className="max-w-72">Descripción</TableHead>
                    <TableHead>Etiquetas</TableHead>
                    <TableHead>Estado</TableHead>
                    <TableHead>Export</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="whitespace-nowrap text-[13px]">
                        {fmtDateTime(r.source_created_at)}
                        <span className="ml-1 text-muted-foreground">({hoursOld(r.source_created_at)} h)</span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-[13px]">
                        {r.room_number ?? '—'}
                        {r.urgent && (
                          <Badge variant="destructive" className="ml-1.5 text-[10px]">
                            U
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="max-w-72 truncate text-[13px]" title={r.description}>
                        {r.description || '—'}
                      </TableCell>
                      <TableCell>
                        <div className="flex max-w-56 flex-wrap gap-1">
                          {(r.scraped_report_labels ?? []).slice(0, 3).map((link) => (
                            <Badge key={link.label_id} variant="secondary" className="text-[10px]">
                              {link.report_labels?.name ?? '?'}
                            </Badge>
                          ))}
                          {(r.scraped_report_labels ?? []).length > 3 && (
                            <Badge variant="outline" className="text-[10px]">
                              +{(r.scraped_report_labels ?? []).length - 3}
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        {r.resolved ? (
                          <Badge variant="secondary">Resuelto</Badge>
                        ) : (
                          <Badge variant="outline">Pendiente</Badge>
                        )}
                      </TableCell>
                      <TableCell>
                        {r.damage_exported_at ? (
                          <Badge variant="default">Exportado</Badge>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label="Ver detalle"
                          onClick={() => setDetailId(r.id)}
                        >
                          <Eye className="size-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {pageCount > 1 && (
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm text-muted-foreground">
            Página {page + 1} de {pageCount}
          </span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={page === 0 || loading}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
            >
              <ChevronLeft className="size-4" aria-hidden />
              Anterior
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={page + 1 >= pageCount || loading}
              onClick={() => setPage((p) => p + 1)}
            >
              Siguiente
              <ChevronRight className="size-4" aria-hidden />
            </Button>
          </div>
        </div>
      )}

      <ReportDetail
        report={detailReport}
        open={detailReport !== null}
        onOpenChange={(open) => {
          if (!open) setDetailId(null)
        }}
      />
    </div>
  )
}
