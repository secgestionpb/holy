import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import {
  BarChart3,
  Database,
  History,
  Inbox,
  LogOut,
  Settings,
  Tags,
  type LucideIcon,
} from 'lucide-react'
import { ThemeToggle } from '@/components/theme-toggle'
import { Wordmark } from '@/components/wordmark'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { logout } from '@/lib/auth'
import { useAuth } from '@/lib/auth-store'

type NavItem = {
  to: string
  label: string
  icon: LucideIcon
}

const NAV: NavItem[] = [
  { to: '/estado', label: 'Estado', icon: History },
  { to: '/no-resueltos', label: 'No resueltos', icon: Inbox },
  { to: '/estadisticas', label: 'Estadísticas', icon: BarChart3 },
  { to: '/explorador', label: 'Explorador', icon: Database },
  { to: '/etiquetas', label: 'Etiquetas', icon: Tags },
  { to: '/configuracion', label: 'Configuración', icon: Settings },
]

function navLinkClass(isActive: boolean): string {
  return [
    'inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-[13.5px] font-medium transition-colors',
    isActive
      ? 'bg-sidebar-accent text-sidebar-accent-foreground'
      : 'text-sidebar-foreground/70 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground',
  ].join(' ')
}

export default function DashboardLayout() {
  const navigate = useNavigate()
  const user = useAuth((s) => s.user)
  const roles = useAuth((s) => s.roles)

  async function handleLogout() {
    await logout()
    navigate('/login', { replace: true })
  }

  return (
    <div className="flex min-h-dvh bg-background">
      <aside className="flex w-60 shrink-0 flex-col border-r border-sidebar-border bg-sidebar">
        <div className="flex items-center justify-between gap-2 px-4 py-4">
          <Wordmark compact />
        </div>
        <div className="px-4 pb-3">
          <span className="rounded-md bg-primary/10 px-2 py-1 text-[11px] font-semibold tracking-wide text-primary uppercase">
            Reportes externos
          </span>
        </div>
        <nav className="flex flex-1 flex-col gap-1 px-3">
          {NAV.map((item) => (
            <NavLink key={item.to} to={item.to} className={({ isActive }) => navLinkClass(isActive)}>
              <item.icon className="size-4 shrink-0" aria-hidden />
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="flex items-center justify-between gap-2 border-t border-sidebar-border px-3 py-3">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="h-auto flex-1 justify-start gap-2 px-2 py-1.5">
                <span className="flex size-7 items-center justify-center rounded-full bg-primary/15 text-xs font-bold text-primary">
                  {(user?.full_name ?? user?.email ?? '?').charAt(0).toUpperCase()}
                </span>
                <span className="min-w-0 flex-1 text-left">
                  <span className="block truncate text-[13px] font-medium">
                    {user?.full_name ?? user?.email}
                  </span>
                  <span className="block truncate text-[11px] text-muted-foreground">
                    {roles.includes('administrador') ? 'Administrador' : roles.join(', ')}
                  </span>
                </span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-52">
              <div className="truncate px-2 py-1.5 text-xs text-muted-foreground">
                {user?.email}
              </div>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => void handleLogout()}>
                <LogOut className="size-4" aria-hidden />
                Cerrar sesión
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <ThemeToggle />
        </div>
      </aside>
      <main className="min-w-0 flex-1 px-6 py-6">
        <div className="mx-auto max-w-6xl">
          <Outlet />
        </div>
      </main>
    </div>
  )
}
