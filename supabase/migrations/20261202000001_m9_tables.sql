-- Migración 1 — Módulo 9: Reportes Externos (spec 09-reportes-externos.md)
-- 6 tablas + seed de 11 etiquetas + filas singleton + RLS has_role('administrador')
-- + triggers de auditoría (T3, module 'configuration') + recuela al LLM (9.13).

-- ============ report_labels (BD/report_labels.md) ============
CREATE TABLE report_labels (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name            TEXT NOT NULL,              -- nombre visible (único, case-insensitive)
    description     TEXT NULL,                  -- pista para el LLM (few-shot)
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

-- ============ scraped_reports (BD/scraped_reports.md) ============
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
    raw                JSONB NOT NULL,          -- payload completo (attempts[], assignedTo/At/By...)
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

-- ============ scraped_report_labels (BD/scraped_report_labels.md) ============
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

-- ============ scraper_runs (BD/scraper_runs.md) ============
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
                     -- partial  = scrape OK, LLM incompleto (cuota)
                     -- failed   = login/fetch falló (no hubo datos)
    fetched_count    INT NOT NULL DEFAULT 0,    -- reportes recibidos de la web
    new_count        INT NOT NULL DEFAULT 0,    -- insertados nuevos
    updated_count    INT NOT NULL DEFAULT 0,    -- existentes con cambios
    classified_count INT NOT NULL DEFAULT 0,    -- salieron de la cola del LLM
    error_message    TEXT NULL,                 -- detalle si status = failed/partial
    detail           JSONB NULL,                -- login, lotes LLM, motivo de cuota
    CHECK (finished_at IS NULL OR finished_at >= started_at)
);

CREATE INDEX idx_scraper_runs ON scraper_runs (started_at DESC);

-- ============ scraper_state (BD/scraper_state.md) ============
CREATE TABLE scraper_state (
    id                BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
                     -- fila única (singleton, patrón id = true)
    session_cookie    TEXT NULL,               -- cookie pb_session — SECRETO:
                     -- nunca sale de la Edge Function
    cookie_expires_at TIMESTAMPTZ NULL,        -- vencimiento local estimado (Max-Age)
    last_login_at     TIMESTAMPTZ NULL,        -- último POST /api/login exitoso
    seed_completed    BOOLEAN NOT NULL DEFAULT false,
                     -- false = la próxima corrida hace la semilla
    seed_cutoff_at    TIMESTAMPTZ NULL,        -- createdAt del reporte más viejo de la
                     -- semilla: solo entran NUEVOS a partir de aquí
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()   -- trigger global
);

-- ============ report_settings (BD/report_settings.md) ============
CREATE TABLE report_settings (
    id                BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
                     -- fila única (singleton, patrón id = true)
    email_enabled     BOOLEAN NOT NULL DEFAULT true,
    email_recipients  TEXT NOT NULL DEFAULT '',
                     -- correos separados por coma; vacío + activo = skipped
    min_age_hours     INT NOT NULL DEFAULT 5,
                     -- antigüedad mínima de las tarjetas de V9.2 Y
                     -- validación server-side del export (decisión 9.5)
    llm_batch_size    INT NOT NULL DEFAULT 50,
    llm_max_per_run   INT NOT NULL DEFAULT 200,
    seed_size         INT NOT NULL DEFAULT 100,
                     -- solo editable antes de seed_completed
    last_email_at     TIMESTAMPTZ NULL,
    last_email_status TEXT NULL CHECK (last_email_status IS NULL OR
                       last_email_status IN ('sent','failed','skipped')),
    last_email_error  TEXT NULL,
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()   -- trigger global
);

