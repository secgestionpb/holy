-- M2: el Administrador también puede CREAR reportes de daño y subir su
-- evidencia. Las 3 políticas de INSERT de abajo excluían al rol siguiendo la
-- matriz T1 ("no reportar daños"), pero la UI ya le ofrece el alta (botón
-- "Nuevo reporte" del header y "Reportar daño" del estado vacío, canCreate en
-- apps/web/src/pages/reportes-dano.tsx) y el principio de permisos del
-- proyecto es validar la POSESIÓN de un rol permitido, no la ausencia de otro:
-- un Administrador que además es Técnico/Calidad/Mantenimiento ya podía crear
-- reportes; ahora puede hacerlo también siendo solo Administrador.
-- No cambia: SELECT (damage_reports_select ya incluía al Admin) ni la
-- revisión convertir/descartar (damage_reports_update_mantenimiento sigue
-- siendo solo Mantenimiento — canReview = isMaintenance).
--
-- DROP + CREATE: las migraciones ya aplicadas no se editan.

-- 1) damage_reports: INSERT para los 3 roles operativos + Administrador.
DROP POLICY IF EXISTS damage_reports_insert_roles ON public.damage_reports;
CREATE POLICY damage_reports_insert_roles ON public.damage_reports
    FOR INSERT TO authenticated
    WITH CHECK (public.has_role('mantenimiento') OR public.has_role('tecnico')
                OR public.has_role('calidad') OR public.has_role('administrador'));

-- 2) wo_evidence: la rama de evidencia de reporte (damage_report_id) suma al
--    Administrador; la rama de OT no cambia (Mantenimiento o técnico asignado).
DROP POLICY IF EXISTS wo_evidence_insert ON public.wo_evidence;
CREATE POLICY wo_evidence_insert ON public.wo_evidence
    FOR INSERT TO authenticated
    WITH CHECK (
        public.has_role('mantenimiento')
        OR (work_order_id IS NOT NULL AND public.is_assigned_wo(work_order_id))
        OR (damage_report_id IS NOT NULL
            AND (public.has_role('tecnico') OR public.has_role('calidad')
                 OR public.has_role('administrador')))
    );

-- 3) Bucket `ot_evidencias`: subida para los 3 roles operativos + Admin
--    (mismo esquema de paths: carpeta por entidad padre).
DROP POLICY IF EXISTS "ot_evidencias_insert_roles" ON storage.objects;
CREATE POLICY "ot_evidencias_insert_roles" ON storage.objects
    FOR INSERT TO authenticated
    WITH CHECK (bucket_id = 'ot_evidencias'
                AND (public.has_role('mantenimiento') OR public.has_role('tecnico')
                     OR public.has_role('calidad') OR public.has_role('administrador')));
