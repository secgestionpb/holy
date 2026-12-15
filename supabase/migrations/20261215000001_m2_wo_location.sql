-- Migración — M2: OTs sin activo, sólo ubicación
-- (Decisión de sesión 2026-12-15: "asignar OT a una ubicación" = OT que NO
--  tiene activo pero SÍ ubicación — patrón espejo de damage_reports
--  dr_asset_or_location. Nunca ambas fuentes a la vez: con activo la
--  ubicación se HEREDA del activo; sin activo la ubicación es la de la OT.)
--
-- Reglas:
--   · work_orders.asset_id pasa a NULLABLE + location_id (nueva columna).
--   · CHECK XOR: exactamente una de las dos (asset_id / location_id).
--   · Sin activo → sólo wo_type='corrective', sin componente, sin origen
--     'preventive' y sin garantía al cierre (warranties.asset_id NOT NULL).
--   · v2_work_orders expone location_id/location_path = COALESCE(ubicación
--     del activo, ubicación propia) → filtros V2.1 sin cambios.
--   · KPI cost_per_location suma también las OTs sin activo.
--   · Objetos redefinidos abajo: copias literales de sus últimas versiones
--     (fn_wo_guard ← 20261010000004 · m2_create_wo ← 20261022000000 ·
--      m2_close_wo ← 20261010000005 · v2_work_orders ← 20261010000001 ·
--      kpi_operativos ← 20261013000008) con sólo los cambios listados.

-- ============ 1. Esquema: asset_id nullable + location_id + CHECK XOR ============
ALTER TABLE work_orders
    ALTER COLUMN asset_id DROP NOT NULL;

ALTER TABLE work_orders
    ADD COLUMN IF NOT EXISTS location_id UUID NULL REFERENCES locations(id);

-- (mismo patrón que damage_reports.dr_asset_or_location)
ALTER TABLE work_orders DROP CONSTRAINT IF EXISTS wo_asset_or_location;
ALTER TABLE work_orders ADD CONSTRAINT wo_asset_or_location
    CHECK ((asset_id IS NOT NULL) <> (location_id IS NOT NULL));

CREATE INDEX IF NOT EXISTS idx_wo_location ON work_orders (location_id)
    WHERE location_id IS NOT NULL;

-- ============ 2. fn_wo_guard — location_id como columna protegida ============
-- (copia literal de 20261010000004:7-85 + location_id: sólo Mantenimiento
--  la cambia, igual que asset_id)
CREATE OR REPLACE FUNCTION public.fn_wo_guard() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF current_setting('app.wo_rpc', TRUE) = '1' THEN
        RETURN NEW;
    END IF;

    -- Columnas protegidas para roles distintos de Mantenimiento
    -- (Técnico asignado: description, priority, status, started_at, finished_at)
    IF NOT public.has_role('mantenimiento') THEN
        IF NEW.wo_number     IS DISTINCT FROM OLD.wo_number
        OR NEW.asset_id      IS DISTINCT FROM OLD.asset_id
        OR NEW.location_id   IS DISTINCT FROM OLD.location_id
        OR NEW.component_id  IS DISTINCT FROM OLD.component_id
        OR NEW.wo_type       IS DISTINCT FROM OLD.wo_type
        OR NEW.origin        IS DISTINCT FROM OLD.origin
        OR NEW.damage_report_id IS DISTINCT FROM OLD.damage_report_id
        OR NEW.plan_id       IS DISTINCT FROM OLD.plan_id
        OR NEW.external_ref  IS DISTINCT FROM OLD.external_ref
        OR NEW.reported_by   IS DISTINCT FROM OLD.reported_by
        OR NEW.reported_at   IS DISTINCT FROM OLD.reported_at
        OR NEW.scheduled_at  IS DISTINCT FROM OLD.scheduled_at
        OR NEW.assigned_at   IS DISTINCT FROM OLD.assigned_at
        OR NEW.closed_at     IS DISTINCT FROM OLD.closed_at
        OR NEW.closed_by     IS DISTINCT FROM OLD.closed_by
        OR NEW.affects_sale  IS DISTINCT FROM OLD.affects_sale
        OR NEW.executed_by_type IS DISTINCT FROM OLD.executed_by_type
        OR NEW.provider_id   IS DISTINCT FROM OLD.provider_id
        OR NEW.external_cost IS DISTINCT FROM OLD.external_cost
        OR NEW.generates_warranty IS DISTINCT FROM OLD.generates_warranty
        OR NEW.reassigned    IS DISTINCT FROM OLD.reassigned
        OR NEW.diagnosis     IS DISTINCT FROM OLD.diagnosis
        OR NEW.solution      IS DISTINCT FROM OLD.solution
        OR NEW.created_at    IS DISTINCT FROM OLD.created_at THEN
            RAISE EXCEPTION 'Sin permiso para modificar este campo';
        END IF;
    END IF;

    IF NEW.status IS DISTINCT FROM OLD.status THEN
        -- Estados terminales: solo la reapertura formal (RPC m2_reopen_wo)
        IF OLD.status IN ('closed', 'cancelled') THEN
            RAISE EXCEPTION 'Use la reapertura formal (motivo obligatorio) para modificar una OT %', OLD.status;
        END IF;
        -- Rol por destino
        IF NEW.status = 'cancelled' AND NOT public.has_role('mantenimiento') THEN
            RAISE EXCEPTION 'Solo Mantenimiento cancela OTs';
        END IF;
        IF NEW.status = 'closed' AND NOT public.has_role('mantenimiento') THEN
            RAISE EXCEPTION 'Solo Mantenimiento cierra OTs';
        END IF;
        IF NEW.status NOT IN ('closed', 'cancelled')
           AND NOT (public.has_role('mantenimiento') OR public.is_assigned_wo(OLD.id)) THEN
            RAISE EXCEPTION 'Debe estar asignado a la OT para cambiar su estado';
        END IF;
        -- Mapa de transiciones (F2.3–F2.8 / lifecycle BD/work_orders.md)
        IF NOT (
               (OLD.status = 'open'          AND NEW.status IN ('assigned','in_progress','waiting_parts','completed','cancelled'))
            OR (OLD.status = 'assigned'      AND NEW.status IN ('open','in_progress','waiting_parts','completed','cancelled'))
            OR (OLD.status = 'in_progress'   AND NEW.status IN ('waiting_parts','completed','cancelled'))
            OR (OLD.status = 'waiting_parts' AND NEW.status IN ('in_progress','completed','cancelled'))
            OR (OLD.status = 'completed'     AND NEW.status IN ('closed','in_progress'))
        ) THEN
            RAISE EXCEPTION 'Transición de estado no válida (% → %)', OLD.status, NEW.status;
        END IF;

        -- Marcas de tiempo derivadas (después de validar la transición; solo
        -- en actualizaciones directas, nunca en caminos RPC)
        IF NEW.status IN ('in_progress', 'completed') AND NEW.started_at IS NULL THEN
            NEW.started_at := now();
        END IF;
        IF NEW.status = 'completed' THEN
            NEW.finished_at := COALESCE(NEW.finished_at, now());
        ELSIF NEW.status = 'in_progress' THEN
            NEW.finished_at := NULL;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;