-- ============ Seeds (ANTES de los triggers de auditoría — decisión 9.10) ============
-- 11 etiquetas (spec 9.4): 4 no elegibles + 7 elegibles con fallback "Otros".
INSERT INTO report_labels (name, description, damage_eligible, is_active, sort_order) VALUES
    ('Toallas',            'toallas de baño, sets de toallas, toallas adicionales para la habitación', false, true, 1),
    ('Lencería',           'sábanas, frazadas, cobijas, almohadas, cobertores, fundas', false, true, 2),
    ('Limpieza',           'limpieza y orden de la habitación, basura, papelera, suciedad, sanitarios', false, true, 3),
    ('Amenidades',         'solicitudes del huésped: cuna, botellas de agua, jabón, plancha, amenities', false, true, 4),
    ('Fugas de Agua',      'agua goteando, fugas, humedad, manchas, grifos, lavamanos tapado, drenaje, agua caliente', true, true, 5),
    ('Aire Acondicionado', 'aire no funciona, no enfría, hace ruido, gotea el aire, control del a/a, termostato', true, true, 6),
    ('Electricidad',       'no hay luz, enchufes, tomacorrientes, interruptores, lámparas', true, true, 7),
    ('Mobiliario',         'camas, colchones, sillas, mesas, cajones, muebles, puertas, cerraduras', true, true, 8),
    ('Pintura y Obras',    'techo, paredes, pintura, azulejos, reparaciones de obra', true, true, 9),
    ('Tecnología',         'wifi, internet, televisión, controles remotos, caja fuerte', true, true, 10),
    ('Otros',              'red de seguridad: el LLM solo la usa si ninguna otra aplica (garantiza que todos los reportes queden etiquetados)', true, true, 11);

-- Filas singleton
INSERT INTO scraper_state (id) VALUES (true);
INSERT INTO report_settings (id) VALUES (true);

-- ============ Triggers de updated_at (patrón global) ============
CREATE TRIGGER report_labels_set_updated_at
    BEFORE UPDATE ON report_labels
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER scraped_reports_set_updated_at
    BEFORE UPDATE ON scraped_reports
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER scraper_state_set_updated_at
    BEFORE UPDATE ON scraper_state
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER report_settings_set_updated_at
    BEFORE UPDATE ON report_settings
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============ Auditoría T3 (decisión 9.10) ============
-- report_labels: INSERT/UPDATE/DELETE → audit_log (module 'configuration',
-- entity_type 'report_label', cambios campo-anterior→nuevo).
CREATE OR REPLACE FUNCTION public.fn_audit_report_labels() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_changes JSONB := '{}'::JSONB;
    v_action  TEXT;
    v_label   TEXT;
BEGIN
    IF TG_OP = 'DELETE' THEN
        v_action := 'delete';
        v_changes := jsonb_build_object(
            'name',            jsonb_build_object('old', OLD.name, 'new', NULL),
            'description',     jsonb_build_object('old', OLD.description, 'new', NULL),
            'damage_eligible', jsonb_build_object('old', OLD.damage_eligible, 'new', NULL),
            'is_active',       jsonb_build_object('old', OLD.is_active, 'new', NULL),
            'sort_order',      jsonb_build_object('old', OLD.sort_order, 'new', NULL));
        v_label := 'Etiqueta ' || OLD.name;
        PERFORM public.fn_audit_row('configuration', 'report_label', v_action,
            OLD.id, v_label, v_changes, NULL);
        RETURN OLD;
    END IF;

    IF TG_OP = 'INSERT' THEN
        v_action := 'create';
        v_changes := jsonb_build_object(
            'name',            jsonb_build_object('old', NULL, 'new', NEW.name),
            'description',     jsonb_build_object('old', NULL, 'new', NEW.description),
            'damage_eligible', jsonb_build_object('old', NULL, 'new', NEW.damage_eligible),
            'is_active',       jsonb_build_object('old', NULL, 'new', NEW.is_active),
            'sort_order',      jsonb_build_object('old', NULL, 'new', NEW.sort_order));
        v_label := 'Etiqueta ' || NEW.name;
    ELSE
        IF NEW.name IS DISTINCT FROM OLD.name THEN
            v_changes := v_changes || jsonb_build_object('name', jsonb_build_object('old', OLD.name, 'new', NEW.name));
        END IF;
        IF NEW.description IS DISTINCT FROM OLD.description THEN
            v_changes := v_changes || jsonb_build_object('description', jsonb_build_object('old', OLD.description, 'new', NEW.description));
        END IF;
        IF NEW.damage_eligible IS DISTINCT FROM OLD.damage_eligible THEN
            v_changes := v_changes || jsonb_build_object('damage_eligible', jsonb_build_object('old', OLD.damage_eligible, 'new', NEW.damage_eligible));
        END IF;
        IF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
            v_changes := v_changes || jsonb_build_object('is_active', jsonb_build_object('old', OLD.is_active, 'new', NEW.is_active));
        END IF;
        IF NEW.sort_order IS DISTINCT FROM OLD.sort_order THEN
            v_changes := v_changes || jsonb_build_object('sort_order', jsonb_build_object('old', OLD.sort_order, 'new', NEW.sort_order));
        END IF;
        IF v_changes = '{}'::JSONB THEN
            RETURN NEW;   -- sin cambios de configuración → sin audit
        END IF;
        v_action := 'update';
        v_label := 'Etiqueta ' || NEW.name;
    END IF;

    PERFORM public.fn_audit_row('configuration', 'report_label', v_action,
        COALESCE(NEW.id, OLD.id), v_label, v_changes, NULL);
    RETURN COALESCE(NEW, OLD);
