# external_accounts

> Módulo 9 — Mapeo EXPLÍCITO usuario CMMS → cuenta en la web externa de reportes (decisión 9.18). Cada resolución hecha desde el CMMS usa las credenciales del usuario que atiende, para que la web quede con `x-pb-user` real. Alta por Administrador en V9.6 (modal M9.7). Username distinto del email (no se deriva).
> Flujos: F9.8 (resolve), F9.9 (fallback) / Vistas: S9.1, M9.7 — [09-reportes-externos-flujos.md](../09-reportes-externos-flujos.md)

```sql
CREATE TABLE external_accounts (
    user_id         UUID PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
                    -- 1 cuenta externa por usuario del CMMS
    pb_username     TEXT NOT NULL,       -- username en la web (p. ej. "ofelio.sistemas")
                    -- mapeo EXPLÍCITO: NO se deriva del email (9.18)
    pb_password_enc TEXT NOT NULL,       -- contraseña Cifrada (AES/pgcrypto con
                    -- secreto PB_ENCRYPT_KEY) — NUNCA se lee desde el front
    is_active       BOOLEAN NOT NULL DEFAULT true,
                    -- false = no se usa (fallback scraper) sin borrar la fila
    created_by      UUID NULL REFERENCES users (id),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()   -- trigger global
);

CREATE INDEX idx_external_accounts_active ON external_accounts (user_id)
    WHERE is_active;
```

## Reglas y notas

- **Alta/edición por Administrador** (S9.1 dentro de V9.6 → M9.7): al cambiar username/password se invalida la sesión cacheada (DELETE de external_sessions) para que el próximo resolve re-loguee con lo nuevo.
- **Contraseña cifrada**: se cifra antes de insertar (secreto `PB_ENCRYPT_KEY` de Supabase) y solo la descifra la edge function `report-resolve`/`report-sync` server-side. El front jamás la recibe (ni en SELECT ni en errores).
- **Sin cuenta → fallback** (decisión 9.18): si el usuario no tiene fila, `is_active = false`, o el login falla, se usa la cuenta del scraper (`PB_REPORT_*`) y el resolve queda con `resolved_via='scraper_fallback'` — visible en S9.1 para que el admin corrija.
- **Auditoría**: triggers fn_audit_row → audit_log (module `configuration`, entity_type `external_account`) en INSERT/UPDATE/DELETE.
- **Baja lógica** (`is_active = false`) en vez de DELETE si el usuario puede volver; DELETE en cascada solo si el usuario del CMMS se elimina (histórico del CMMS nunca se borra — users es soft-delete, así que en la práctica es un UPDATE).

## RLS (resumen)

| Rol | Permiso |
|---|---|
| Administrador | SELECT / INSERT / UPDATE / DELETE (S9.1, M9.7) |
| Service role (report-resolve) | Lectura completa + descifrado (único que ve la contraseña en claro) |
| Mantenimiento / Técnico / Calidad | Sin acceso |
| Front (cualquier rol) | Solo user_id, pb_username, is_active, fechas — la columna pb_password_enc no se selecciona |
