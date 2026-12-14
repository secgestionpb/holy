# scraped_reports

> Módulo 9 — Staging de los reportes scrapeados de la web externa (decisión 9.1–9.2). PK = UUID del reporte en la web (dedup natural). Sin export automático: el export manual marca `damage_exported_at` (decisión 9.5). Iteración 2: columnas de RESOLUCIÓN DESDE EL CMMS (9.17–9.21).
> Flujos: F9.1 (upsert), F9.2 (cola del LLM), F9.3 (export), F9.7 (explorador), F9.8/F9.9 (resolve + reintento), F9.10 (asignación — solo re-validación, sin escritura) / Vistas: V9.1–V9.4, V9.7 — [09-reportes-externos-flujos.md](../09-reportes-externos-flujos.md)

```sql
CREATE TABLE scraped_reports (
    id                 UUID PRIMARY KEY,
                     -- = id del reporte en la web externa (UUID) —
                     -- NO se genera: llega del scrape (dedup natural,
                     -- upsert ON CONFLICT (id))
    description        TEXT NOT NULL DEFAULT '',
    image_url          TEXT NULL,               -- URL pública (Vercel Blob) de la web
    room_number        TEXT NULL,               -- habitación tal cual la reporta la web
    urgent             BOOLEAN NOT NULL DEFAULT false,
    created_by         TEXT NULL,               -- username de la web (p. ej. "niurka.ali")
    source_created_at  TIMESTAMPTZ NOT NULL,    -- createdAt de la web (origen del dato)
    resolved           BOOLEAN NOT NULL DEFAULT false,   -- estado en la web externa
    resolved_at        TIMESTAMPTZ NULL,
    resolved_by        TEXT NULL,
    resolution_notes   TEXT NULL,
    raw                JSONB NOT NULL,          -- payload completo (attempts[],
                     -- assignedTo/At/By, notified*, resolutionImageUrl...)
    first_seen_at      TIMESTAMPTZ NOT NULL DEFAULT now(),  -- 1ª vez que entró a nuestra BD
    last_synced_at     TIMESTAMPTZ NOT NULL DEFAULT now(),  -- última corrida que lo vio
    llm_classified_at  TIMESTAMPTZ NULL,        -- NULL = en cola del LLM (nuevo/reclasificado)
    damage_exported_at TIMESTAMPTZ NULL,        -- marcador de export (jamás re-exportar)
    damage_report_id   UUID NULL REFERENCES damage_reports(id),
    -- ===== Resolución desde el CMMS (iteración 2 — 9.17 a 9.21) =====
    resolved_source    TEXT NULL CHECK (resolved_source IN ('web','cmms')),
                         -- quién lo resolvió por última vez; NULL = aún no
                         -- resuelto. Anti-sobreescritura: F9.1 NO pisa los
                         -- campos de resolución cuando = 'cmms' (9.20)
    resolved_by_cmms   TEXT NULL,             -- email/nombre del usuario CMMS que
                         -- resolvió (resolved_by = username de la web)
    cmms_evidence_path TEXT NULL,             -- ruta en bucket ot_evidencias
                         -- (ot_evidencias/<report_id>/... — 9.21; NO usa
                         -- wo_evidence: su CHECK exige OT o damage_report)
    resolve_push_status TEXT NULL CHECK (resolve_push_status IN
                         ('pending','ok','failed')),
                         -- estado del cierre en la web externa:
                         -- pending/failed = F9.9 reintenta cada 60 s
    resolve_push_error TEXT NULL,             -- último error de push (legible,
                         -- visible en S9.1); se limpia al pasar a 'ok'
    resolved_via       TEXT NULL CHECK (resolved_via IN
                         ('user','scraper_fallback')),
                         -- 'scraper_fallback' = se usó la cuenta del scraper
                         -- por falta/fallo de credenciales (9.18) — resaltar
                         -- en S9.1 para que el admin corrija
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()   -- trigger global
);

-- Cola del LLM (F9.2): parcial, solo las filas pendientes de clasificar
CREATE INDEX idx_sr_llm_queue
    ON scraped_reports (source_created_at)
    WHERE llm_classified_at IS NULL;

-- "Reportes no resueltos" (V9.2) y orden del explorador
CREATE INDEX idx_sr_unresolved
    ON scraped_reports (source_created_at DESC)
    WHERE resolved = false;

CREATE INDEX idx_sr_room      ON scraped_reports (room_number);
CREATE INDEX idx_sr_exported  ON scraped_reports (damage_report_id)
    WHERE damage_report_id IS NOT NULL;

-- Bandeja "Reportes del App" (V9.7): no resueltos y sin exportar,
-- orden natural por fecha desc (se pagina en el front con limit)
CREATE INDEX idx_sr_app_inbox
    ON scraped_reports (source_created_at DESC)
    WHERE resolved = false AND damage_exported_at IS NULL;

-- Cola de reintento de push (F9.9): los que fallaron cerrar en la web
CREATE INDEX idx_sr_push_retry
    ON scraped_reports (resolved_at)
    WHERE resolved_source = 'cmms'
      AND resolve_push_status IN ('pending','failed');
```