END;
$$;

CREATE TRIGGER trg_audit_report_labels
    AFTER INSERT OR UPDATE OR DELETE ON report_labels
    FOR EACH ROW EXECUTE FUNCTION public.fn_audit_report_labels();

-- report_settings: UPDATE → audit_log (solo campos de configuración;
-- last_email_* es estado operativo, no configuración — no ensucia el log
-- en cada envío semanal).
CREATE OR REPLACE FUNCTION public.fn_audit_report_settings() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_changes JSONB := '{}'::JSONB;
BEGIN
    IF NEW.email_enabled IS DISTINCT FROM OLD.email_enabled THEN
        v_changes := v_changes || jsonb_build_object('email_enabled', jsonb_build_object('old', OLD.email_enabled, 'new', NEW.email_enabled));
    END IF;
    IF NEW.email_recipients IS DISTINCT FROM OLD.email_recipients THEN
        v_changes := v_changes || jsonb_build_object('email_recipients', jsonb_build_object('old', OLD.email_recipients, 'new', NEW.email_recipients));
    END IF;
    IF NEW.min_age_hours IS DISTINCT FROM OLD.min_age_hours THEN
        v_changes := v_changes || jsonb_build_object('min_age_hours', jsonb_build_object('old', OLD.min_age_hours, 'new', NEW.min_age_hours));
    END IF;
    IF NEW.llm_batch_size IS DISTINCT FROM OLD.llm_batch_size THEN
        v_changes := v_changes || jsonb_build_object('llm_batch_size', jsonb_build_object('old', OLD.llm_batch_size, 'new', NEW.llm_batch_size));
    END IF;
    IF NEW.llm_max_per_run IS DISTINCT FROM OLD.llm_max_per_run THEN
        v_changes := v_changes || jsonb_build_object('llm_max_per_run', jsonb_build_object('old', OLD.llm_max_per_run, 'new', NEW.llm_max_per_run));
    END IF;
    IF NEW.seed_size IS DISTINCT FROM OLD.seed_size THEN
        v_changes := v_changes || jsonb_build_object('seed_size', jsonb_build_object('old', OLD.seed_size, 'new', NEW.seed_size));
    END IF;
    IF v_changes = '{}'::JSONB THEN
        RETURN NEW;   -- solo last_email_* u otros → sin audit
    END IF;

    PERFORM public.fn_audit_row('configuration', 'report_settings', 'update',
        NULL, 'Configuración de reportes externos', v_changes, NULL);
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_audit_report_settings
    AFTER UPDATE ON report_settings
    FOR EACH ROW EXECUTE FUNCTION public.fn_audit_report_settings();

