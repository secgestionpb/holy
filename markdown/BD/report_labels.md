# report_labels

> Módulo 9 — Catálogo de etiquetas configurable por el usuario con el que se clasifican los reportes externos (multi-etiqueta, decisión 9.4). Seed de 11 etiquetas.
> Flujos: F9.4 (CRUD), F9.2 (catálogo del LLM) / Vistas: V9.5 (CRUD), V9.3 (conteos) — [09-reportes-externos-flujos.md](../09-reportes-externos-flujos.md)

```sql
CREATE TABLE report_labels (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name            TEXT NOT NULL,              -- nombre visible (único, case-insensitive)
    description     TEXT NULL,                  -- pista para el LLM (few-shot):
                    -- "agua goteando, humedad, manchas, grifos, drenaje..."
    damage_eligible BOOLEAN NOT NULL DEFAULT true,
                    -- false = sus reportes JAMÁS aparecen en
                    -- "Reportes no resueltos" ni pasan la validación
                    -- de export (opción B, decisión 9.5)
    is_active       BOOLEAN NOT NULL DEFAULT true,
                    -- false = el LLM deja de asignarla; las
                    -- asignaciones viejas se conservan
    sort_order      INT NOT NULL DEFAULT 0,     -- orden de presentación en UI
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()   -- trigger global
);

-- Nombre único case-insensitive (con trim)
CREATE UNIQUE INDEX uq_report_labels_name
    ON report_labels (lower(btrim(name)));

-- Auditoría (T3): INSERT/UPDATE/DELETE → audit_log
-- module 'configuration', entity_type 'report_label'
CREATE TRIGGER trg_audit_report_labels
    AFTER INSERT OR UPDATE OR DELETE ON report_labels
    FOR EACH ROW EXECUTE FUNCTION fn_audit_report_labels();
```

## Seeds (migración — 11 etiquetas, todo editable/borrable desde V9.5)

| Etiqueta | damage_eligible | Descripción para el LLM |
|---|---|---|
| Toallas | false | toallas de baño, sets de toallas, toallas adicionales para la habitación |
| Lencería | false | sábanas, frazadas, cobijas, almohadas, cobertores, fundas |
| Limpieza | false | limpieza y orden de la habitación, basura, papelera, suciedad, sanitarios |
| Amenidades | false | solicitudes del huésped: cuna, botellas de agua, jabón, plancha, amenities |
| Fugas de Agua | true | agua goteando, fugas, humedad, manchas, grifos, lavamanos tapado, drenaje, agua caliente |
| Aire Acondicionado | true | aire no funciona, no enfría, hace ruido, gotea el aire, control del a/a, termostato |
| Electricidad | true | no hay luz, enchufes, tomacorrientes, interruptores, lámparas |
| Mobiliario | true | camas, colchones, sillas, mesas, cajones, muebles, puertas, cerraduras |
| Pintura y Obras | true | techo, paredes, pintura, azulejos, reparaciones de obra |
| Tecnología | true | wifi, internet, televisión, controles remotos, caja fuerte |
| Otros | true | red de seguridad: el LLM solo la usa si ninguna otra aplica (garantiza que todos los reportes queden etiquetados) |

## Reglas y notas

- **`damage_eligible = false` = regla de exclusión de la sección "Reportes no resueltos" (opción B)**: se muestra un reporte si tiene ≥ 1 etiqueta elegible; `[Fugas de Agua, Toallas]` SÍ se muestra, `[Toallas, Limpieza]` NO (decisión 9.5). Cambiar el toggle re-aplica el filtro en vivo.
- **`is_active = false`**: el LLM deja de asignarla en F9.2; los reportes que ya la tengan la conservan y siguen visibles en el Explorador.
- **Borrado = CASCADE** sobre `scraped_report_labels`: las asignaciones desaparecen; los reportes que quedan sin etiquetas vuelven a la cola del LLM (`llm_classified_at = NULL`) — F9.4.
- **Nombre único** case-insensitive (índice sobre `lower(btrim(name))`).
- **Alta con "Reclasificar sin etiqueta"** (default ON en M9.3): los reportes sin ninguna etiqueta vuelven a la cola de F9.2.
- **Auditoría**: trigger `fn_audit_report_labels` → audit_log (module `configuration`, entity_type `report_label`, cambios campo-anterior→nuevo) — decisión 9.10.

## RLS (resumen)

| Rol | Permiso |
|---|---|
| Administrador | SELECT / INSERT / UPDATE / DELETE (CRUD desde V9.5) |
| Mantenimiento / Técnico | SELECT (chips en V9.2/V9.7 — decisión 9.29) |
| Service role (Edge Function) | Bypass RLS (lectura del catálogo en F9.2) |
| Calidad | Sin acceso |
| anon | Sin acceso |
