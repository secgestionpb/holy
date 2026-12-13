-- ============ M1 — Datos técnicos del activo: brand / capacity / serial_number ============
-- 3 columnas nullable (TEXT) para Marca, Capacidad (texto libre: "12,000 BTU",
-- "500 L", "18 kW") y Serie. Sin RLS nuevo (assets_update_mantenimiento es de
-- tabla, sin lista de columnas); el import m1-import-assets no las inserta → NULL.
-- v1_assets se recrea anexando las 3 columnas AL FINAL (requisito de
-- CREATE OR REPLACE VIEW: las columnas existentes conservan orden y nombre).
-- fn_audit_assets gana 3 diffs en UPDATE (igual que description/notes) para que
-- los cambios aparezcan en el Historial de la ficha.

ALTER TABLE public.assets ADD COLUMN IF NOT EXISTS brand         TEXT NULL;
ALTER TABLE public.assets ADD COLUMN IF NOT EXISTS capacity      TEXT NULL;
ALTER TABLE public.assets ADD COLUMN IF NOT EXISTS serial_number TEXT NULL;

-- ============ Vista V1.1 (recreada con brand/capacity/serial_number) ============
-- Mismo contenido que la definición vigente de 20261010000001_m2_core.sql
-- (badge "OTs abiertas") + las 3 columnas técnicas al final del SELECT.
CREATE OR REPLACE VIEW public.v1_assets WITH (security_invoker = true) AS
WITH RECURSIVE loc_path AS (
    SELECT id, name::TEXT AS path FROM locations WHERE parent_id IS NULL
    UNION ALL
    SELECT c.id, p.path || ' / ' || c.name
    FROM locations c JOIN loc_path p ON c.parent_id = p.id
),
wstat AS (
    SELECT asset_id,
           BOOL_OR(status = 'active' AND end_date >= CURRENT_DATE) AS has_active,
           BOOL_OR(TRUE) AS has_any
    FROM warranties
    GROUP BY asset_id
),
reach_asset AS (
    SELECT w.id AS wo_id, a.id AS hit_id, a.parent_id
    FROM work_orders w
    JOIN assets a ON a.id = w.asset_id
    WHERE w.status NOT IN ('closed', 'cancelled')
    UNION ALL
    SELECT r.wo_id, p.id, p.parent_id
    FROM reach_asset r
    JOIN assets p ON p.id = r.parent_id
),
reach_component AS (
    SELECT w.id AS wo_id, a.id AS hit_id, a.parent_id
    FROM work_orders w
    JOIN assets a ON a.id = w.component_id
    WHERE w.component_id IS NOT NULL
      AND w.status NOT IN ('closed', 'cancelled')
    UNION ALL
    SELECT r.wo_id, p.id, p.parent_id
    FROM reach_component r
    JOIN assets p ON p.id = r.parent_id
),
open_wo AS (
    SELECT hit_id AS id, COUNT(DISTINCT wo_id) AS open_wo_count
    FROM (
        SELECT wo_id, hit_id FROM reach_asset
        UNION
        SELECT wo_id, hit_id FROM reach_component
    ) x
    GROUP BY hit_id
)
SELECT
    a.id, a.parent_id, a.location_id, a.category_id, a.code, a.name, a.description,
    a.criticality, a.operational_status, a.life_stage, a.commissioning_date,
    a.expected_lifespan_value, a.lifespan_unit, a.has_usage_counter, a.usage_counter,
    a.usage_counter_updated_at, a.responsible_user_id, a.notes,
    a.created_at, a.updated_at,
    c.name  AS category_name,
    c.code_prefix,
    c.is_active AS category_is_active,
    lp.path AS location_path,
    u.full_name AS responsible_name,
    COALESCE(w.has_active, false) AS warranty_active,   -- badge Vigente
    COALESCE(w.has_any, false)    AS has_warranty,      -- badge Vencida/Ninguna
    CASE WHEN a.lifespan_unit = 'years' AND a.expected_lifespan_value IS NOT NULL
         THEN ROUND((CURRENT_DATE - a.commissioning_date)::NUMERIC / 365.25, 2)
         ELSE NULL END AS lifespan_consumed,
    CASE WHEN a.lifespan_unit = 'years' AND a.expected_lifespan_value IS NOT NULL
         THEN ROUND(a.expected_lifespan_value - (CURRENT_DATE - a.commissioning_date)::NUMERIC / 365.25, 2)
         ELSE NULL END AS lifespan_remaining,
    CASE WHEN a.expected_lifespan_value IS NOT NULL AND (
             (a.lifespan_unit = 'years' AND (CURRENT_DATE - a.commissioning_date)::NUMERIC / 365.25 >= a.expected_lifespan_value)
          OR (a.has_usage_counter AND a.usage_counter IS NOT NULL AND a.usage_counter >= a.expected_lifespan_value)
         ) THEN true ELSE false END AS eol_reached,
    COALESCE(ow.open_wo_count, 0) AS open_wo_count,     -- badge OTs abiertas (M2)
    a.brand, a.capacity, a.serial_number                -- datos técnicos (M1)
FROM assets a
LEFT JOIN categories c ON c.id = a.category_id
LEFT JOIN loc_path lp  ON lp.id = a.location_id
LEFT JOIN users u      ON u.id = a.responsible_user_id
LEFT JOIN wstat w      ON w.asset_id = a.id
LEFT JOIN open_wo ow   ON ow.id = a.id;

GRANT SELECT ON public.v1_assets TO authenticated, service_role;

