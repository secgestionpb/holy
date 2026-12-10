# scraped_report_labels

> Módulo 9 — Asignación N:M multi-etiqueta entre reportes y etiquetas (decisión 9.3: un reporte puede tener varias; TODOS deben quedar etiquetados). Distingue origen LLM vs manual.
> Flujos: F9.2 (asigna `llm`), F9.6 (picker manual), F9.7 (filtros) / Vistas: V9.2 (chips), V9.3 (conteos), V9.4 (explorador) — [09-reportes-externos-flujos.md](../09-reportes-externos-flujos.md)

```sql
CREATE TABLE scraped_report_labels (
    report_id   UUID NOT NULL REFERENCES scraped_reports(id) ON DELETE CASCADE,
    label_id    UUID NOT NULL REFERENCES report_labels(id) ON DELETE CASCADE,
    source      TEXT NOT NULL CHECK (source IN ('llm','manual')),
                -- 'llm'    = asignado por Gemini en F9.2
                -- 'manual' = puesto/quitado por el usuario en M9.1 (F9.6)
    assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    PRIMARY KEY (report_id, label_id)   -- una etiqueta una sola vez por reporte
);

CREATE INDEX idx_srl_label ON scraped_report_labels (label_id);
```

## Reglas y notas

- **Multi-etiqueta**: un reporte puede estar en varias filas; en estadísticas (V9.3) cuenta en CADA etiqueta — la suma por etiqueta puede superar el total de reportes (esperado, decisión 9.3).
- **`source` preserva las ediciones manuales**: F9.2 (LLM) solo INSERTa etiquetas que falten (`ON CONFLICT DO NOTHING`) — nunca borra ni toca filas `manual`; las asignaciones del usuario sobreviven a cualquier reclasificación.
- **Quitar la última etiqueta** (M9.1) borra la fila y deja el reporte sin etiquetas → F9.6 marca `scraped_reports.llm_classified_at = NULL` para que la siguiente corrida lo reclasifique (decisión 9.13, mantiene "todos etiquetados").
- **CASCADE en ambos extremos**: borrar un reporte (prohibido por RLS, defensa) o una etiqueta (F9.4) elimina sus asignaciones; si un reporte queda sin etiquetas, vuelve a la cola del LLM.
- **El filtro opción B** (V9.2/F9.3) se resuelve con EXISTS sobre esta tabla + `report_labels.damage_eligible = true`.

## Uso en el Módulo 2

- Ninguno (el export consume esta tabla solo para validar elegibilidad en F9.3).

## RLS (resumen)

| Rol | Permiso |
|---|---|
| Administrador | SELECT / INSERT / DELETE (picker manual, F9.6) |
| Mantenimiento / Técnico | SELECT (chips en V9.2/V9.7 — decisión 9.29) |
| Service role (report-sync) | Bypass RLS (INSERT de F9.2) |
| Calidad | Sin acceso |
| UPDATE | No aplica (o la fila existe o no se crea) |
