-- Configuración > Catálogos > Categorías de activos (T2.8 / V1.6):
-- el rol administrador crea y edita categorías de activos desde Configuración,
-- además del rol mantenimiento que lo hace desde el explorador de activos.
-- Sin DELETE: las categorías solo se desactivan (conserva el historial).

DROP POLICY IF EXISTS categories_insert_mantenimiento ON categories;
CREATE POLICY categories_insert_mantenimiento ON categories
    FOR INSERT TO authenticated
    WITH CHECK (public.has_role('mantenimiento') OR public.has_role('administrador'));

DROP POLICY IF EXISTS categories_update_mantenimiento ON categories;
CREATE POLICY categories_update_mantenimiento ON categories
    FOR UPDATE TO authenticated
    USING (public.has_role('mantenimiento') OR public.has_role('administrador'))
    WITH CHECK (public.has_role('mantenimiento') OR public.has_role('administrador'));