-- ============ Recuela al LLM (decisión 9.13, F9.6/F9.4) ============
-- Quitar la última etiqueta (o borrar una etiqueta que deja reportes sin
-- ninguna) devuelve los reportes a llm_classified_at IS NULL para que la
-- siguiente corrida los reclasifique — mantiene "todos etiquetados".
-- SECURITY DEFINER: el tablero no tiene UPDATE policy sobre scraped_reports.
CREATE OR REPLACE FUNCTION public.fn_requeue_unlabeled_reports() RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_count INTEGER;
BEGIN
    IF auth.uid() IS NOT NULL AND NOT public.has_role('administrador') THEN
        RAISE EXCEPTION 'Requiere rol Administrador';
    END IF;

    UPDATE scraped_reports sr
    SET llm_classified_at = NULL
    WHERE sr.llm_classified_at IS NOT NULL
      AND NOT EXISTS (
          SELECT 1 FROM scraped_report_labels srl
          WHERE srl.report_id = sr.id
      );
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_requeue_unlabeled_reports() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_requeue_unlabeled_reports() TO authenticated, service_role;

-- ============ RLS (patrón M7: DROP IF EXISTS + CREATE) ============
ALTER TABLE report_labels ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS report_labels_admin ON report_labels;
CREATE POLICY report_labels_admin ON report_labels
    FOR ALL TO authenticated
    USING (public.has_role('administrador'))
    WITH CHECK (public.has_role('administrador'));

ALTER TABLE scraped_reports ENABLE ROW LEVEL SECURITY;
-- SELECT solo admin; INSERT/UPDATE solo service role (sin policy para
-- authenticated); DELETE prohibido para todos.
DROP POLICY IF EXISTS scraped_reports_select ON scraped_reports;
CREATE POLICY scraped_reports_select ON scraped_reports
    FOR SELECT TO authenticated
    USING (public.has_role('administrador'));

ALTER TABLE scraped_report_labels ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS scraped_report_labels_select ON scraped_report_labels;
CREATE POLICY scraped_report_labels_select ON scraped_report_labels
    FOR SELECT TO authenticated
    USING (public.has_role('administrador'));
DROP POLICY IF EXISTS scraped_report_labels_insert ON scraped_report_labels;
CREATE POLICY scraped_report_labels_insert ON scraped_report_labels
    FOR INSERT TO authenticated
    WITH CHECK (public.has_role('administrador'));
DROP POLICY IF EXISTS scraped_report_labels_delete ON scraped_report_labels;
CREATE POLICY scraped_report_labels_delete ON scraped_report_labels
    FOR DELETE TO authenticated
    USING (public.has_role('administrador'));

ALTER TABLE scraper_runs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS scraper_runs_select ON scraper_runs;
CREATE POLICY scraper_runs_select ON scraper_runs
    FOR SELECT TO authenticated
    USING (public.has_role('administrador'));

-- scraper_state: RLS habilitado SIN policies para authenticated →
-- solo service role (la cookie pb_session es secreta — decisión 9.1).
ALTER TABLE scraper_state ENABLE ROW LEVEL SECURITY;

-- Vista para V9.1: estado de sesión y semilla SIN la cookie.
-- SIN security_invoker (security definer implícito): scraper_state no tiene
-- policies, la vista es la ÚNICA vía de lectura para el tablero y expone
-- solo booleanos/fechas — jamás el valor de pb_session.
CREATE VIEW v9_scraper_state AS
SELECT id,
       (session_cookie IS NOT NULL
        AND cookie_expires_at IS NOT NULL
        AND cookie_expires_at > now())          AS session_active,
       cookie_expires_at,
       last_login_at,
       seed_completed,
       seed_cutoff_at,
       updated_at
FROM scraper_state;

GRANT SELECT ON public.v9_scraper_state TO authenticated, service_role;

ALTER TABLE report_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS report_settings_select ON report_settings;
CREATE POLICY report_settings_select ON report_settings
    FOR SELECT TO authenticated
    USING (public.has_role('administrador'));
DROP POLICY IF EXISTS report_settings_update ON report_settings;
CREATE POLICY report_settings_update ON report_settings
    FOR UPDATE TO authenticated
    USING (public.has_role('administrador'))
    WITH CHECK (public.has_role('administrador'));
