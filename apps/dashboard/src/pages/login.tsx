import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { Eye, EyeOff, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Wordmark } from '@/components/wordmark'
import { login } from '@/lib/auth'
import { isAdmin, useAuth } from '@/lib/auth-store'

export default function LoginPage() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [reveal, setReveal] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const navigate = useNavigate()

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (submitting) return
    setError(null)

    if (!email.trim()) return setError('Escribe tu correo.')
    if (!password) return setError('Escribe tu contraseña.')

    setSubmitting(true)
    const result = await login(email.trim(), password)
    setSubmitting(false)

    if (!result.ok) {
      setError(result.error.message)
      return
    }
    // El tablero solo admite administradores (decisión 9.7)
    if (!isAdmin(useAuth.getState().roles)) {
      setError('Tu cuenta no tiene el rol Administrador. Este tablero está reservado a administradores.')
      useAuth.getState().clear()
      return
    }
    navigate('/estado', { replace: true })
  }

  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center gap-2 text-center">
          <Wordmark />
          <p className="text-sm text-muted-foreground">
            Tablero de <span className="font-medium text-foreground">Reportes Externos</span>
          </p>
        </div>
        <div className="rounded-xl border border-border bg-card p-6 shadow-sm">
          <h1 className="mb-1 font-heading text-lg font-bold">Iniciar sesión</h1>
          <p className="mb-4 text-[13px] text-muted-foreground">
            Usa tus credenciales del CMMS (rol Administrador).
          </p>
          <form onSubmit={(e) => void onSubmit(e)} className="space-y-4" noValidate>
            <div className="space-y-1.5">
              <Label htmlFor="email">Correo</Label>
              <Input
                id="email"
                type="email"
                autoComplete="username"
                placeholder="admin@hotel.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                aria-invalid={error !== null || undefined}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="password">Contraseña</Label>
              <div className="relative">
                <Input
                  id="password"
                  type={reveal ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder="••••••••"
                  className="pr-10"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  aria-invalid={error !== null || undefined}
                />
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label={reveal ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                  className="absolute inset-y-0 right-0 flex w-9 items-center justify-center text-muted-foreground hover:text-foreground"
                  onClick={() => setReveal((v) => !v)}
                >
                  {reveal ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            </div>
            {error && (
              <p className="rounded-md bg-destructive/10 px-3 py-2 text-[13px] text-destructive" role="alert">
                {error}
              </p>
            )}
            <Button type="submit" className="w-full" disabled={submitting}>
              {submitting && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Entrar
            </Button>
          </form>
        </div>
        <p className="mt-4 text-center text-xs text-muted-foreground">
          ¿No tienes cuenta? Solicítala al administrador del sistema.
        </p>
      </div>
    </div>
  )
}