-- ============ 3. m2_create_wo - acepta ubicacion cuando no hay activo ============
-- (copia literal de 20261022000000:133-249 + p_location_id + reglas sin activo)
CREATE OR REPLACE FUNCTION public.m2_create_wo(
    p_asset_id         UUID,
    p_description      TEXT,
    p_component_id     UUID DEFAULT NULL,
    p_wo_type          TEXT DEFAULT 'corrective',
    p_priority         TEXT DEFAULT 'normal',
    p_origin           TEXT DEFAULT 'manual',
    p_damage_report_id UUID DEFAULT NULL,
    p_external_ref     TEXT DEFAULT NULL,
    p_reported_by      UUID DEFAULT NULL,
    p_scheduled_at     TIMESTAMPTZ DEFAULT NULL,
    p_affects_sale     BOOLEAN DEFAULT FALSE,
    p_executed_by_type TEXT DEFAULT 'internal',
    p_provider_id      UUID DEFAULT NULL,
    p_external_cost    NUMERIC DEFAULT NULL,
    p_technicians      UUID[] DEFAULT NULL,
    p_location_id      UUID DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_id     UUID;
    v_number TEXT;
    v_status TEXT;
    v_dr     RECORD;
BEGIN
    IF auth.uid() IS NOT NULL AND NOT public.has_role('mantenimiento') THEN
        RAISE EXCEPTION 'Requiere rol Mantenimiento';
    END IF;
    IF NULLIF(trim(COALESCE(p_description, '')), '') IS NULL THEN
        RAISE EXCEPTION 'La descripción es obligatoria';
    END IF;
    IF p_wo_type NOT IN ('corrective', 'preventive', 'inspection') THEN
        RAISE EXCEPTION 'Tipo de OT inválido';
    END IF;
    IF p_priority NOT IN ('urgent', 'normal', 'low') THEN
        RAISE EXCEPTION 'Prioridad inválida';
    END IF;
    IF p_origin NOT IN ('manual', 'damage_report', 'preventive', 'external_app') THEN
        RAISE EXCEPTION 'Origen inválido';
    END IF;
    IF p_executed_by_type NOT IN ('internal', 'external') THEN
        RAISE EXCEPTION 'Ejecución inválida';
    END IF;

    -- ===== OTs sin activo, sólo ubicación (Decisión de sesión 2026-12-15) =====
    -- XOR: exactamente una fuente de verdad — con activo la ubicación se
    -- hereda del activo; sin activo la ubicación es la de la OT.
    IF (p_asset_id IS NULL) = (p_location_id IS NULL) THEN
        RAISE EXCEPTION 'La OT debe tener activo o ubicación (exactamente uno de los dos)';
    END IF;
    IF p_asset_id IS NULL THEN
        IF p_wo_type <> 'corrective' THEN
            RAISE EXCEPTION 'Sin activo sólo se permiten OTs correctivas';
        END IF;
        IF p_component_id IS NOT NULL THEN
            RAISE EXCEPTION 'Sin activo no puede haber componente';
        END IF;
        IF p_origin = 'preventive' THEN
            RAISE EXCEPTION 'Sin activo no puede haber origen preventivo';
        END IF;
    END IF;
    IF p_location_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM locations WHERE id = p_location_id
    ) THEN
        RAISE EXCEPTION 'Ubicación inexistente';
    END IF;

    IF p_asset_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM assets WHERE id = p_asset_id) THEN
        RAISE EXCEPTION 'Activo inexistente';
    END IF;
    IF p_component_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM assets WHERE id = p_component_id AND parent_id = p_asset_id
    ) THEN
        RAISE EXCEPTION 'El componente no pertenece al activo seleccionado';
    END IF;

    IF p_executed_by_type = 'external' AND p_provider_id IS NULL THEN
        RAISE EXCEPTION 'El proveedor es obligatorio cuando la ejecución es externa';
    END IF;
    IF p_provider_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM providers WHERE id = p_provider_id AND is_active
    ) THEN
        RAISE EXCEPTION 'Proveedor inexistente o inactivo';
    END IF;

    -- Conversión desde bandeja (F2.2): hereda activo/componente y valida revisión.
    -- Si el reporte NO tiene activo (solo ubicación), el técnico lo elige en el
    -- formulario de OT: solo se exige coherencia cuando el reporte lo trae.
    IF p_damage_report_id IS NOT NULL THEN
        SELECT * INTO v_dr FROM damage_reports WHERE id = p_damage_report_id;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Reporte de daño inexistente';
        END IF;
        IF v_dr.status <> 'pending_review' THEN
            RAISE EXCEPTION 'El reporte ya fue revisado';
        END IF;
        IF v_dr.asset_id IS NOT NULL
           AND (v_dr.asset_id <> p_asset_id
                OR v_dr.component_id IS DISTINCT FROM p_component_id) THEN
            RAISE EXCEPTION 'El reporte corresponde a otro activo/componente';
        END IF;
        -- Reporte CON activo → la OT debe heredarlo (XOR: no puede ir en
        -- modo ubicación aunque el front ya lo fuerce)
        IF v_dr.asset_id IS NOT NULL AND p_asset_id IS NULL THEN
            RAISE EXCEPTION 'El reporte trae activo: la OT debe heredarlo';
        END IF;
        IF p_origin <> 'damage_report' THEN
            RAISE EXCEPTION 'Una OT desde reporte debe usar origen "damage_report"';
        END IF;
    END IF;

    PERFORM public.m2_validate_technicians(p_technicians);

    v_status := CASE WHEN coalesce(array_length(p_technicians, 1), 0) > 0
                     THEN 'assigned' ELSE 'open' END;
    v_number := 'OT-' || lpad(nextval('work_orders_number_seq')::TEXT, 4, '0');

    INSERT INTO work_orders (
        wo_number, asset_id, location_id, component_id, wo_type, priority, description, origin,
        damage_report_id, external_ref, reported_by, status, scheduled_at,
        assigned_at, affects_sale, executed_by_type, provider_id, external_cost
    ) VALUES (
        v_number, p_asset_id, p_location_id, p_component_id, p_wo_type, p_priority, p_description, p_origin,
        p_damage_report_id, p_external_ref, COALESCE(p_reported_by, auth.uid()),
        v_status, p_scheduled_at,
        CASE WHEN v_status = 'assigned' THEN now() ELSE NULL END,
        COALESCE(p_affects_sale, FALSE), p_executed_by_type, p_provider_id, p_external_cost
    ) RETURNING id INTO v_id;

    IF coalesce(array_length(p_technicians, 1), 0) > 0 THEN
        INSERT INTO wo_technicians (wo_id, user_id, assigned_by)
        SELECT v_id, u, auth.uid() FROM unnest(p_technicians) AS u;
    END IF;

    IF p_damage_report_id IS NOT NULL THEN
        UPDATE damage_reports
        SET status = 'converted', reviewed_by = auth.uid(), reviewed_at = now()
        WHERE id = p_damage_report_id;
    END IF;

    RETURN jsonb_build_object('id', v_id, 'wo_number', v_number, 'status', v_status);
