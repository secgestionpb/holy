-- M9: los roles que pueden VER los reportes también deben poder ver sus
-- etiquetas. `scraped_reports_select` (ampliado en 20261207000001, decisión
-- 9.22) es administrador OR mantenimiento OR tecnico, pero las dos tablas de
-- etiquetas seguían solo-admin: el embed de PostgREST devolvía
-- scraped_report_labels vacío y la tarjeta de V9.2 pintaba "Sin etiquetas"
-- para Mantenimiento (reportado: el supervisor con rol Mantenimiento no veía
-- las etiquetas en "Reportes no resueltos"; el picker salía con el catálogo
-- vacío).
--
-- Escritura SIN cambios: el catálogo (report_labels, V9.5) y el picker
-- manual (scraped_report_labels INSERT/DELETE, F9.6) siguen siendo CRUD de
-- Administrador — la UI deja el picker en solo lectura para no-admins.
-- Calidad queda fuera, igual que en scraped_reports_select (sin acceso a
-- V9.2 ni a V9.7).
--
-- DROP + CREATE: las migraciones ya aplicadas no se editan.

-- 1) report_labels: el policy report_labels_admin (FOR ALL) sigue amarrando
--    INSERT/UPDATE/DELETE al Administrador; se agrega una política de SELECT.
DROP POLICY IF EXISTS report_labels_select ON public.report_labels;
CREATE POLICY report_labels_select ON public.report_labels
    FOR SELECT TO authenticated
    USING (public.has_role('administrador') OR public.has_role('mantenimiento')
           OR public.has_role('tecnico'));

-- 2) scraped_report_labels: SELECT para los mismos 3 roles que leen
--    scraped_reports; scraped_report_labels_insert/_delete siguen solo
--    Administrador.
DROP POLICY IF EXISTS scraped_report_labels_select ON public.scraped_report_labels;
CREATE POLICY scraped_report_labels_select ON public.scraped_report_labels
    FOR SELECT TO authenticated
    USING (public.has_role('administrador') OR public.has_role('mantenimiento')
           OR public.has_role('tecnico'));
