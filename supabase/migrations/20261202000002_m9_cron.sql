-- Migración 2 — Módulo 9: jobs programados (F9.1 sync / F9.5 email semanal)
-- fn_report_sync_dispatch (pg_cron '*/30 * * * *') → Edge Function report-sync
-- fn_report_email_dispatch (pg_cron '0 13 * * 1' — lunes 7:00 AM UTC-6) → report-email
-- Patrón M7 (cron.schedule + net.http_post, headers jsonb_build_object).

-- ============ Sync de reportes externos (cada 30 min — decisión 9.8) ============
CREATE OR REPLACE FUNCTION public.fn_report_sync_dispatch() RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_url     TEXT := 'https://wqqsaxoebrekdrmzjdod.supabase.co/functions/v1';
    v_headers JSONB := jsonb_build_object('Content-Type', 'application/json');
BEGIN
    PERFORM net.http_post(url := v_url || '/report-sync',
        headers := v_headers, body := jsonb_build_object('action', 'sync'));
    RETURN 1;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_report_sync_dispatch() FROM PUBLIC, authenticated, anon;
GRANT EXECUTE ON FUNCTION public.fn_report_sync_dispatch() TO postgres, service_role;

SELECT cron.schedule('m9-report-sync', '*/30 * * * *',
    'SELECT public.fn_report_sync_dispatch()');

-- ============ Email semanal (lunes 7:00 AM, asumido UTC-6 → 0 13 * * 1) =
-- Zona horaria pendiente de confirmar con el hotel (spec, open_pending_items).
CREATE OR REPLACE FUNCTION public.fn_report_email_dispatch() RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_url     TEXT := 'https://wqqsaxoebrekdrmzjdod.supabase.co/functions/v1';
    v_headers JSONB := jsonb_build_object('Content-Type', 'application/json');
BEGIN
    PERFORM net.http_post(url := v_url || '/report-email',
        headers := v_headers, body := jsonb_build_object('action', 'dispatch'));
    RETURN 1;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_report_email_dispatch() FROM PUBLIC, authenticated, anon;
GRANT EXECUTE ON FUNCTION public.fn_report_email_dispatch() TO postgres, service_role;

SELECT cron.schedule('m9-report-email', '0 13 * * 1',
    'SELECT public.fn_report_email_dispatch()');