END;
$$;

REVOKE ALL ON FUNCTION public.m2_create_wo(UUID, TEXT, UUID, TEXT, TEXT, TEXT, UUID, TEXT, UUID, TIMESTAMPTZ, BOOLEAN, TEXT, UUID, NUMERIC, UUID[], UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.m2_create_wo(UUID, TEXT, UUID, TEXT, TEXT, TEXT, UUID, TEXT, UUID, TIMESTAMPTZ, BOOLEAN, TEXT, UUID, NUMERIC, UUID[], UUID) TO authenticated, service_role;


-- ============ 4. m2_close_wo - sin garantia si la OT no tiene activo ============
-- (copia literal de 20261010000005:38-210 + guard; warranties.asset_id NOT NULL)
CREATE OR REPLACE FUNCTION public.m2_close_wo(
    p_wo_id            UUID,
    p_diagnosis        TEXT,
    p_solution         TEXT,
    p_actor            UUID DEFAULT NULL,
    p_executed_by_type TEXT DEFAULT NULL,
    p_provider_id      UUID DEFAULT NULL,
    p_external_cost    NUMERIC DEFAULT NULL,
    p_affects_sale     BOOLEAN DEFAULT NULL,
    p_generates_warranty BOOLEAN DEFAULT NULL,
    p_warranty         JSONB DEFAULT NULL,
    p_warranty_document_path TEXT DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_actor     UUID := COALESCE(p_actor, auth.uid());
    v_wo        work_orders%ROWTYPE;
    v_exec      TEXT;
    v_provider  UUID;
    v_cost      NUMERIC;
    v_warranty_id UUID := NULL;
    v_w_start   DATE;
    v_w_end     DATE;
    v_w_cover   TEXT;
    v_w_prov    UUID;
    v_w_prov_name TEXT;
    v_w_notes   TEXT;
    v_w_doc     TEXT;
    v_label     TEXT;
BEGIN
    IF v_actor IS NULL THEN
        RAISE EXCEPTION 'Se requiere el usuario que ejecuta el cierre';
    END IF;
    IF auth.uid() IS NOT NULL AND NOT public.has_role('mantenimiento') THEN
        RAISE EXCEPTION 'Requiere rol Mantenimiento';
    END IF;
    IF p_generates_warranty IS NULL THEN
        RAISE EXCEPTION 'Debe responder genera_o_extiende_garantia (Sí/No)';
    END IF;
    IF NULLIF(trim(COALESCE(p_diagnosis, '')), '') IS NULL
       OR NULLIF(trim(COALESCE(p_solution, '')), '') IS NULL THEN
        RAISE EXCEPTION 'Diagnóstico y solución son obligatorios al cierre';
    END IF;

    SELECT * INTO v_wo FROM work_orders WHERE id = p_wo_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'OT inexistente';
    END IF;
    IF v_wo.status IN ('closed', 'cancelled') THEN
        RAISE EXCEPTION 'La OT ya está en estado %', v_wo.status;
    END IF;

    v_exec     := COALESCE(p_executed_by_type, v_wo.executed_by_type);
    v_provider := COALESCE(p_provider_id, v_wo.provider_id);
    v_cost     := COALESCE(p_external_cost, v_wo.external_cost);
    IF v_exec NOT IN ('internal', 'external') THEN
        RAISE EXCEPTION 'Ejecución inválida';
    END IF;
    IF v_exec = 'external' THEN
        IF v_provider IS NULL THEN
            RAISE EXCEPTION 'El proveedor es obligatorio al cerrar una OT externa';
        END IF;
        IF v_cost IS NULL THEN
            RAISE EXCEPTION 'El costo del servicio externo es obligatorio al cierre';
        END IF;
    END IF;

    -- Checklist: todos los ítems resueltos (si la OT tiene — preventivas M3)
    IF EXISTS (
        SELECT 1 FROM wo_checklist_entries
        WHERE wo_id = p_wo_id AND status = 'pending'
    ) THEN
        RAISE EXCEPTION 'Hay ítems de checklist pendientes';
    END IF;

    -- OTs sin activo no generan garantía (warranties.asset_id NOT NULL —
    -- Decisión de sesión 2026-12-15: la OT se cierra sin garantía)
    IF p_generates_warranty AND v_wo.asset_id IS NULL THEN
        RAISE EXCEPTION 'Las OT sin activo no pueden generar garantía';
    END IF;

    -- Garantía: sub-formulario V1.5 obligatorio si la respuesta es Sí
    IF p_generates_warranty THEN
        IF p_warranty IS NULL
           OR NULLIF(p_warranty->>'start_date', '') IS NULL
           OR NULLIF(p_warranty->>'end_date', '') IS NULL
           OR NULLIF(p_warranty->>'coverage', '') IS NULL THEN
            RAISE EXCEPTION 'Datos de garantía incompletos (fechas y cobertura son obligatorios)';
        END IF;
        v_w_start := (p_warranty->>'start_date')::DATE;
        v_w_end   := (p_warranty->>'end_date')::DATE;
        v_w_cover := p_warranty->>'coverage';
        IF v_w_cover NOT IN ('parts', 'labor', 'both') THEN
            RAISE EXCEPTION 'Cobertura de garantía inválida';
        END IF;
        IF v_w_end < v_w_start THEN
            RAISE EXCEPTION 'La fecha final debe ser mayor o igual a la inicial';
        END IF;
        v_w_prov      := COALESCE(NULLIF(p_warranty->>'provider_id', '')::UUID, v_provider);
        v_w_prov_name := COALESCE(NULLIF(p_warranty->>'provider_name', ''),
            (SELECT name FROM providers WHERE id = v_w_prov));
        v_w_notes := p_warranty->>'notes';
        v_w_doc   := COALESCE(p_warranty_document_path, NULLIF(p_warranty->>'document_path', ''));
    END IF;

    SELECT 'OT ' || v_wo.wo_number INTO v_label;

    PERFORM set_config('app.wo_rpc', '1', TRUE);
    PERFORM set_config('app.actor_user_id', v_actor::TEXT, TRUE);

    UPDATE work_orders
    SET status = 'closed', closed_at = now(), closed_by = v_actor,
        finished_at = COALESCE(finished_at, now()),
        diagnosis = p_diagnosis, solution = p_solution,
        executed_by_type = v_exec, provider_id = v_provider, external_cost = v_cost,
        affects_sale = COALESCE(p_affects_sale, affects_sale),
        generates_warranty = p_generates_warranty
    WHERE id = p_wo_id;

    -- Garantía create-or-edit (origin_wo_id UNIQUE — nunca duplicar; F1.5/M1)
    IF p_generates_warranty THEN
        SELECT id INTO v_warranty_id FROM warranties WHERE origin_wo_id = p_wo_id;
        IF v_warranty_id IS NOT NULL THEN
            UPDATE warranties
            SET start_date = v_w_start, end_date = v_w_end, coverage = v_w_cover,
                provider_id = v_w_prov, provider_name = v_w_prov_name,
                notes = v_w_notes, document_path = v_w_doc,
                status = CASE WHEN v_w_end >= CURRENT_DATE THEN 'active' ELSE 'expired' END
            WHERE id = v_warranty_id;
        ELSE
            INSERT INTO warranties (
                asset_id, warranty_type, provider_id, provider_name,
                start_date, end_date, coverage, notes, document_path,
                origin_wo_id, created_by
            ) VALUES (
                v_wo.asset_id, 'repair', v_w_prov, v_w_prov_name,
                v_w_start, v_w_end, v_w_cover, v_w_notes, v_w_doc,
                p_wo_id, v_actor
            ) RETURNING id INTO v_warranty_id;
        END IF;
    END IF;

    -- Evento 1 al cierre (dedup distinto al alta)
    IF COALESCE(p_affects_sale, v_wo.affects_sale) THEN
        PERFORM public.fn_notify(1::SMALLINT, 'work_order', p_wo_id,
            'wo-close:' || p_wo_id,
            jsonb_build_object('wo_number', v_wo.wo_number, 'stage', 'close'));
    END IF;

    -- Contador de uso: +1 por OT cerrada si el activo lo usa (decisión de sesión)
    UPDATE assets
    SET usage_counter = coalesce(usage_counter, 0) + 1
    WHERE id = v_wo.asset_id AND has_usage_counter IS TRUE;

    -- Snapshot de cierre (M2.1: respuesta de garantía queda en auditoría)
    PERFORM public.fn_audit_row('work_orders', 'work_order', 'close',
        p_wo_id, v_label,
        jsonb_build_object(
            'generates_warranty', jsonb_build_object('old', v_wo.generates_warranty, 'new', p_generates_warranty),
            'warranty_id', jsonb_build_object('old', NULL, 'new', v_warranty_id),
            'executed_by_type', jsonb_build_object('old', v_wo.executed_by_type, 'new', v_exec),
            'provider_id', jsonb_build_object('old', v_wo.provider_id, 'new', v_provider),
            'external_cost', jsonb_build_object('old', v_wo.external_cost, 'new', v_cost)),
        NULL);

    PERFORM set_config('app.actor_user_id', '', TRUE);
    PERFORM set_config('app.wo_rpc', '', TRUE);

    RETURN jsonb_build_object(
        'wo_number', v_wo.wo_number,
        'closed_at', now(),
        'generates_warranty', p_generates_warranty,
        'warranty_id', v_warranty_id
    );
END;
$$;

REVOKE ALL ON FUNCTION public.m2_close_wo(UUID, TEXT, TEXT, UUID, TEXT, UUID, NUMERIC, BOOLEAN, BOOLEAN, JSONB, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.m2_close_wo(UUID, TEXT, TEXT, UUID, TEXT, UUID, NUMERIC, BOOLEAN, BOOLEAN, JSONB, TEXT) TO authenticated, service_role;


-- ============ 5. v2_work_orders - ubicacion COALESCE(activo, propia) ============
-- (copia literal de 20261010000001:1173-1226 + location_id/location_path efectivos)
CREATE OR REPLACE VIEW public.v2_work_orders WITH (security_invoker = true) AS
WITH RECURSIVE loc_path AS (
    SELECT id, name::TEXT AS path FROM locations WHERE parent_id IS NULL
    UNION ALL
    SELECT c.id, p.path || ' / ' || c.name
    FROM locations c JOIN loc_path p ON c.parent_id = p.id
),
asset_loc AS (
    SELECT a.id AS asset_id, lp.path
    FROM assets a LEFT JOIN loc_path lp ON lp.id = a.location_id
),
wo_techs AS (
    SELECT wo_id,
           string_agg(u.full_name, ', ' ORDER BY wt.assigned_at) AS tech_names,
           count(*) AS tech_count
    FROM wo_technicians wt
    JOIN users u ON u.id = wt.user_id
    WHERE wt.removed_at IS NULL
    GROUP BY wo_id
)
SELECT
    wo.id, wo.wo_number, wo.asset_id, wo.component_id, wo.wo_type, wo.priority,
    wo.description, wo.origin, wo.damage_report_id,
    public.m2_dr_ref(wo.damage_report_id) AS damage_report_ref,
    wo.plan_id, wo.external_ref, wo.reported_by, wo.reported_at, wo.status,
    wo.scheduled_at, wo.assigned_at, wo.started_at, wo.finished_at,
    wo.closed_at, wo.closed_by, wo.affects_sale, wo.executed_by_type,
    wo.provider_id, public.m2_provider_name(wo.provider_id) AS provider_name,
    wo.external_cost, wo.generates_warranty, wo.reassigned,
    wo.diagnosis, wo.solution, wo.created_at, wo.updated_at,
    a.code AS asset_code, a.name AS asset_name,
    COALESCE(a.location_id, wo.location_id) AS location_id,
    c2.code AS component_code, c2.name AS component_name,
    COALESCE(al.path, wl.path) AS location_path,
    c.name AS category_name,
    rb.full_name AS reported_by_name,
    cb.full_name AS closed_by_name,
    t.tech_names, t.tech_count,
    COALESCE(d.report_count, 0) > 1 AS multi_open
FROM work_orders wo
LEFT JOIN assets a   ON a.id = wo.asset_id
LEFT JOIN assets c2  ON c2.id = wo.component_id
LEFT JOIN asset_loc al ON al.asset_id = wo.asset_id
LEFT JOIN loc_path wl  ON wl.id = wo.location_id
LEFT JOIN categories c ON c.id = a.category_id
LEFT JOIN users rb   ON rb.id = wo.reported_by
LEFT JOIN users cb   ON cb.id = wo.closed_by
LEFT JOIN wo_techs t ON t.wo_id = wo.id
LEFT JOIN LATERAL (
    SELECT count(*) AS report_count
    FROM work_orders w2
    WHERE ((w2.asset_id IS NOT NULL AND w2.asset_id = wo.asset_id)
        OR (wo.asset_id IS NULL AND w2.location_id IS NOT NULL
            AND w2.location_id = wo.location_id))
      AND w2.status NOT IN ('closed', 'cancelled')
) AS d ON TRUE;

GRANT SELECT ON public.v2_work_orders TO authenticated, service_role;


-- ============ 6. kpi_operativos - cost_per_location incluye OTs sin activo ============
-- (copia literal de 20261013000008:51-282; solo cambia el bloque de costos)
CREATE OR REPLACE FUNCTION public.kpi_operativos(p_from DATE, p_to DATE)
RETURNS JSONB
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
    v_result JSONB := '{}'::jsonb;
    v_rate   NUMERIC;
BEGIN
    SELECT COALESCE((SELECT value::NUMERIC FROM system_parameters WHERE key = 'labor_hourly_rate'), 0)
    INTO v_rate;

    -- mttr (horas): AVG(closed_at − reported_at) de correctivas CERRADAS en período
    v_result := v_result || jsonb_build_object('mttr', jsonb_build_object(
        'value', COALESCE((
            SELECT ROUND(AVG(EXTRACT(EPOCH FROM (wo.closed_at - wo.reported_at)) / 3600), 1)
            FROM work_orders wo
            WHERE wo.wo_type = 'corrective' AND wo.status = 'closed'
              AND wo.closed_at >= p_from AND wo.closed_at < (p_to + 1)
        ), 0),
        'unit', 'h'
    ));

    -- mtbf (días): AVG de días entre correctivas consecutivas del MISMO activo
    v_result := v_result || jsonb_build_object('mtbf', jsonb_build_object(
        'value', COALESCE((
            SELECT ROUND(AVG(EXTRACT(EPOCH FROM gap) / 86400), 1)
            FROM (
                SELECT reported_at - LAG(reported_at) OVER (PARTITION BY asset_id ORDER BY reported_at) AS gap
                FROM work_orders
                WHERE wo_type = 'corrective' AND reported_at < (p_to + 1)
                  AND asset_id IS NOT NULL
            ) g
            WHERE gap IS NOT NULL
        ), 0),
        'unit', 'd'
    ));

    -- pm_on_time_pct: preventivas cerradas a tiempo / generadas en período
    v_result := v_result || jsonb_build_object('pm_on_time_pct', (
        SELECT jsonb_build_object(
            'value', CASE WHEN COUNT(*) = 0 THEN 0
                     ELSE ROUND(100.0 * COUNT(*) FILTER (
                        WHERE wo.closed_at IS NOT NULL
                          AND wo.closed_at <= (COALESCE(wo.scheduled_at, wo.reported_at) + COALESCE(mp.grace_days, 0) * INTERVAL '1 day')
                     ) / COUNT(*), 1) END,
            'total', COUNT(*),
            'on_time', COUNT(*) FILTER (
                WHERE wo.closed_at IS NOT NULL
                  AND wo.closed_at <= (COALESCE(wo.scheduled_at, wo.reported_at) + COALESCE(mp.grace_days, 0) * INTERVAL '1 day')
            ),
            'unit', '%'
        )
        FROM work_orders wo
        LEFT JOIN maintenance_plans mp ON mp.id = wo.plan_id
        WHERE wo.wo_type = 'preventive' AND wo.reported_at >= p_from AND wo.reported_at < (p_to + 1)
          AND wo.status <> 'cancelled'
    ));

    -- overdue_pms (snapshot): preventivas con vencimiento+gracia superado, status ≠ cerrada/cancelada
    v_result := v_result || jsonb_build_object('overdue_pms', (
        SELECT jsonb_build_object(
            'value', COUNT(*),
            'snapshot', true,
            'rows', COALESCE(jsonb_agg(jsonb_build_object(
                'id', wo.id, 'wo_number', wo.wo_number, 'asset_name', a.name,
                'scheduled_at', to_char(wo.scheduled_at, 'YYYY-MM-DD')
            ) ORDER BY wo.scheduled_at), '[]'::jsonb)
        )
        FROM work_orders wo
        JOIN assets a ON a.id = wo.asset_id
        LEFT JOIN maintenance_plans mp ON mp.id = wo.plan_id
        WHERE wo.wo_type = 'preventive'
          AND wo.status NOT IN ('closed', 'cancelled')
          AND wo.scheduled_at IS NOT NULL
          AND (wo.scheduled_at + COALESCE(mp.grace_days, 0) * INTERVAL '1 day') < CURRENT_DATE
    ));

    -- avg_response_time (horas): AVG(assigned_at − reported_at) por OT
    v_result := v_result || jsonb_build_object('avg_response_time', jsonb_build_object(
        'value', COALESCE((
            SELECT ROUND(AVG(EXTRACT(EPOCH FROM (assigned_at - reported_at)) / 3600), 1)
            FROM work_orders
            WHERE assigned_at IS NOT NULL AND reported_at >= p_from AND reported_at < (p_to + 1)
        ), 0),
        'unit', 'h'
    ));

    -- Costos: CTE base de OTs cerradas en período con mano de obra + repuestos + externo
    v_result := v_result || (
        WITH wo_costs AS (
            SELECT wo.id, wo.asset_id,
                   COALESCE(a.location_id, wo.location_id) AS location_id,
                   COALESCE(wo.external_cost, 0) AS external_cost,
                   COALESCE((
                       SELECT SUM(wt.hours_worked * COALESCE(u.hourly_rate, v_rate))
                       FROM wo_technicians wt
                       JOIN users u ON u.id = wt.user_id
                       WHERE wt.wo_id = wo.id
                   ), 0) AS labor,
                   COALESCE((
                       SELECT SUM(CASE sm.type WHEN 'salida_ot' THEN sm.line_total
                                               WHEN 'devolucion' THEN -sm.line_total
                                               ELSE 0 END)
                       FROM stock_movements sm
                       WHERE sm.wo_id = wo.id
                   ), 0) AS parts
            FROM work_orders wo
            LEFT JOIN assets a ON a.id = wo.asset_id
            WHERE wo.status = 'closed'
              AND wo.closed_at >= p_from AND wo.closed_at < (p_to + 1)
        ),
        by_asset AS (
            SELECT a.id AS asset_id, a.code, a.name, a.category_id, a.location_id,
                   SUM(c.labor) AS labor, SUM(c.parts) AS parts,
                   SUM(c.external_cost) AS external,
                   SUM(c.labor + c.parts + c.external_cost) AS total
            FROM wo_costs c
            JOIN assets a ON a.id = c.asset_id
            GROUP BY a.id, a.code, a.name, a.category_id, a.location_id
        ),
        -- OTs sin activo: sus costos sólo se atribuyen a su ubicación propia
        -- (Decisión de sesión 2026-12-15); cost_per_asset/category siguen
        -- siendo sólo de OTs con activo
        by_loc AS (
            SELECT c.location_id,
                   SUM(c.labor) AS labor, SUM(c.parts) AS parts,
                   SUM(c.external_cost) AS external,
                   SUM(c.labor + c.parts + c.external_cost) AS total
            FROM wo_costs c
            GROUP BY c.location_id
        )
        SELECT jsonb_build_object(
            'cost_per_asset', jsonb_build_object(
                'value', COALESCE((SELECT ROUND(SUM(total), 2) FROM by_asset), 0),
                'unit', 'cur',
                'rows', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                    'asset_id', asset_id, 'code', code, 'name', name,
                    'labor', ROUND(labor, 2), 'parts', ROUND(parts, 2),
                    'external', ROUND(external, 2), 'total', ROUND(total, 2)
                ) ORDER BY total DESC) FROM by_asset), '[]'::jsonb)
            ),
            'cost_per_category', jsonb_build_object(
                'value', COALESCE((SELECT ROUND(SUM(total), 2) FROM by_asset), 0),
                'unit', 'cur',
                'rows', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                    'category_id', x.category_id, 'name', COALESCE(x.name, 'Sin categoría'),
                    'total', x.total
                ) ORDER BY x.total DESC)
                FROM (
                    SELECT b.category_id, cat.name, ROUND(SUM(b.total), 2) AS total
                    FROM by_asset b LEFT JOIN categories cat ON cat.id = b.category_id
                    GROUP BY b.category_id, cat.name
                ) x), '[]'::jsonb)
            ),
            'cost_per_location', jsonb_build_object(
                'value', COALESCE((SELECT ROUND(SUM(total), 2) FROM by_loc), 0),
                'unit', 'cur',
                'rows', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                    'location_id', x.location_id, 'name', COALESCE(x.name, 'Sin ubicación'),
                    'total', x.total
                ) ORDER BY x.total DESC)
                FROM (
                    SELECT b.location_id, loc.name, ROUND(SUM(b.total), 2) AS total
                    FROM by_loc b LEFT JOIN locations loc ON loc.id = b.location_id
                    GROUP BY b.location_id, loc.name
                ) x), '[]'::jsonb)
            )
        )
    );

    -- failure_ranking: COUNT de correctivas por activo DESC
    v_result := v_result || jsonb_build_object('failure_ranking', jsonb_build_object(
        'rows', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'asset_id', r.asset_id, 'code', a.code, 'name', a.name, 'count', r.cnt
            ) ORDER BY r.cnt DESC)
            FROM (
                SELECT wo.asset_id, COUNT(*) AS cnt
                FROM work_orders wo
                WHERE wo.wo_type = 'corrective' AND wo.reported_at >= p_from AND wo.reported_at < (p_to + 1)
                  AND wo.asset_id IS NOT NULL
                GROUP BY wo.asset_id
            ) r
            JOIN assets a ON a.id = r.asset_id
        ), '[]'::jsonb)
    ));

    -- ots_by_origin: GROUP BY work_orders.origin
    v_result := v_result || jsonb_build_object('ots_by_origin', jsonb_build_object(
        'rows', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('origin', origin, 'count', cnt) ORDER BY cnt DESC)
            FROM (
                SELECT origin, COUNT(*) AS cnt
                FROM work_orders
                WHERE reported_at >= p_from AND reported_at < (p_to + 1)
                GROUP BY origin
            ) o
        ), '[]'::jsonb)
    ));

    -- reassigned_ots: COUNT de cambios del flag reassigned en audit_log (M2: action
    -- 'update'/'state_change' con changes.reassigned.new = true) + detalle
    v_result := v_result || jsonb_build_object('reassigned_ots', (
        SELECT jsonb_build_object(
            'value', COUNT(*),
            'rows', COALESCE(jsonb_agg(jsonb_build_object(
                'entity_id', al.entity_id, 'label', al.entity_label,
                'created_at', to_char(al.created_at, 'YYYY-MM-DD HH24:MI')
            ) ORDER BY al.created_at DESC), '[]'::jsonb)
        )
        FROM audit_log al
        WHERE al.module = 'work_orders' AND al.entity_type = 'work_order'
          AND al.created_at >= p_from AND al.created_at < (p_to + 1)
          AND al.changes ? 'reassigned'
          AND (al.changes->'reassigned'->>'new')::boolean = true
    ));

    -- technician_performance: OTs cerradas, tiempo promedio y horas por técnico (RLS limita)
    v_result := v_result || jsonb_build_object('technician_performance', jsonb_build_object(
        'rows', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'user_id', t.user_id, 'name', t.full_name,
                'closed_count', t.closed_count,
                'avg_close_hours', t.avg_close_hours,
                'hours_worked', t.hours_worked
            ) ORDER BY t.closed_count DESC)
            FROM (
                SELECT wt.user_id, u.full_name,
                       COUNT(*) FILTER (WHERE wo.status = 'closed') AS closed_count,
                       ROUND(AVG(EXTRACT(EPOCH FROM (wo.closed_at - wo.reported_at)) / 3600)
                             FILTER (WHERE wo.closed_at IS NOT NULL), 1) AS avg_close_hours,
                       ROUND(COALESCE(SUM(wt.hours_worked), 0), 1) AS hours_worked
                FROM wo_technicians wt
                JOIN users u ON u.id = wt.user_id
                JOIN work_orders wo ON wo.id = wt.wo_id
                WHERE wo.reported_at >= p_from AND wo.reported_at < (p_to + 1)
                  AND wt.removed_at IS NULL
                GROUP BY wt.user_id, u.full_name
            ) t
        ), '[]'::jsonb)
    ));

    RETURN v_result;
END;
$$;

GRANT EXECUTE ON FUNCTION public.kpi_operativos(DATE, DATE) TO authenticated;