## Reglas y notas

- **Dedup**: la PK es el UUID de la web — dos corridas jamás crean la misma fila (upsert `ON CONFLICT (id)`).
- **Semilla (decisión 9.2)**: solo los últimos 100 reportes en la primera corrida + los nuevos con `source_created_at ≥ seed_cutoff_at` (scraper_state); los ~8,300 históricos quedan fuera.
- **Cola del LLM = `llm_classified_at IS NULL`**: incluye reportes nuevos y reclasificados (M9.1 al quitar la última etiqueta, M9.3 al crear etiquetas). F9.2 solo toca estas filas y las marca al terminar — decisión 9.3.
- **Reflejo de la web**: F9.1 actualiza `resolved/resolved_at/resolved_by/resolution_notes/raw` en cada corrida (los reportes se resuelven en la web externa entre corridas); `last_synced_at` registra la última vista. **EXCEPCIÓN (9.20)**: cuando `resolved_source = 'cmms'` el UPDATE de estado NO pisa esos campos — la resolución hecha desde el CMMS prevalece.
- **Resolución desde el CMMS (9.17)**: `report-resolve` escribe `resolved/resolved_at/resolved_source='cmms'/resolved_by (pb_username usado)/resolved_by_cmms/resolution_notes/cmms_evidence_path/resolve_push_status/resolved_via`; el push a la web puede fallar sin perder la resolución local (9.28) — F9.9 reintenta hasta `'ok'`.
- **`resolve_push_status`**: `'ok'` = la web externa confirmó el cierre; `'pending'/'failed'` = en cola de reintento (índice `idx_sr_push_retry`); `resolve_push_error` guarda el motivo legible. Un 404 de la web (reporte borrado allá) queda `'failed'` con motivo para revisión manual (no buclea).
- **`resolved_via='scraper_fallback'`**: marca que el cierre se hizo con la cuenta del scraper porque la del usuario faltaba/falló (9.18) — dato de diagnóstico para S9.1, no afecta el estado.
- **Asignación a Mantenimiento (9.30)**: el CMMS NO guarda la asignación en ninguna columna — F9.10 solo re-valida el reporte (`resolved = false`) y hace el push a `PATCH /api/reports/<id>/assign`; el estado (`assignedTo/At/By`) llega en `raw` con el sync de 60 s y M9.5 lo muestra como indicador.
- **Export**: `damage_exported_at` + `damage_report_id` son el candado de dedup del export (junto con la validación server-side y `NOT EXISTS external_ref` en F9.3) — jamás se re-exporta un reporte.
- **`raw` conserva lo no modelado** (`attempts[]`, `notified*`, `assignedTo/At/By`, fotos de resolución) — el detalle M9.4 lo lee de ahí.
- **Borrado físico prohibido**: solo service role inserta/actualiza; nadie borra (el histórico es la base de estadísticas y explorador).

## RLS (resumen)

| Rol | Permiso |
|---|---|
| Administrador | SELECT (tablero: V9.1–V9.4) |
| Mantenimiento / Técnico | SELECT (solo lo que necesita V9.7 — decisión 9.22; el UPDATE va por report-resolve) |
| Service role (report-sync / report-resolve) | INSERT / UPDATE (único escritor, bypass RLS) |
| Calidad | Sin acceso |
| Todos (DELETE) | Prohibido |
