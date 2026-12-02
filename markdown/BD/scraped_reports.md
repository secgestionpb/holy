# scraped_reports

> Módulo 9 — Staging de los reportes scrapeados de la web externa (decisión 9.1–9.2). PK = UUID del reporte en la web (dedup natural). Sin export automático: el export manual marca `damage_exported_at` (decisión 9.5).
> Flujos: F9.1 (upsert), F9.2 (cola del LLM), F9.3 (export), F9.7 (explorador) / Vistas: V9.1–V9.4 — [09-reportes-externos-flujos.md](../09-reportes-externos-flujos.md)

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
```

## Reglas y notas

- **Dedup**: la PK es el UUID de la web — dos corridas jamás crean la misma fila (upsert `ON CONFLICT (id)`).
- **Semilla (decisión 9.2)**: solo los últimos 100 reportes en la primera corrida + los nuevos con `source_created_at ≥ seed_cutoff_at` (scraper_state); los ~8,300 históricos quedan fuera.
- **Cola del LLM = `llm_classified_at IS NULL`**: incluye reportes nuevos y reclasificados (M9.1 al quitar la última etiqueta, M9.3 al crear etiquetas). F9.2 solo toca estas filas y las marca al terminar — decisión 9.3.
- **Reflejo de la web**: F9.1 actualiza `resolved/resolved_at/resolved_by/resolution_notes/raw` en cada corrida (los reportes se resuelven en la web externa entre corridas); `last_synced_at` registra la última vista.
- **Export**: `damage_exported_at` + `damage_report_id` son el candado de dedup del export (junto con la validación server-side y `NOT EXISTS external_ref` en F9.3) — jamás se re-exporta un reporte.
- **`raw` conserva lo no modelado** (`attempts[]`, `notified*`, `assignedTo/At/By`, fotos de resolución) — el detalle M9.4 lo lee de ahí.
- **Borrado físico prohibido**: solo service role inserta/actualiza; nadie borra (el histórico es la base de estadísticas y explorador).

## RLS (resumen)

| Rol | Permiso |
|---|---|
| Administrador | SELECT (tablero: V9.1–V9.4) |
| Service role (report-sync) | INSERT / UPDATE (único escritor, bypass RLS) |
| Mantenimiento / Técnico / Calidad | Sin acceso |
| Todos (DELETE) | Prohibido |
