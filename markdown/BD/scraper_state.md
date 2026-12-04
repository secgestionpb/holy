# scraper_state

> Módulo 9 — Estado persistente del job: cookie de sesión con la web externa y control de la semilla. Fila única; contenido secreto (la cookie `pb_session`), solo service role.
> Flujos: F9.1 (lee/escribe cookie + semilla), F9.2 (usa el corte) / Vistas: V9.1 (estado de sesión y semilla) — [09-reportes-externos-flujos.md](../09-reportes-externos-flujos.md)

```sql
CREATE TABLE scraper_state (
    id                BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
                     -- fila única (singleton, patrón id = true)
    session_cookie    TEXT NULL,               -- cookie pb_session (30 días, HttpOnly)
                     -- SECRETO: nunca sale de la Edge Function
    cookie_expires_at TIMESTAMPTZ NULL,        -- vencimiento local estimado (Max-Age)
    last_login_at     TIMESTAMPTZ NULL,        -- último POST /api/login exitoso
    seed_completed    BOOLEAN NOT NULL DEFAULT false,
                     -- false = la próxima corrida hace la semilla
                     --         de los últimos 100 (decisión 9.2)
    seed_cutoff_at    TIMESTAMPTZ NULL,        -- createdAt del reporte más viejo de la
                     -- semilla: a partir de aquí solo entran NUEVOS
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()   -- trigger global
);

-- RLS habilitado SIN policies para authenticated → solo service role
-- (la cookie es un secreto de sesión de la web externa)
```

## Reglas y notas

- **Singleton**: siempre 1 fila (`CHECK (id)`) — la siembra la migración; solo report-sync la modifica.
- **Cookie**: se guarda tras cada login (`pb_session`, Max-Age 2592000 = 30 días). F9.1 la reutiliza entre corridas y hace re-login automático si expira o si la web responde 401/redirect a login (decisión 9.1). Nunca se lee desde el front ni desde el tablero (sin policies).
- **Semilla en 2 pasos** (decisión 9.2): `seed_completed = false` → la corrida inserta los últimos 100, fija `seed_cutoff_at` y pone `true`; a partir de ahí solo entran reportes nuevos con `source_created_at ≥ seed_cutoff_at`. Cambiar `seed_size` (report_settings) antes de la primera corrida si se quiere otra cantidad.
- **Re-login ante cookie inválida**: si el GET /api/reports falla con la cookie guardada → login nuevo → actualiza `session_cookie` + `cookie_expires_at` + `last_login_at` y reintenta el fetch en la misma corrida.

## RLS (resumen)

| Rol | Permiso |
|---|---|
| Service role (report-sync) | Único acceso (RLS sin policies para authenticated) |
| Administrador / resto de roles | Sin acceso (ni lectura — la cookie es secreta) |
| anon | Sin acceso |
