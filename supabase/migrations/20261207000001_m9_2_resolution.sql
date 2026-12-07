-- Migración m9.2 — Módulo 9 iteración 2: edición de reportes desde el CMMS
-- (spec 09-reportes-externos.md decisiones 9.17–9.28)
-- 2 tablas nuevas (external_accounts, external_sessions) + columnas de
-- resolución en scraped_reports + índices de bandeja/reintento + RLS
-- (SELECT V9.7 para mantenimiento/técnico) + auditoría de cuentas +
-- lectura admin de cuentas (fn_v9_external_accounts) + cron 60 s (9.19).

-- ============ external_accounts (BD/external_accounts.md) ============
-- Mapeo EXPLÍCITO usuario CMMS → cuenta de la web externa (9.18).
-- Contraseña CIFRADA fuera de la BD: la cifra/descifra la Edge Function
-- report-accounts / report-resolve con el secreto PB_ENCRYPT_KEY (AES-GCM
-- Deno) — por eso esta tabla NO tiene policy de escritura para
-- authenticated: CRUD vía edge function (service role) y lectura segura
-- vía fn_v9_external_accounts (solo admin).
CREATE TABLE external_accounts (
    user_id         UUID PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
                    -- 1 cuenta externa por usuario del CMMS
    pb_username     TEXT NOT NULL,       -- username en la web (p. ej. "ofelio.sistemas")
                    -- mapeo EXPLÍCITO: NO se deriva del email (9.18)
    pb_password_enc TEXT NOT NULL,       -- contraseña cifrada (AES-GCM, clave
                    -- PB_ENCRYPT_KEY) — jamás se lee ni se devuelve al front
    is_active       BOOLEAN NOT NULL DEFAULT true,
                    -- false = no se usa (fallback scraper) sin borrar la fila
    created_by      UUID NULL REFERENCES users (id),   -- admin que la vinculó
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()   -- trigger global
);

CREATE INDEX idx_external_accounts_active ON external_accounts (user_id)
    WHERE is_active;

-- ============ external_sessions (BD/external_sessions.md) ============
-- Sesión pb_session POR USUARIO (patrón scraper_state): login bajo demanda
-- con las credenciales de external_accounts y re-login al caducar (9.18).
-- SECRETO: RLS sin policies → solo service role.
CREATE TABLE external_sessions (
    user_id           UUID PRIMARY KEY REFERENCES external_accounts (user_id)
                      ON DELETE CASCADE,
    session_cookie    TEXT NULL,             -- cookie pb_session — SECRETO:
                      -- solo service role, jamás en el front ni en vistas
    cookie_expires_at TIMESTAMPTZ NULL,      -- vencimiento local (Max-Age 30 días)
    last_login_at     TIMESTAMPTZ NULL,      -- último POST /api/login exitoso
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()   -- trigger global
);

-- ============ scraped_reports: columnas de resolución (9.17–9.21) =====
ALTER TABLE scraped_reports
    ADD COLUMN resolved_source TEXT NULL
        CHECK (resolved_source IS NULL OR resolved_source IN ('web','cmms')),
        -- quién resolvió por última vez; NULL = aún no resuelto.
        -- Anti-sobreescritura (9.20): F9.1 NO pisa los campos de
        -- resolución cuando = 'cmms'
    ADD COLUMN resolved_by_cmms TEXT NULL,
        -- email del usuario CMMS que resolvió (resolved_by = username de la web)
    ADD COLUMN cmms_evidence_path TEXT NULL,
        -- ruta en bucket ot_evidencias (ot_evidencias/<report_id>/... — 9.21;
        -- NO usa wo_evidence: su CHECK exige OT o damage_report)
    ADD COLUMN resolve_push_status TEXT NULL
        CHECK (resolve_push_status IS NULL OR
               resolve_push_status IN ('pending','ok','failed')),
        -- estado del cierre en la web externa: pending/failed = F9.9
        -- reintenta cada 60 s; 'ok' = la web confirmó
    ADD COLUMN resolve_push_error TEXT NULL,
        -- último error de push (legible, visible en S9.1); se limpia al 'ok'
    ADD COLUMN resolved_via TEXT NULL
        CHECK (resolved_via IS NULL OR resolved_via IN
               ('user','scraper_fallback'));
        -- 'scraper_fallback' = se usó la cuenta del scraper por falta/fallo
        -- de credenciales (9.18) — resaltar en S9.1

-- Bandeja "Reportes del App" (V9.7): no resueltos y sin exportar,
-- orden natural por fecha desc (el front pagina con limit)
CREATE INDEX idx_sr_app_inbox
    ON scraped_reports (source_created_at DESC)
    WHERE resolved = false AND damage_exported_at IS NULL;

-- Cola de reintento de push (F9.9): los que fallaron cerrar en la web
CREATE INDEX idx_sr_push_retry
    ON scraped_reports (resolved_at)
    WHERE resolved_source = 'cmms'
      AND resolve_push_status IN ('pending','failed');

-- ============ Triggers de updated_at (patrón global) ============
CREATE TRIGGER external_accounts_set_updated_at
    BEFORE UPDATE ON external_accounts
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER external_sessions_set_updated_at
    BEFORE UPDATE ON external_sessions
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============ Auditoría T3 (decisión 9.10 aplicada a cuentas) ============
-- external_accounts: INSERT/UPDATE/DELETE → audit_log (module
-- 'configuration', entity_type 'external_account'). NUNCA registra el
-- valor de pb_password_enc — solo 'pb_password_changed' cuando cambió.
CREATE OR REPLACE FUNCTION public.fn_audit_external_accounts() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_changes JSONB := '{}'::JSONB;
    v_action  TEXT;
    v_label   TEXT;
