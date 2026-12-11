import { useState, useEffect } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { getPlans, getPlanPendingWorkOrders, type MaintenancePlan } from '@/lib/m3'
import { PRIORITY_LABELS, STATUS_BADGE_CLASS, STATUS_LABELS, type WoRow } from '@/lib/m2'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { toast } from 'sonner'
import { ClipboardList, Loader2 } from 'lucide-react'
import { useAuth } from '@/lib/auth-store'

const FREQUENCY_LABELS: Record<MaintenancePlan['frequency_type'], string> = {
  time: 'Tiempo',
  usage: 'Uso',
}

export default function Planes() {
  const canEdit = useAuth((s) => s.roles).includes('mantenimiento')
  const navigate = useNavigate()
  const [plans, setPlans] = useState<MaintenancePlan[]>([])
  const [loading, setLoading] = useState(true)

  // V3.2 → "Inspeccionar": OTs pendientes del plan elegido (M3.4)
  const [inspectPlan, setInspectPlan] = useState<MaintenancePlan | null>(null)
  const [inspectRows, setInspectRows] = useState<WoRow[]>([])
  const [inspectLoading, setInspectLoading] = useState(false)

  useEffect(() => {
    getPlans()
      .then(setPlans)
      .catch((err: unknown) => toast.error(err instanceof Error ? err.message : 'No se pudieron cargar los planes.'))
      .finally(() => setLoading(false))
  }, [])

  async function inspect(plan: MaintenancePlan) {
    setInspectPlan(plan)
    setInspectRows([])
    setInspectLoading(true)
    try {
      setInspectRows(await getPlanPendingWorkOrders(plan.id))
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'No se pudieron cargar las OTs del plan.')
      setInspectPlan(null)
    } finally {
      setInspectLoading(false)
    }
  }

  function openWo(woId: string) {
    setInspectPlan(null)
    navigate(`/app/ordenes/${woId}`)
  }

  return (
    <div className='p-6 space-y-6'>
      <div className='flex items-center justify-between'>
        <div>
          <h1 className='text-2xl font-bold'>Planes de Mantenimiento</h1>
          <p className='text-sm text-muted-foreground'>
            {canEdit ? 'Crea y edita planes; el job diario (02:00) genera las OTs.' : 'Solo lectura para tu rol.'}
          </p>
        </div>
        {canEdit && (
          <Button asChild>
            <Link to='/app/preventivo/planes/nuevo'>Nuevo Plan</Link>
          </Button>
        )}
      </div>
      {loading ? (
        <div className='flex items-center gap-2 text-muted-foreground'>
          <Loader2 className='h-4 w-4 animate-spin' /> Cargando planes…
        </div>
      ) : plans.length === 0 ? (
        <div className='p-8 text-center text-muted-foreground border rounded-lg'>
          Aún no hay planes. Crea el primero para que el job diario genere OTs preventivas.
        </div>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Nombre</TableHead>
              <TableHead>Frecuencia</TableHead>
              <TableHead>Alcance</TableHead>
              <TableHead>Próx. Ejecución</TableHead>
              <TableHead>Estado</TableHead>
              <TableHead>Acciones</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {plans.map((plan) => (
              <TableRow key={plan.id}>
                <TableCell className='font-medium'>{plan.name}</TableCell>
                <TableCell>
                  {FREQUENCY_LABELS[plan.frequency_type]} · cada {plan.interval_value}
                </TableCell>
                <TableCell>
                  {(plan.plan_asset_links?.length ?? 0) + (plan.plan_category_links?.length ?? 0) || '—'}
                </TableCell>
                <TableCell>{plan.next_due_at ?? '—'}</TableCell>
                <TableCell>
                  <Badge variant={plan.is_active ? 'default' : 'secondary'}>
                    {plan.is_active ? 'Activo' : 'Inactivo'}
                  </Badge>
                </TableCell>
                <TableCell>
                  <div className='flex flex-wrap gap-2'>
                    <Button variant='outline' size='sm' onClick={() => void inspect(plan)}>
                      <ClipboardList className='h-4 w-4' aria-hidden />
                      Inspeccionar
                    </Button>
                    {canEdit && (
                      <Button variant='outline' size='sm' asChild>
                        <Link to={`/app/preventivo/planes/${plan.id}`}>Editar</Link>
                      </Button>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <Dialog open={inspectPlan !== null} onOpenChange={(open) => { if (!open) setInspectPlan(null) }}>
        <DialogContent className='w-[95vw] max-w-[1400px] sm:max-w-[1400px] max-h-[90dvh] overflow-y-auto'>
          <DialogHeader>
            <DialogTitle>OTs pendientes — {inspectPlan?.name}</DialogTitle>
            <DialogDescription>
              Órdenes de este plan que aún no se cierran ni se cancelan, de la más antigua a la más
              reciente por fecha de creación.
            </DialogDescription>
          </DialogHeader>

          {inspectLoading ? (
            <div className='flex items-center gap-2 py-8 text-muted-foreground'>
              <Loader2 className='h-4 w-4 animate-spin' /> Cargando OTs…
            </div>
          ) : inspectRows.length === 0 ? (
            <div className='p-8 text-center text-muted-foreground border rounded-lg'>
              Este plan no tiene OTs pendientes.
            </div>
          ) : (
            <div className='max-h-[80vh] overflow-y-auto'>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>OT</TableHead>
                    <TableHead>Activo</TableHead>
                    <TableHead>Estado</TableHead>
                    <TableHead>Prioridad</TableHead>
                    <TableHead>Técnico</TableHead>
                    <TableHead className='text-right'>Creada</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {inspectRows.map((row) => (
                    <TableRow
                      key={row.id}
                      className='cursor-pointer'
                      onClick={() => openWo(row.id)}
                      title={`Abrir ${row.wo_number}`}
                    >
                      <TableCell className='font-medium'>{row.wo_number}</TableCell>
                      <TableCell>
                        {row.asset_code ? `${row.asset_code} — ` : ''}
                        {row.asset_name ?? '—'}
                      </TableCell>
                      <TableCell>
                        <Badge variant='secondary' className={STATUS_BADGE_CLASS[row.status]}>
                          {STATUS_LABELS[row.status]}
                        </Badge>
                      </TableCell>
                      <TableCell>{PRIORITY_LABELS[row.priority]}</TableCell>
                      <TableCell>{row.tech_names ?? '—'}</TableCell>
                      <TableCell className='text-right'>
                        {new Date(row.created_at).toLocaleDateString('es-ES')}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
