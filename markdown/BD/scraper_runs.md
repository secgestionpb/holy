# scraper_runs

> Módulo 9 — Log append-only de cada corrida de sincronización: estado, contadores y errores. Alimenta V9.1 (estado del job) y el resumen del email semanal.
> Flujos: F9.1 (INSERT final de cada corrida) / Vistas: V9.1 (tabla de corridas + banner de error) — [09-reportes-externos-flujos.md](../09-reportes-externos-flujos.md)

```sql
CREATE TABLE scraper_runs (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    started_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at      TIMESTAMPTZ NULL,
    status           TEXT NOT NULL DEFAULT 'running'
                     CHECK (status IN
                       ('running','success','partial','failed')),
                     -- running  = en curso (queda huérfana si la función
                     --            muere — el próximo arranque la cierra
                     --            como failed)
                     -- success  = scrape + LLM completados
                     -- partial  = scrape OK, LLM incompleto (cuota/
                     --            rate limit) — F9.2 reintenta después
                     -- failed   = login/fetch falló (no hubo datos)
    fetched_count    INT NOT NULL DEFAULT 0,    -- reportes recibidos de la web
    new_count        INT NOT NULL DEFAULT 0,    -- insertados nuevos
    updated_count    INT NOT NULL DEFAULT 0,    -- existentes con cambios (p. ej. resueltos)
    classified_count INT NOT NULL DEFAULT 0,    -- reportes que salieron de la cola del LLM
    error_message    TEXT NULL,                 -- detalle si status = failed/partial
    detail           JSONB NULL,                -- login (re-login/expiración),
                     -- lotes LLM procesados, motivo de cuota, etc.
    CHECK (finished_at IS NULL OR finished_at >= started_at)
);

CREATE INDEX idx_scraper_runs ON scraper_runs (started_at DESC);
```

## Reglas y notas

- **Append-only**: INSERT solo del service role (report-sync); UPDATE/DELETE prohibidos para todos — es la auditoría operativa del job.
- **Una fila por corrida** (cron cada 60 s → ~1,440/día): V9.1 muestra las últimas; el email semanal resume las de la semana.
- **`partial` no es error fatal**: significa "scrape OK, clasificación incompleta" (cuota de Gemini free) — la siguiente corrida retoma la cola (decisión 9.8). El banner de V9.1 lo muestra como aviso.
- **`running` huérfano**: si la Edge Function muere a mitad de corrida, la próxima ejecución marca como `failed` las filas `running` con `started_at` antiguo antes de insertar la suya.
- **`classified_count`** mide el avance de F9.2 (reportes que salieron de `llm_classified_at IS NULL`) — sirve para vigilar que la cola llegue a 0 (banner "N sin etiquetar" de V9.1).

## RLS (resumen)

| Rol | Permiso |
|---|---|
| Administrador | SELECT (V9.1) |
| Service role (Edge Function) | INSERT (único escritor) |
| Mantenimiento / Técnico / Calidad | Sin acceso |
| Todos (UPDATE/DELETE) | Prohibido |
