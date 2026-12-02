import { useEffect, useState, type ReactNode } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { Loader2, ShieldAlert } from 'lucide-react'
import DashboardLayout from '@/pages/layout'
import LoginPage from '@/pages/login'
import Estado from '@/pages/estado'
import NoResueltos from '@/pages/no-resueltos'
import Estadisticas from '@/pages/estadisticas'
import Explorador from '@/pages/explorador'
import Etiquetas from '@/pages/etiquetas'
import Configuracion from '@/pages/configuracion'
import { refreshSession } from '@/lib/auth'
import { isAdmin, useAuth } from '@/lib/auth-store'

function FullScreenLoader() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-background">
      <Loader2 className="size-6 animate-spin text-primary" aria-label="Cargando" />
    </div>
  )
}

function useRestoreSession() {
  const accessToken = useAuth((s) => s.accessToken)
  const [checking, setChecking] = useState(!accessToken)

  useEffect(() => {
    if (accessToken) return
    let alive = true
    void refreshSession().finally(() => {
      if (alive) setChecking(false)
    })
    return () => {
      alive = false
    }
  }, [accessToken])

  return { checking, accessToken }
}

/** Login obligatorio para cualquier ruta del tablero. */
function Protected({ children }: { children: ReactNode }) {
  const user = useAuth((s) => s.user)
  const { checking, accessToken } = useRestoreSession()

  if (!accessToken && checking) return <FullScreenLoader />
  if (!user) return <Navigate to="/login" replace />
  return children
}

/** El tablero es exclusivo del rol administrador (decisión 9.7). */
function RequireAdmin({ children }: { children: ReactNode }) {
  const roles = useAuth((s) => s.roles)
  if (!isAdmin(roles)) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 text-center">
        <ShieldAlert className="size-10 text-destructive" aria-hidden />
        <h1 className="font-heading text-xl font-bold">Acceso restringido</h1>
        <p className="max-w-md text-sm text-muted-foreground">
          Este tablero está reservado al rol <strong>Administrador</strong>. Si crees que es un error,
          solicita acceso al administrador del sistema.
        </p>
        <a href="/" className="text-sm text-primary underline-offset-4 hover:underline">
          Volver al CMMS
        </a>
      </div>
    )
  }
  return children
}

function LoginRoute() {
  const user = useAuth((s) => s.user)
  const roles = useAuth((s) => s.roles)
  const { checking, accessToken } = useRestoreSession()

  if (!accessToken && checking) return <FullScreenLoader />
  if (user && isAdmin(roles)) return <Navigate to="/estado" replace />
  return <LoginPage />
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<LoginRoute />} />
        <Route
          path="/"
          element={
            <Protected>
              <RequireAdmin>
                <DashboardLayout />
              </RequireAdmin>
            </Protected>
          }
        >
          <Route index element={<Navigate to="/estado" replace />} />
          <Route path="estado" element={<Estado />} />
          <Route path="no-resueltos" element={<NoResueltos />} />
          <Route path="estadisticas" element={<Estadisticas />} />
          <Route path="explorador" element={<Explorador />} />
          <Route path="etiquetas" element={<Etiquetas />} />
          <Route path="configuracion" element={<Configuracion />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}
