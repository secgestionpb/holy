# external_sessions

> Módulo 9 — Sesión `pb_session` de la web externa POR USUARIO (decisión 9.18). Patrón idéntico a [scraper_state](scraper_state.md) pero con PK por usuario: login bajo demanda con las credenciales de [external_accounts](external_accounts.md) y re-login automático al caducar. SECRETO: solo service role.
> Flujos: F9.8 (paso 3), F9.9, F9.10 (asignación) / Vista: S9.1 (last_login_at) — [09-reportes-externos-flujos.md](../09-reportes-externos-flujos.md)

```sql
CREATE TABLE external_sessions (
    user_id           UUID PRIMARY KEY REFERENCES external_accounts (user_id)
                      ON DELETE CASCADE,
    session_cookie    TEXT NULL,             -- cookie pb_session — SECRETO:
                      -- solo service role, jamás en el front ni en vistas
    cookie_expires_at TIMESTAMPTZ NULL,      -- vencimiento real de la cookie (30 días)
    last_login_at     TIMESTAMPTZ NULL,      -- último login exitoso con ESTA cuenta
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()   -- trigger global
);
```

## Reglas y notas

- **Uso**: al resolver (F9.8 paso 3) o reintentar (F9.9) — si la fila tiene cookie no expirada → se usa directo; si no → POST /api/login con `pb_username`/`pb_password_enc` descifrada → se guarda la cookie nueva + expiración.
- **Invalidación**: al editar la cuenta en M9.7 se borra la fila (próximo resolve re-loguea); igual si la web rechaza la cookie (respuesta HTML de login → AF9.2 re-login una vez).
- **Fallback scraper**: cuando la cuenta del usuario falla, se usa `scraper_state.session_cookie` (cuenta del sistema) — NO se escribe en esta tabla (esta tabla es solo por usuario).
- **RLS sin policies** (mismo razonamiento que `scraper_state`): la `pb_session` es un secreto de sesión — ni el administrador la lee; solo la usa la service role de las edge functions.
- **Expiración = 30 días** (Max-Age 2592000 que da la web); `cookie_expires_at` permite el check "¿vigente?" sin intentar la llamada.

## RLS (resumen)

| Rol | Permiso |
|---|---|
| Service role (report-resolve / report-sync) | SELECT / INSERT / UPDATE / DELETE (único escritor/lector) |
| Administrador / Mantenimiento / Técnico / Calidad | Sin acceso (RLS habilitado sin policies) |
| Front | Sin acceso |
