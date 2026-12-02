# report_settings

> Módulo 9 — Configuración del módulo editable desde el tablero (V9.6): email semanal, edad mínima de las tarjetas, parámetros del LLM y semilla. Fila única.
> Flujos: F9.3 (lee min_age_hours), F9.5 (lee email_*), F9.2 (lee llm_*) / Vistas: V9.6 (edición), V9.2 (filtro de tarjetas) — [09-reportes-externos-flujos.md](../09-reportes-externos-flujos.md)

```sql
CREATE TABLE report_settings (
    id                BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
                     -- fila única (singleton, patrón id = true)
    email_enabled     BOOLEAN NOT NULL DEFAULT true,
                     -- toggle del email semanal (silencia sin borrar
                     -- la config — patrón notification_config)
    email_recipients  TEXT NOT NULL DEFAULT '',
                     -- correos separados por coma (patrón recipients de
                     -- scheduled_reports); vacío + activo = skipped
    min_age_hours     INT NOT NULL DEFAULT 5,
                     -- antigüedad mínima de las tarjetas de V9.2 Y
                     -- validación server-side del export (decisión 9.5)
    llm_batch_size    INT NOT NULL DEFAULT 50,
                     -- descripciones por llamada a Gemini
    llm_max_per_run   INT NOT NULL DEFAULT 200,
                     -- tope de reportes clasificados por corrida (free
                     -- tier — decisión 9.8)
    seed_size         INT NOT NULL DEFAULT 100,
                     -- tamaño de la semilla; solo editable antes de
                     -- seed_completed (después, solo lectura)
    last_email_at     TIMESTAMPTZ NULL,        -- último envío (F9.5)
    last_email_status TEXT NULL CHECK (last_email_status IS NULL OR
                       last_email_status IN ('sent','failed','skipped')),
    last_email_error  TEXT NULL,
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()   -- trigger global
);

-- Auditoría (T3): UPDATE → audit_log module 'configuration',
-- entity_type 'report_settings' (decisión 9.10)
CREATE TRIGGER trg_audit_report_settings
    AFTER UPDATE ON report_settings
    FOR EACH ROW EXECUTE FUNCTION fn_audit_report_settings();
```

## Reglas y notas

- **Singleton**: 1 fila siembrada por la migración; el tablero solo hace UPDATE (sin INSERT/DELETE para authenticated).
- **`email_recipients`**: textarea de V9.6 validada con regex en cliente; vacío + `email_enabled = true` → F9.5 registra `skipped` (visible en V9.6 para que el admin lo complete) — mismo razonamiento que los reportes programados de M7.
- **`min_age_hours`** es la única fuente de verdad del filtro "> 5 horas": lo leen V9.2 (UI) y report-export (server-side) — cambiarlo aquí re-aplica ambos sin redeploy.
- **`llm_batch_size` / `llm_max_per_run`** protegen el free tier de Gemini: F9.2 procesa lotes hasta el tope y deja el resto para la siguiente corrida (decisión 9.8).
- **`seed_size`** solo tiene efecto mientras `scraper_state.seed_completed = false`; después queda en solo lectura (V9.6 lo muestra con nota).
- **`last_email_*`**: resultado del último intento de F9.5 (cron o "Enviar ahora") — mostrado en V9.6; el audit del trigger deja historial de cambios de configuración.

## RLS (resumen)

| Rol | Permiso |
|---|---|
| Administrador | SELECT / UPDATE (V9.6) |
| Service role (Edge Functions) | Bypass RLS (lectura en F9.2/F9.5, UPDATE de last_email_*) |
| Mantenimiento / Técnico / Calidad | Sin acceso |
| INSERT / DELETE | No aplica (fila sembrada por migración) |