-- ============ Auditoría M1 (recreada: +3 diffs de datos técnicos en UPDATE) ============
-- Copia de 20261009000000_m1_core.sql con los diffs de brand/capacity/
-- serial_number tras el bloque de notes. El snapshot de INSERT no cambia.
CREATE OR REPLACE FUNCTION public.fn_audit_assets() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_old     public.assets%ROWTYPE;
    v_new     public.assets%ROWTYPE;
    v_changes JSONB := '{}'::jsonb;
    v_action  TEXT;
    v_label   TEXT;
    v_reason  TEXT := NULLIF(current_setting('app.audit_reason', TRUE), '');
BEGIN
    IF TG_OP = 'INSERT' THEN
        v_label := 'Activo ' || NEW.code;
        v_changes := jsonb_build_object(
            'code',             jsonb_build_object('old', NULL, 'new', NEW.code),
            'name',             jsonb_build_object('old', NULL, 'new', NEW.name),
            'category_id',      jsonb_build_object('old', NULL, 'new', NEW.category_id),
            'location_id',      jsonb_build_object('old', NULL, 'new', NEW.location_id),
            'criticality',      jsonb_build_object('old', NULL, 'new', NEW.criticality),
            'life_stage',       jsonb_build_object('old', NULL, 'new', NEW.life_stage),
            'commissioning_date', jsonb_build_object('old', NULL, 'new', NEW.commissioning_date)
        );
        v_action := 'create';
    ELSE
        v_old := OLD; v_new := NEW;
        IF v_new.code IS DISTINCT FROM v_old.code THEN
            v_changes := v_changes || jsonb_build_object('code', jsonb_build_object('old', v_old.code, 'new', v_new.code));
        END IF;
        IF v_new.name IS DISTINCT FROM v_old.name THEN
            v_changes := v_changes || jsonb_build_object('name', jsonb_build_object('old', v_old.name, 'new', v_new.name));
        END IF;
        IF v_new.description IS DISTINCT FROM v_old.description THEN
            v_changes := v_changes || jsonb_build_object('description', jsonb_build_object('old', v_old.description, 'new', v_new.description));
        END IF;
        IF v_new.category_id IS DISTINCT FROM v_old.category_id THEN
            v_changes := v_changes || jsonb_build_object('category_id', jsonb_build_object('old', v_old.category_id, 'new', v_new.category_id));
        END IF;
        IF v_new.location_id IS DISTINCT FROM v_old.location_id THEN
            v_changes := v_changes || jsonb_build_object('location_id', jsonb_build_object('old', v_old.location_id, 'new', v_new.location_id));
        END IF;
        IF v_new.criticality IS DISTINCT FROM v_old.criticality THEN
            v_changes := v_changes || jsonb_build_object('criticality', jsonb_build_object('old', v_old.criticality, 'new', v_new.criticality));
        END IF;
        IF v_new.operational_status IS DISTINCT FROM v_old.operational_status THEN
            v_changes := v_changes || jsonb_build_object('operational_status', jsonb_build_object('old', v_old.operational_status, 'new', v_new.operational_status));
        END IF;
        IF v_new.life_stage IS DISTINCT FROM v_old.life_stage THEN
            v_changes := v_changes || jsonb_build_object('life_stage', jsonb_build_object('old', v_old.life_stage, 'new', v_new.life_stage));
        END IF;
        IF v_new.commissioning_date IS DISTINCT FROM v_old.commissioning_date THEN
            v_changes := v_changes || jsonb_build_object('commissioning_date', jsonb_build_object('old', v_old.commissioning_date, 'new', v_new.commissioning_date));
        END IF;
        IF v_new.expected_lifespan_value IS DISTINCT FROM v_old.expected_lifespan_value
           OR v_new.lifespan_unit IS DISTINCT FROM v_old.lifespan_unit THEN
            v_changes := v_changes || jsonb_build_object('lifespan', jsonb_build_object(
                'old', jsonb_build_object('value', v_old.expected_lifespan_value, 'unit', v_old.lifespan_unit),
                'new', jsonb_build_object('value', v_new.expected_lifespan_value, 'unit', v_new.lifespan_unit)));
        END IF;
        IF v_new.responsible_user_id IS DISTINCT FROM v_old.responsible_user_id THEN
            v_changes := v_changes || jsonb_build_object('responsible_user_id', jsonb_build_object('old', v_old.responsible_user_id, 'new', v_new.responsible_user_id));
        END IF;
        IF v_new.notes IS DISTINCT FROM v_old.notes THEN
            v_changes := v_changes || jsonb_build_object('notes', jsonb_build_object('old', v_old.notes, 'new', v_new.notes));
        END IF;
        IF v_new.brand IS DISTINCT FROM v_old.brand THEN
            v_changes := v_changes || jsonb_build_object('brand', jsonb_build_object('old', v_old.brand, 'new', v_new.brand));
        END IF;
        IF v_new.capacity IS DISTINCT FROM v_old.capacity THEN
            v_changes := v_changes || jsonb_build_object('capacity', jsonb_build_object('old', v_old.capacity, 'new', v_new.capacity));
        END IF;
        IF v_new.serial_number IS DISTINCT FROM v_old.serial_number THEN
            v_changes := v_changes || jsonb_build_object('serial_number', jsonb_build_object('old', v_old.serial_number, 'new', v_new.serial_number));
        END IF;

        IF v_changes = '{}'::jsonb THEN
            RETURN COALESCE(NEW, OLD);
        END IF;

        IF v_new.life_stage IS DISTINCT FROM v_old.life_stage
           OR v_new.operational_status IS DISTINCT FROM v_old.operational_status THEN
            v_action := 'state_change';
        ELSE
            v_action := 'update';
        END IF;
        v_label := 'Activo ' || v_new.code;
    END IF;

    PERFORM public.fn_audit_row('assets', 'asset', v_action,
        COALESCE(NEW.id, OLD.id), v_label, v_changes, v_reason);
    RETURN COALESCE(NEW, OLD);
END;
$$;
