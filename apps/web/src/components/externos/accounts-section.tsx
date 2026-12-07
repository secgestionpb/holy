import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Loader2, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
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
  fetchCmmsResolves,
  fetchExternalAccounts,
  fetchUsersForAccounts,
  fmtDateTime,
  saveExternalAccount,
  type CmmsResolve,
  type ExternalAccount,
  type SimpleUser,
} from '@/lib/m9'

type DialogState = { mode: 'create' | 'update'; userId: string } | null

function pushBadge(status: string | null) {
  if (status === 'ok') return <Badge variant="default">push ok</Badge>
  if (status === 'failed') return <Badge variant="destructive">push falló</Badge>
  if (status === 'pending') return <Badge variant="secondary">push pendiente</Badge>
  return <span className="text-xs text-muted-foreground">—</span>
}

/**
 * S9.1 — "Cuentas externas" dentro de V9.6 (solo admin — decisión 9.18):
 * mapeo usuario CMMS → cuenta de la web. La contraseña jamás se muestra
 * ni se devuelve (lectura vía fn_v9_external_accounts, escritura vía la
 * Edge Function report-accounts). Resalta en rojo cuando el último resolve
 * salió con resolved_via='scraper_fallback' para que el admin corrija.
 */
export default function AccountsSection() {
  const [accounts, setAccounts] = useState<ExternalAccount[]>([])
  const [users, setUsers] = useState<SimpleUser[]>([])
  const [resolves, setResolves] = useState<CmmsResolve[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [dialog, setDialog] = useState<DialogState>(null)
  const [pbUsername, setPbUsername] = useState('')
  const [pbPassword, setPbPassword] = useState('')
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setError(null)
    try {
      const [accountRows, userRows, resolveRows] = await Promise.all([
        fetchExternalAccounts(),
        fetchUsersForAccounts(),
        fetchCmmsResolves(),
      ])
      setAccounts(accountRows)
      setUsers(userRows)
      setResolves(resolveRows)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error cargando las cuentas externas.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  // Último resolve por usuario (la lista viene ordenada desc)
  const latestByEmail = new Map<string, CmmsResolve>()
  for (const r of resolves) {
    if (r.resolved_by_cmms && !latestByEmail.has(r.resolved_by_cmms)) {
      latestByEmail.set(r.resolved_by_cmms, r)
    }
  }

  const linkedIds = new Set(accounts.map((a) => a.user_id))
  const availableUsers = users.filter((u) => u.is_active && !linkedIds.has(u.id))
  const editing = dialog ? accounts.find((a) => a.user_id === dialog.userId) ?? null : null

  function openCreate() {
    setPbUsername('')
    setPbPassword('')
    setDialog({ mode: 'create', userId: availableUsers[0]?.id ?? '' })
  }

  function openUpdate(account: ExternalAccount) {
    setPbUsername(account.pb_username)
    setPbPassword('') // en blanco = mantener la contraseña actual
    setDialog({ mode: 'update', userId: account.user_id })
  }

  async function handleSave() {
    if (!dialog || saving) return
    if (dialog.mode === 'create' && !dialog.userId) {
      toast.error('Selecciona el usuario del CMMS.')
      return
    }
    if (!pbUsername.trim()) {
      toast.error('Falta el username en la web.')
      return
    }
    if (dialog.mode === 'create' && !pbPassword) {
      toast.error('Falta la contraseña.')
      return
    }
    setSaving(true)
    try {
      const result = await saveExternalAccount({
        action: dialog.mode,
        userId: dialog.userId,
        pbUsername: pbUsername.trim(),
        // en edición, contraseña en blanco → no se envía (se mantiene)
        ...(pbPassword ? { pbPassword } : {}),
      })
      if (!result.ok) {
        toast.error(result.message ?? 'No se pudo guardar la cuenta.')
        return
      }
      toast.success('Cuenta guardada. La sesión en la web se renovará en el próximo resolve.')
      setDialog(null)
      await load()
    } finally {
      setSaving(false)
    }
  }

  async function handleToggle(account: ExternalAccount, isActive: boolean) {
    const result = await saveExternalAccount({
      action: 'update',
      userId: account.user_id,
      isActive,
    })
    if (!result.ok) {
      toast.error(result.message ?? 'No se pudo actualizar la cuenta.')
      return
    }
    toast.success(isActive ? 'Cuenta activada.' : 'Cuenta desactivada (usará la del scraper).')
    await load()
  }

  async function handleDelete(account: ExternalAccount) {
    const confirmed = window.confirm(
      `¿Borrar la cuenta «${account.pb_username}»? Se cerrará su sesión en la web; ` +
        'si vuelve a resolver se re-logueará.',
    )
    if (!confirmed) return
    const result = await saveExternalAccount({ action: 'delete', userId: account.user_id })
    if (!result.ok) {
      toast.error(result.message ?? 'No se pudo borrar la cuenta.')
      return
    }
    toast.success('Cuenta eliminada.')
    await load()
  }

  if (loading) {
    return (
      <Card>
        <CardContent className="flex items-center justify-center py-10">
          <Loader2 className="size-5 animate-spin text-primary" aria-label="Cargando" />
        </CardContent>
      </Card>
    )
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="text-base">Cuentas externas</CardTitle>
            <CardDescription>
              Cada usuario del CMMS resuelve con su propia cuenta en la web (contraseña cifrada,
              nunca visible)
            </CardDescription>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => void load()}>
              <RefreshCw className="size-4" aria-hidden />
              Recargar
            </Button>
            <Button size="sm" onClick={openCreate} disabled={availableUsers.length === 0}>
              <Plus className="size-4" aria-hidden />
              Vincular cuenta
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {error && (
          <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            <AlertTriangle className="size-4 shrink-0" aria-hidden />
            {error}
          </div>
        )}

        {accounts.length === 0 && !error && (
          <p className="py-6 text-center text-sm text-muted-foreground">
            Sin cuentas vinculadas: todos los resolves usarán la cuenta del scraper.
          </p>
        )}

        {accounts.length > 0 && (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Usuario CMMS</TableHead>
                  <TableHead>Username en la web</TableHead>
                  <TableHead>Activa</TableHead>
                  <TableHead>Sesión</TableHead>
                  <TableHead>Último push</TableHead>
                  <TableHead className="text-right">Acciones</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {accounts.map((account) => {
                  const latest = latestByEmail.get(account.email) ?? null
                  const usedFallback = latest?.resolved_via === 'scraper_fallback'
                  return (
                    <TableRow key={account.user_id} className={usedFallback ? 'bg-destructive/5' : undefined}>
                      <TableCell>
                        <div className="font-medium">{account.full_name ?? '—'}</div>
                        <div className="text-xs text-muted-foreground">{account.email}</div>
                      </TableCell>
                      <TableCell>
                        <div className={usedFallback ? 'font-medium text-destructive' : undefined}>
                          {account.pb_username}
                        </div>
                        {usedFallback && (
                          <div className="text-xs text-destructive">
                            credenciales inválidas o sin cuenta — se usó la cuenta del scraper
                          </div>
                        )}
                      </TableCell>
                      <TableCell>
                        <Switch
                          checked={account.is_active}
                          onCheckedChange={(v) => void handleToggle(account, v)}
                          aria-label="Cuenta activa"
                        />
                      </TableCell>
                      <TableCell>
                        {account.session_active ? (
                          <Badge variant="default">activa</Badge>
                        ) : (
                          <Badge variant="secondary">sin sesión</Badge>
                        )}
                        <div className="mt-1 text-xs text-muted-foreground">
                          {fmtDateTime(account.last_login_at)}
                        </div>
                        <div className="text-xs text-muted-foreground/80">
                          caduca {fmtDateTime(account.cookie_expires_at)}
                        </div>
                      </TableCell>
                      <TableCell>
                        {pushBadge(latest?.resolve_push_status ?? null)}
                        {latest?.resolve_push_error && (
                          <div className="mt-1 max-w-56 truncate text-xs text-destructive" title={latest.resolve_push_error}>
                            {latest.resolve_push_error}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => openUpdate(account)}
                            aria-label="Editar cuenta"
                          >
                            <Pencil className="size-3.5" aria-hidden />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => void handleDelete(account)}
                            aria-label="Borrar cuenta"
                          >
                            <Trash2 className="size-3.5" aria-hidden />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>

      {/* M9.7 — Nueva / editar cuenta externa */}
      <Dialog open={dialog !== null} onOpenChange={(open) => !open && setDialog(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {dialog?.mode === 'create' ? 'Nueva cuenta externa' : 'Editar cuenta externa'}
            </DialogTitle>
            <DialogDescription>
              La contraseña se cifra antes de guardarse y solo la usa el servidor.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>Usuario CMMS</Label>
              {dialog?.mode === 'create' ? (
                <Select
                  value={dialog.userId}
                  onValueChange={(v) => setDialog((prev) => (prev ? { ...prev, userId: v } : prev))}
                >
                  <SelectTrigger aria-label="Usuario CMMS" className="w-full">
                    <SelectValue placeholder="Selecciona un usuario…" />
                  </SelectTrigger>
                  <SelectContent>
                    {availableUsers.map((user) => (
                      <SelectItem key={user.id} value={user.id}>
                        {user.full_name ?? user.email}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <Input
                  disabled
                  value={
                    editing
                      ? editing.full_name
                        ? `${editing.full_name} (${editing.email})`
                        : editing.email
                      : ''
                  }
                />
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="pb-username">Username en la web *</Label>
              <Input
                id="pb-username"
                placeholder="ej. ofelio.sistemas"
                value={pbUsername}
                onChange={(e) => setPbUsername(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Mapeo explícito: no se deriva del email.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="pb-password">
                Contraseña {dialog?.mode === 'update' && '(en blanco = mantener)'}
              </Label>
              <Input
                id="pb-password"
                type="password"
                autoComplete="new-password"
                placeholder={dialog?.mode === 'update' ? '••••••••' : 'Contraseña de la web'}
                value={pbPassword}
                onChange={(e) => setPbPassword(e.target.value)}
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setDialog(null)} disabled={saving}>
              Cancelar
            </Button>
            <Button onClick={() => void handleSave()} disabled={saving}>
              {saving && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Guardar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