BEGIN
    IF TG_OP = 'DELETE' THEN
        v_action := 'delete';
        v_changes := jsonb_build_object(
            'pb_username', jsonb_build_object('old', OLD.pb_username, 'new', NULL),
            'is_active',   jsonb_build_object('old', OLD.is_active,   'new', NULL));
        v_label := 'Cuenta externa ' || OLD.pb_username;
        PERFORM public.fn_audit_row('configuration', 'external_account', v_action,
            OLD.user_id, v_label, v_changes, NULL);
        RETURN OLD;
    END IF;

    IF TG_OP = 'INSERT' THEN
        v_action := 'create';
        v_changes := jsonb_build_object(
            'pb_username', jsonb_build_object('old', NULL, 'new', NEW.pb_username),
            'is_active',   jsonb_build_object('old', NULL, 'new', NEW.is_active));
        v_label := 'Cuenta externa ' || NEW.pb_username;
    ELSE
        IF NEW.pb_username IS DISTINCT FROM OLD.pb_username THEN
            v_changes := v_changes || jsonb_build_object('pb_username',
                jsonb_build_object('old', OLD.pb_username, 'new', NEW.pb_username));
        END IF;
        IF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
            v_changes := v_changes || jsonb_build_object('is_active',
                jsonb_build_object('old', OLD.is_active, 'new', NEW.is_active));
        END IF;
        IF NEW.pb_password_enc IS DISTINCT FROM OLD.pb_password_enc THEN
            -- sin valor: solo registrar que la contraseña cambió
            v_changes := v_changes || jsonb_build_object('pb_password_changed',
                jsonb_build_object('old', false, 'new', true));
        END IF;
        IF v_changes = '{}'::JSONB THEN
            RETURN NEW;   -- sin cambios de cuenta → sin audit
        END IF;
        v_action := 'update';
        v_label := 'Cuenta externa ' || NEW.pb_username;
    END IF;

    PERFORM public.fn_audit_row('configuration', 'external_account', v_action,
        COALESCE(NEW.user_id, OLD.user_id), v_label, v_changes, NULL);
    RETURN COALESCE(NEW, OLD);
END;
$$;

CREATE TRIGGER trg_audit_external_accounts
    AFTER INSERT OR UPDATE OR DELETE ON external_accounts
    FOR EACH ROW EXECUTE FUNCTION public.fn_audit_external_accounts();

-- ============ Lectura admin de cuentas (S9.1 — patrón fn_requeue) =====
-- La tabla no tiene policies (solo service role escribe/cifra); esta
-- función SECURITY DEFINER es la ÚNICA vía de lectura para el tablero y
-- expone SOLO columnas seguras (jamás pb_password_enc) + estado de
-- sesión de external_sessions (sin el valor de la cookie).
CREATE OR REPLACE FUNCTION public.fn_v9_external_accounts()
RETURNS TABLE (
    user_id          UUID,
    full_name        TEXT,
    email            TEXT,
    pb_username      TEXT,
    is_active        BOOLEAN,
    last_login_at    TIMESTAMPTZ,
    cookie_expires_at TIMESTAMPTZ,
    session_active   BOOLEAN,
    created_at       TIMESTAMPTZ,
    updated_at       TIMESTAMPTZ
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF auth.uid() IS NOT NULL AND NOT public.has_role('administrador') THEN
        RAISE EXCEPTION 'Requiere rol Administrador';
    END IF;

    RETURN QUERY
    SELECT ea.user_id,
           u.full_name,
           u.email,
           ea.pb_username,
           ea.is_active,
           es.last_login_at,
           es.cookie_expires_at,
           (es.session_cookie IS NOT NULL
            AND es.cookie_expires_at IS NOT NULL
            AND es.cookie_expires_at > now()) AS session_active,
           ea.created_at,
           ea.updated_at
    FROM external_accounts ea
    JOIN users u ON u.id = ea.user_id
    LEFT JOIN external_sessions es ON es.user_id = ea.user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_v9_external_accounts() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_v9_external_accounts() TO authenticated, service_role;

-- ============ RLS (patrón M7: DROP IF EXISTS + CREATE) ============
-- scraped_reports: SELECT ahora también para mantenimiento y técnico
-- (V9.7 "Reportes del App" — decisión 9.22); el UPDATE del resolve pasa
-- por report-resolve (service role), sin policy de escritura para
-- authenticated.
ALTER TABLE scraped_reports ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS scraped_reports_select ON scraped_reports;
CREATE POLICY scraped_reports_select ON scraped_reports
    FOR SELECT TO authenticated
    USING (public.has_role('administrador')
        OR public.has_role('mantenimiento')
        OR public.has_role('tecnico'));

-- external_accounts: RLS habilitado SIN policies para authenticated →
-- solo service role (escritura vía Edge Function report-accounts con
-- cifrado; lectura vía fn_v9_external_accounts).
ALTER TABLE external_accounts ENABLE ROW LEVEL SECURITY;

-- external_sessions: idéntico a scraper_state — la cookie pb_session es
-- secreta (9.18), solo service role.
ALTER TABLE external_sessions ENABLE ROW LEVEL SECURITY;

-- ============ Cron: sync cada 60 s (decisión 9.19 — antes */30) =======
-- Reemplaza el job m9-report-sync (unschedule por jobid + schedule
-- nuevo con el mismo nombre, patrón pg_cron).
SELECT cron.unschedule(j.jobid)
FROM cron.job j
WHERE j.jobname = 'm9-report-sync';

SELECT cron.schedule('m9-report-sync', '* * * * *',
    'SELECT public.fn_report_sync_dispatch()');
