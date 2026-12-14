# Módulo 9: Reportes Externos — Flujos, Interfaces y Mapeo Supabase

> Spec fuente: [09-reportes-externos.md](09-reportes-externos.md)
> **Tablas BD del Módulo 9:** [report_labels](BD/report_labels.md) · [scraped_reports](BD/scraped_reports.md) · [scraped_report_labels](BD/scraped_report_labels.md) · [scraper_runs](BD/scraper_runs.md) · [scraper_state](BD/scraper_state.md) · [report_settings](BD/report_settings.md) · [external_accounts](BD/external_accounts.md) · [external_sessions](BD/external_sessions.md) — **compartidas:** [audit_log](BD/audit_log.md) (module `configuration`) · [users](BD/users.md) (usuario sistema) · [user_roles](BD/users.md) (verificación admin) — **referenciadas (otros módulos):** [damage_reports](BD/damage_reports.md) (F9.3 export) · [work_orders](BD/work_orders.md) (KPI ots_by_origin) · bucket `ot_evidencias` (F9.8 evidencia)
> **Aplicación:** el módulo vive en `apps/web` bajo `/app/externos/*` (grupo "Reportes Externos" del nav del CMMS — unificado desde el antiguo `apps/dashboard`, que fue eliminado) + la bandeja de resolución **`/app/reportes-app`** en el grupo **Operación** (iteración 2 — decisión 9.22).

```xml
<module id="9" name="Reportes Externos — Flujos">

  <decisions_taken>
    <note>Las decisiones 9.1–9.10 (integración scrape, semilla de 100,
      multi-etiqueta con todos etiquetados, CRUD de etiquetas, export
      manual con opción B, login del tablero vía CMMS, email semanal con
      destinatarios en Configuración, infra $0, usuario sistema,
      auditoría) están en la spec:
      [09-reportes-externos.md](09-reportes-externos.md). Aquí solo se
      registran las resueltas al detallar flujos e interfaces:</note>
    <decision n="9.11">DRILL-DOWN DE ESTADÍSTICAS = NAVEGA AL EXPLORADOR
      CON FILTROS PRECARGADOS (user: "si deseo filtrar todos los elementos
      de una etiqueta?"): clic en un conteo/tendencia de V9.3 abre V9.4 ya
      filtrado (etiqueta / rango / estado) en vez de un modal duplicado —
      una sola implementación de listado filtrado y paginado.</decision>
    <decision n="9.12">TARJETAS EXPORTADAS SALEN DE "REPORTES NO
      RESUELTOS": el filtro "sin exportar aún" es parte del criterio
      confirmado por el user ("si, este sera el filtro"); la tarjeta queda
      visible en el Explorador con badge "Exportado" + enlace al reporte
      del CMMS (no se pierde el rastro).</decision>
    <decision n="9.13">QUITAR LA ÚLTIMA ETIQUETA = RECOLE AL LLM: el
      reporte vuelve a llm_classified_at IS NULL y la siguiente corrida lo
      reclasifica (o el usuario le pone otra a mano) — respeta "todos los
      reportes deben ser etiquetados" sin bloquear el picker (user: "debe
      ser posible quitar o ponerle etiquetas a una tarjeta").</decision>
    <decision n="9.14">ESTADO DEL JOB COMO LANDING del tablero (V9.1
      default): el usuario "despliega y revisa status" — al entrar ve
      última corrida, contadores, semilla, sesión con la web externa y
      errores, sin tener que buscar en logs. ACTUALIZADO: con la
      unificación (9.16) la landing de /app/externos es V9.2
      no-resueltos.</decision>
    <decision n="9.15">EXPLORADOR CON PAGINACIÓN SERVER-SIDE (range de
      PostgREST): la base crece sin límite (semilla 100 + ~49/día) — la
      tabla pagina en servidor; los filtros se combinan libremente
      (etiqueta(s) · rango de fechas · habitación · estado · texto ·
      urgente).</decision>
    <decision n="9.16">UNIFICACIÓN CON EL CMMS: el tablero pasa a ser la
      sección /app/externos de apps/web (grupo "Reportes Externos" en el
      menú superior) y apps/dashboard + su proyecto Vercel se eliminan —
      una sola app, un solo servidor de dev. Landing de la sección =
      V9.2 no-resueltos (index), accesible para administrador y
      mantenimiento; el resto de vistas pide administrador (9.14 queda
      ajustado).</decision>
    <decision n="9.25">CONTRATO VERIFICADO DE /resolve (sondeo en sesión,
      sin mutar datos): multipart/form-data con resolved ("true") →
      notes → image en ese orden de validación; id inexistente → 404
      "Solicitud no encontrada."; SIN cookie → 200 con HTML de login (NO
      401) — report-resolve debe detectar HTML como "sesión expirada" y
      re-loguearse. Cookie de prueba (ofelio.sistemas, rol admin) válida;
      GET /api/reports responde 200 JSON con ella. CORREGIDO (e2e
      07-dic): la ruta real es POST /api/reports/&lt;id&gt;/resolve —
      el sondeo apuntó a /api/purchases/&lt;id&gt;/resolve, que responde
      404 "Solicitud no encontrada." para CUALQUIER reporte (no es
      problema de rol); e2e real con tecnico.prueba → 200 con
      {report:{…}} (816 B) y header X-Pb-User del usuario.</decision>
    <decision n="9.26">LA BANDEJA NO ES LA SECCIÓN /app/externos:
      "Reportes del App" es una vista APARTE en el grupo Operación
      (/app/reportes-app), porque es la bandeja de TRABAJO del técnico
      (mobile-first, solo no resueltos y sin exportar) mientras V9.2
      queda como sección de gestión del admin/mantenimiento con su
      filtro de antigüedad. A futuro, al descontinuar la web externa,
      /app/reportes-app se elimina.</decision>
    <decision n="9.27">DOS PASOS EN EL MODAL: "Atender" (M9.5) solo
      MUESTRA — el popup con el resto de la información + imagen accesible
      por URL pública (onError → "imagen no disponible"); "Resolve"
      (M9.6) es el formulario notas + foto que se envía. Separar evita
      resoluciones accidentales al abrir el detalle.</decision>
    <decision n="9.28">FALLBACK Y REINTENTO DE PUSH: la resolución en el
      CMMS es la fuente de verdad LOCAL (marca resolved + evidencia aunque
      el push a la web falle) pero el cierre en la web es OBLIGATORIO para
      la consistencia — por eso resolve_push_status (pending/failed/ok) +
      reintento en cada corrida de report-sync (ahora cada 60 s) y
      fallback de credenciales (9.18). El usuario nunca ve el detalle del
      push: solo ok (toast) o un error reintentable.</decision>
    <decision n="9.29">ETIQUETAS VISIBLES PARA QUIEN VE LOS REPORTES: las
      tablas de etiquetas (report_labels y scraped_report_labels) estaban
      en SELECT solo-admin mientras scraped_reports ya admitía
      administrador/mantenimiento/técnico — el embed devolvía vacío y la
      tarjeta de V9.2 pintaba "Sin etiquetas" para Mantenimiento (reporte
      del supervisor). SELECT ampliado a esos mismos 3 roles; la ESCRITURA
      del picker manual (F9.6) sigue siendo de Administrador y el modal
      abre en solo lectura para el resto.</decision>
    <decision n="9.30">ASIGNAR EL REPORTE A UN USUARIO DE MANTENIMIENTO
      DESDE M9.5 (user: "al oprimir el botón Atender quiero poder asignar
      la tarea a un usuario del departamento de mantenimiento… solo los
      usuarios con rol Mantenimiento pueden asignar"): el modal Atender
      gana un bloque "Asignar a" = select de usuarios + botón "Asignar"
      (roles administrador | mantenimiento — el técnico NO asigna). El
      listado viene de GET /api/users/assignable de la web externa
      (respuesta {groups:[{id,label,users:[{username,displayName,cargo}]}]}
      — 15 grupos; el select usa SOLO el grupo id="maintenance"
      "Mantenimiento") y lo consume la nueva Edge Function report-assign:
      la web exige cookie pb_session y no sirve CORS, así que el front
      JAMÁS la llama directo (patrón report-resolve). La asignación se
      registra SOLO en la web externa (user: "solo empujar a la web"):
      PATCH /api/reports/&lt;id&gt;/assign con {"assignedTo":["&lt;username&gt;"]}
      → 200 {report:{…,assignedTo,assignedAt,assignedBy}}; el CMMS NO
      escribe nada en su BD (sin columnas ni tablas nuevas, sin RLS) y el
      indicador "Asignado a" se lee de raw.assignedTo que el sync ya
      ingiere cada 60 s.</decision>
  </decisions_taken>

  <navigation>
    <app>apps/web → /app/externos/* — grupo "Reportes Externos" en el
      menú superior del CMMS (unificación con el antiguo apps/dashboard;
      sin proyecto Vercel propio). El nav es responsive: ≥768px dropdown
      por categoría en el header; &lt;768px un único dropdown "Menú" con
      Panel + las5 categorías (ver stack-tecnologico).</app>
    <entry_point>Entrar al CMMS (/app) → grupo Reportes Externos → la
      landing por defecto es V9.2 no-resueltos; el resto de vistas pide
      rol administrador.</entry_point>
    <tabs>
      <tab id="estado" label="Estado">V9.1 — última
        corrida, contadores, semilla, sesión, errores.</tab>
      <tab id="no-resueltos" label="Reportes no resueltos" default="true">V9.2 —
        tarjetas candidatas a daño con selección múltiple.</tab>
      <tab id="estadisticas" label="Estadísticas">V9.3 — conteos por
        etiqueta, tendencias, top habitaciones (drill-down →
        V9.4).</tab>
      <tab id="explorador" label="Explorador">V9.4 — filtros combinables
        sobre TODOS los reportes cargados.</tab>
      <tab id="etiquetas" label="Etiquetas">V9.5 — CRUD del catálogo
        (decisión 9.4).</tab>
      <tab id="configuracion" label="Configuración">V9.6 — email,
        edad mínima, parámetros LLM.</tab>
    </tabs>
    <by_role>
      <administrador>Acceso completo a las 6 pestañas (RLS
        has_role('administrador')).</administrador>
      <otros_roles>Sin acceso: login-custom los autentica pero el RLS
        vacío en las 6 tablas les devuelve 0 filas y el tablero muestra
        "Acceso restringido — requiere rol Administrador" (guard de
        UI).</otros_roles>
    </by_role>
    <sso_note>La sesión es la del CMMS (JWT + refresh por cookie httpOnly,
      lib/auth.ts); cerrar sesión en el tablero cierra la del CMMS
      (misma cookie).</sso_note>
    <app_reports>
      Ruta NUEVA /app/reportes-app — item "Reportes del App" dentro del
      grupo **Operación** del menú (NO del grupo Reportes Externos —
      decisión 9.26). Roles: administrador + mantenimiento + técnico
      (guard RequireAppReports; calidad NO). Vista mobile-first
      independiente de /app/externos/*.
    </app_reports>
  </navigation>

  <views>

    <view id="V9.1" name="Estado del job" type="principal" default="true">
      <entry>Sidebar → Estado (landing tras el login).</entry>
      <content>1) Tarjeta "Última corrida": fecha/hora, badge
        success/partial/failed, contadores (leídos / nuevos /
        actualizados / clasificados). 2) Estado de la semilla
        (completada ✓ / pendiente). 3) Sesión con la web externa: activa
        (expira en X días) o expirada → "se re-logueará en la siguiente
        corrida". 4) Banner rojo con error si la última corrida falló
        (mensaje + detalle expandible). 5) Tabla de las últimas corridas
        (scraper_runs): inicio, fin, duración, status, contadores, error.
        6) Resumen rápido: total reportes, sin etiquetar (debe ser 0),
        pendientes, exportados.</content>
      <actions>Reintentar ahora (invoca report-sync vía service) ·
        enlaces a las demás secciones.</actions>
    </view>

    <view id="V9.2" name="Reportes no resueltos" type="seccion">
      <entry>Sidebar → Reportes no resueltos.</entry>
      <filter_fijo>Criterios NO editables (decisión 9.5): antigüedad
        &gt; report_settings.min_age_hours (5) · resolved = false ·
        damage_exported_at IS NULL · (≥ 1 etiqueta damage_eligible = true
        O reporte sin etiqueta — chip "sin etiqueta").</filter_fijo>
      <filtro_opcional>Chips/dropdown de etiqueta para refinar la lista
        visible (además del criterio fijo).</filtro_opcional>
      <card>Por tarjeta: habitación · descripción · foto (URL de la web
        externa) · edad en horas · badge Urgente · chips de etiqueta (o
        "sin etiqueta") · checkbox de selección.</card>
      <actions>Selección múltiple → botón "Registrar N como reporte de
        daño" → M9.2 (confirmación) → F9.3. · Click en chips → M9.1
        (picker de etiquetas — solo lectura para Mantenimiento, decisión
        9.29). · Click en la tarjeta → M9.4 (detalle: foto completa, quién
        reportó, intentos, resolución).</actions>
      <empty>Estado vacío: "Sin reportes no resueltos con más de 5
        horas" (o la edad mínima configurada).</empty>
      <post_export>Al exportar, las tarjetas desaparecen de esta sección
        (filtro "sin exportar aún") con toast "N reportes enviados al
        CMMS"; quedan en el Explorador con badge "Exportado".</post_export>
    </view>

    <view id="V9.3" name="Estadísticas" type="seccion">
      <entry>Sidebar → Estadísticas.</entry>
      <header>Selector de período: "Últimos 30 días" (default) | "Últimos
        90 días" | "Todo" — aplica a todos los widgets.</header>
      <widgets>
        <metric>Total reportes · Pendientes ahora · Exportados al CMMS ·
          Sin etiquetar (0 = OK).</metric>
        <bar>Conteo por etiqueta (multi-etiqueta: un reporte cuenta en
          cada etiqueta → la suma puede superar el total — esperado).
          Cada barra es CLICABLE → F9.7 (navega a V9.4 con la etiqueta
          precargada — decisión 9.11).</bar>
        <line>Tendencia mensual: creados vs resueltos.</line>
        <table>Top habitaciones (clic → V9.4 filtrada por habitación) ·
          Tiempo promedio de resolución · Distribución por estado
          (pendiente/resuelto/exportado).</table>
      </widgets>
      <export>Exportar PDF/Excel del período (utilitario F7.3 si se
        solicita — pendiente abierto).</export>
    </view>

    <view id="V9.4" name="Explorador de reportes" type="seccion">
      <entry>Sidebar → Explorador, o drill-down desde V9.3 (filtros
        precargados).</entry>
      <filters>Filtros COMBINABLES (decisión 9.15): etiquetas
        (multi-select) · rango de fechas de creación (date-range) ·
        habitación (texto) · estado (pendiente | resuelto | exportado) ·
        texto libre en descripción · urgente (sí/no). "Limpiar filtros"
        siempre visible.</filters>
      <table>Paginada en servidor (range PostgREST): fecha · habitación ·
        descripción (truncada) · estado (badge) · edad · chips de etiqueta
        · exportado (link al reporte del CMMS). Orden por fecha desc por
        defecto.</table>
      <actions>Click fila → M9.4 (detalle) · editar etiquetas → M9.1 ·
        ver reporte exportado (link CMMS).</actions>
    </view>

    <view id="V9.5" name="Etiquetas" type="seccion">
      <entry>Sidebar → Etiquetas.</entry>
      <table>Por fila: nombre · descripción para el LLM · toggle
        "Elegible para daños" · toggle "Activa" · conteo de reportes
        (clicable → V9.4 con esa etiqueta) · Editar / Borrar.</table>
      <actions>"+ Nueva etiqueta" → M9.3 · Editar → M9.3 · Borrar →
        confirmación ("las asignaciones se eliminan y los reportes
        afectados vuelven a la cola de clasificación").</actions>
      <audit>Todo cambio genera audit_log (module configuration, trigger
        — decisión 9.10).</audit>
    </view>

    <view id="V9.6" name="Configuración" type="seccion">
      <entry>Sidebar → Configuración.</entry>
      <sections>
        <email>Destinatarios del email semanal (textarea, correos
          separados por coma — validación regex + aviso si vacío) ·
          toggle "Email semanal activo" · botón "Enviar ahora" (F9.5) ·
          último envío: fecha + estado (sent/failed/skipped) +
          error.</email>
        <tarjetas>Edad mínima de las tarjetas en horas (default 5) —
          alimenta el filtro de V9.2 y la validación server-side del
          export.</tarjetas>
        <llm>Tamaño de lote (default 50) y tope de reportes por corrida
          (default 200) — protegen el free tier de Gemini.</llm>
        <semilla>Tamaño de semilla (default 100) — solo editable antes de
          la primera corrida (después, solo lectura).</semilla>
      </sections>
      <save>UPDATE report_settings + audit_log (module configuration,
        trigger).</save>
    </view>

    <modal id="M9.1" name="Picker de etiquetas">
      <trigger>Chips de etiqueta en tarjeta (V9.2) o fila del Explorador
        (V9.4) → click.</trigger>
      <fields>Checklist de etiquetas ACTIVAS con su descripción ·
        búsqueda rápida · estado actual marcado.</fields>
      <save>INSERT/DELETE en scraped_report_labels (source='manual') vía
        PostgREST — RLS administrador (solo Administrador marca; para
        Mantenimiento/Técnico el modal abre en SOLO LECTURA: catálogo
        visible, checkboxes deshabilitados — decisión 9.29). Quitar la
        última etiqueta → UPDATE scraped_reports SET llm_classified_at =
        NULL (recuela — decisión 9.13) con aviso "volverá a clasificarse
        automáticamente".</save>
    </modal>

    <modal id="M9.2" name="Confirmar export a reporte de daño">
      <trigger>V9.2 → selección → "Registrar N como reporte de daño".</trigger>
      <content>Lista de los N reportes seleccionados (habitación,
        descripción, edad, etiquetas) · aviso: "ingresarán a la bandeja de
        Reportes de Daño del CMMS como pendientes de revisión, con
        ubicación = habitación" · nota de dedup ("cada reporte solo se
        envía una vez").</content>
      <confirm>POST /functions/v1/report-export { ids: [...] } con JWT →
        F9.3 → toast con resultado + links a los reportes creados.</confirm>
    </modal>

    <modal id="M9.3" name="Nueva / editar etiqueta">
      <trigger>V9.5 → "+ Nueva etiqueta" o Editar.</trigger>
      <fields>Nombre (obligatorio, único case-insensitive) · Descripción
        para el LLM (recomendada — "esto es lo que le dice a Gemini qué
        cuenta como esta etiqueta") · toggle "Elegible para daños"
        (default ON) · toggle "Activa" (default ON) · (alta) checkbox
        "Reclasificar reportes sin etiqueta" (default ON — decision
        9.4).</fields>
      <save>INSERT/UPDATE report_labels (RLS administrador) → trigger
        audit. Con el checkbox: UPDATE scraped_reports SET
        llm_classified_at = NULL WHERE id NOT IN (SELECT report_id FROM
        scraped_report_labels) — esos entran en la cola de F9.2 de la
        siguiente corrida.</save>
    </modal>

    <modal id="M9.4" name="Detalle del reporte">
      <trigger>Click en tarjeta (V9.2) o fila (V9.4).</trigger>
      <content>Foto completa (URL de la web externa) · habitación ·
        urgente · quién lo creó y cuándo · estado + fecha/resolución si
        estuvo resuelto · intentos (attempts) · chips de etiqueta con
        edición inline (M9.1) · si fue exportado: referencia al reporte
        del CMMS (report_ref + link).</content>
    </modal>

    <view id="V9.7" name="Reportes del App (bandeja de resolución)" type="seccion" mobile_first="true">
      <entry>Sidebar → Operación → Reportes del App (/app/reportes-app —
        decisiones 9.22/9.26). Roles: admin + mantenimiento + técnico.</entry>
      <filter_fijo>resolved = false AND damage_exported_at IS NULL — SIN
        filtro de antigüedad (a diferencia de V9.2 — decisión 9.22);
        orden source_created_at DESC (más reciente primero).</filter_fijo>
      <refresh>Polling cada 60 s (setInterval + flag alive — primer
        intervalo del repo) + botón "Actualizar" (RefreshCw). Nuevo
        reporte del sync aparece sin recargar en ≤ 60 s.</refresh>
      <layout>MOBILE FIRST: bandeja de TARJETAS striped (banda alterna
        par/impar para diferenciarlas, even:bg-*/odd:bg-*). Por tarjeta
        SOLO: fecha y hora (source_created_at) · título (primeras ~60
        letras de description) · descripción completa · ubicación
        (room_number) · botones de acción [Pasar a Compra] [Atender]. Sin
        checkboxes, sin chips de etiquetas, sin foto en la card.</layout>
      <actions>Atender → M9.5. Pasar a Compra → INACTIVO hasta tener el
        endpoint (último paso de la iteración — out_of_scope).</actions>
      <empty>"Sin reportes pendientes del app".</empty>
      <post>Tras resolver con éxito la tarjeta desaparece de la bandeja
        (toast "Reporte resuelto") y aparece como Resuelto en V9.4
        Explorador.</post>
    </view>

    <modal id="M9.5" name="Atender — detalle del reporte">
      <trigger>Botón "Atender" en una tarjeta de V9.7 (decisión
        9.27).</trigger>
      <content>El RESTO de la información no visible en la card: urgente
        (badge) · quién lo creó (created_by) y fecha/hora real de
        creación · habitación · etiquetas LLM (chips) · intentos y
        asignaciones (attempts[] de raw) · notas/resolución previa si
        existiera · IMAGEN original: &lt;img src=image_url&gt; con
        onError → "imagen no disponible" (URL pública Vercel Blob —
        decisión 9.21; accesible directamente desde el navegador,
        verificado).</content>
      <assign>BLOQUE "ASIGNAR A" (decisión 9.30 — solo roles
        administrador | mantenimiento; el técnico no lo ve): select con
        los usuarios del grupo "Mantenimiento" de /api/users/assignable
        (label "displayName — cargo") + botón "Asignar" al lado del
        select (deshabilitado sin selección o durante el envío). Se carga
        la lista al abrir el modal: cargando → select deshabilitado;
        error → select deshabilitado con aviso breve (Resolve sigue
        funcionando). Éxito → toast "Reporte asignado a X" + el bloque
        muestra el indicador "Asignado a: X · fecha" (se inicializa desde
        raw.assignedTo / raw.assignedAt y se actualiza con la respuesta
        de la EF). Para los demás roles el bloque NO se renderiza; si el
        reporte ya viene asignado, el indicador se muestra igual en solo
        lectura.</assign>
      <footer>Botón "Resolve" (primario) → cambia a M9.6 ·
        Cerrar.</footer>
    </modal>

    <modal id="M9.6" name="Resolve — formulario de resolución">
      <trigger>M9.5 → botón "Resolve" (decisión 9.27: dos
        pasos).</trigger>
      <fields>Notas de resolución* (textarea, obligatoria y no vacía —
        el server responde "Falta la nota." — máx. ~1000 chars) ·
        Evidencia fotográfica* (obligatoria — "Falta la foto."; UNA sola
        foto, input oculto + botón con thumbnail preview; validar tipo
        imagen + ≤5 MB (fileSizeError) y comprimir a ≤500 KB
        (compressImage) — patrón m2.uploadEvidence).</fields>
      <submit>POST /functions/v1/report-resolve (multipart: reportId,
        notes, image) con el JWT del usuario → F9.8. Estados:
        submitting (Loader2) → toast.success/error (sonner) → cerrar +
        refresh de V9.7. Re-validación server-side idéntica a la
        web.</submit>
      <cancel>Volver a M9.5 (los datos del form se conservan al
        volver).</cancel>
    </modal>

    <section id="S9.1" name="Cuentas externas (dentro de V9.6 Configuración)">
      <entry>V9.6 → acordeón/sección "Cuentas externas" (solo admin —
        decisión 9.18).</entry>
      <table>Por usuario CMMS: nombre · email · username en la web
        (pb_username) · activa (toggle) · última sesión (last_login_at +
        expiración de cookie) · estado del último push
        (resolve_push_status del último resolve).</table>
      <actions>"+ Vincular cuenta" / Editar → M9.7 · Borrar →
        confirmación ("se cerrará su sesión en la web; si vuelve a
        resolver se re-logueará").</actions>
      <warn>Si un resolve salió con resolved_via='scraper_fallback' se
        resalta en rojo ("credenciales inválidas o sin cuenta — se usó la
        cuenta del scraper") para que el admin la corrija.</warn>
    </section>

    <modal id="M9.7" name="Nueva / editar cuenta externa">
      <trigger>S9.1 → "+ Vincular cuenta" o Editar.</trigger>
      <fields>Usuario CMMS (select de users activos — solo los que aún no
        tienen cuenta, en alta) · Username en la web* (texto — mapeo
        EXPLÍCITO, no se deriva del email — decisión 9.18) · Contraseña*
        (password field: solo escritura, NUNCA se muestra ni se devuelve
        al front — se cifra con PB_ENCRYPT_KEY antes de
        guardar).</fields>
      <save>INSERT/UPDATE external_accounts (RLS administrador) →
        invalidar/borrar la fila de external_sessions correspondiente
        (próximo resolve re-loguea con lo nuevo) → audit_log (module
        configuration, entity_type external_account).</save>
    </modal>

  </views>

  <flows>

    <flow id="F9.1" name="Sincronización programada (scrape + upsert)" actor="sistema (pg_cron '* * * * *' cada 60 s → Edge Function report-sync)">
      <entry>pg_cron cada 60 s (decisión 9.19 — antes 30 min) →
        net.http_post → report-sync (service role).</entry>
      <steps>
        <step>1. Lee scraper_state: ¿cookie pb_session presente y no
          expirada? Si no o si falla la llamada con ella → POST
          /api/login (credenciales PB_REPORT_* como secretos) → guarda
          cookie + fecha de expiración (30 días).</step>
        <step>2. GET /api/reports con la cookie → { reports: [...] }.
          Fallo de red/login → corrida status='failed' con error y fin
          (reintenta en 60 s).</step>
        <step>3. SEMILLA (solo si seed_completed = false — decisión 9.2):
          toma los 100 más recientes (createdAt desc), los INSERTa, fija
          seed_cutoff_at = createdAt del más viejo, marca
          seed_completed.</step>
        <step>4. En adelante: para cada reporte de la web con createdAt ≥
          corte — si no existe en scraped_reports → INSERT (nuevo); si
          existe → UPDATE de estado (resolved, resolvedAt, resolvedBy,
          resolutionNotes, attempts, last_synced_at) EXCEPTO cuando
          resolved_source='cmms': una resolución hecha desde el CMMS
          jamás se revierte con lo que diga la web (anti-sobreescritura —
          decisión 9.20). Fuera del corte → se ignora.</step>
        <step>5. REINTENTO DE PUSH (F9.9): para reportes con
          resolve_push_status IN ('pending','failed') → reintentar el
          cierre en la web hasta 'ok'.</step>
        <step>6. Invoca F9.2 (clasificación LLM).</step>
        <step>7. INSERT en scraper_runs: status success | partial (LLM
          incompleto) | failed, contadores (fetched/new/updated/
          classified) y detalle JSONB (login, lotes, cuota).</step>
      </steps>
      <rules>Idempotente (upsert por PK = id de la web); jamás borra
        filas; sin export — la sincronización solo refleja lo que la web
        externa reporta (decisión 9.5); nunca pisa resoluciones
        CMMS (9.20).</rules>
      <tables written="[scraped_reports](BD/scraped_reports.md), [scraper_state](BD/scraper_state.md), [scraper_runs](BD/scraper_runs.md), [external_sessions](BD/external_sessions.md) (re-login)" read="[scraped_reports](BD/scraped_reports.md), [report_labels](BD/report_labels.md), [report_settings](BD/report_settings.md), [external_accounts](BD/external_accounts.md)"/>
    </flow>

    <flow id="F9.2" name="Clasificación con Gemini (multi-etiqueta)" actor="sistema (dentro de report-sync)">
      <entry>Paso 5 de F9.1 (y toda corrida con cola no vacía).</entry>
      <steps>
        <step>1. Catálogo = report_labels con is_active = true (name +
          description) — si no hay ninguna activa, aborta con error "sin
          etiquetas activas".</step>
        <step>2. Cola = scraped_reports con llm_classified_at IS NULL
          (nuevos + reclasificados por M9.1/M9.3), ordenados por
          createdAt, limitado a llm_max_per_run.</step>
        <step>3. Por lotes de llm_batch_size: prompt con el catálogo y las
          descripciones → Gemini devuelve para cada reporte un array de
          etiquetas (≥ 1; si nada aplica → ['Otros']).</step>
        <step>4. INSERT en scraped_report_labels con source='llm' (solo
          agrega — nunca borra lo que ya tiene, ni lo manual) + UPDATE
          llm_classified_at = now().</step>
        <step>5. Si la API responde cuota/rate-limit: corta, registra
          status='partial' con el error en scraper_runs y continúa la
          siguiente corrida donde quedó.</step>
      </steps>
      <rules>TODOS los reportes quedan con ≥ 1 etiqueta (invariante —
        decisión 9.3); las asignaciones manuales jamás se tocan; solo se
        clasifica lo que está en la cola.</rules>
      <tables written="[scraped_report_labels](BD/scraped_report_labels.md), [scraped_reports](BD/scraped_reports.md)" read="[report_labels](BD/report_labels.md), [scraped_reports](BD/scraped_reports.md)"/>
    </flow>

    <flow id="F9.3" name="Export manual a reporte de daño" actor="Administrador (tablero) → Edge Function report-export">
      <entry>V9.2 → selección múltiple → "Registrar N como reporte de daño"
        → M9.2 → confirmar.</entry>
      <steps>
        <step>1. El tablero envía { ids: [...] } con el JWT del usuario →
          report-export verifica el rol administrador server-side (patrón
          send-scheduled-report: svc.auth.getUser + user_roles).</step>
        <step>2. Por cada id RE-VALIDA (nunca confía en el front): existe
          · antigüedad &gt; min_age_hours · resolved = false ·
          damage_exported_at IS NULL · ≥ 1 etiqueta con
          damage_eligible = true (decisión 9.5 — opción B; un reporte sin
          etiquetas NO pasa: etiquétalo primero) · NOT EXISTS en
          damage_reports con external_ref = id.</step>
        <step>3. INSERT en damage_reports: description (descripción +
          habitación), location = roomNumber (asset_id NULL — CHECK
          dr_asset_or_location), origin = 'external_app', external_ref =
          id de la web, reported_by = usuario sistema, status =
          'pending_review'. Los triggers existentes registran auditoría
          (fn_audit_damage_reports) y disparan Evento 5 (correo
          inmediato).</step>
        <step>4. UPDATE scraped_reports SET damage_exported_at = now(),
          damage_report_id = &lt;id insertado&gt;.</step>
        <step>5. Respuesta al tablero: { ok, created: [{ref, ...}] } →
          toast + links; las tarjetas salen de V9.2.</step>
      </steps>
      <rules>Export NUNCA automático (decisión 9.5); parcial = si 3 de 5
        pasan validación, inserta los 3 y devuelve los 2 rechazados con
        motivo (el usuario los corrige y reintenta); dedup garantizado en
        los 3 frentes.</rules>
      <tables written="[damage_reports](BD/damage_reports.md), [scraped_reports](BD/scraped_reports.md), [audit_log](BD/audit_log.md) (trigger M2)" read="[scraped_reports](BD/scraped_reports.md), [scraped_report_labels](BD/scraped_report_labels.md), [report_labels](BD/report_labels.md), [report_settings](BD/report_settings.md), [users](BD/users.md) (usuario sistema)"/>
    </flow>

    <flow id="F9.4" name="CRUD de etiquetas" actor="Administrador (tablero)">
      <entry>V9.5 → "+ Nueva etiqueta" / Editar / Borrar → M9.3.</entry>
      <steps>
        <step>1. Alta/edición: nombre único (case-insensitive),
          descripción para el LLM, toggles elegible/activa →
          INSERT/UPDATE report_labels.</step>
        <step>2. Trigger de auditoría → audit_log (module configuration,
          entity_type report_label, cambios campo-anterior→nuevo).</step>
        <step>3. Alta con "Reclasificar sin etiqueta" (default ON) o
          borrado/desactivación que deja reportes huérfanos →
          UPDATE scraped_reports SET llm_classified_at = NULL WHERE sin
          etiquetas → entran en la cola de F9.2.</step>
        <step>4. Borrado = CASCADE sobre scraped_report_labels (las
          asignaciones desaparecen con la etiqueta; los conteos de V9.3 y
          V9.5 se actualizan al instante).</step>
      </steps>
      <rules>Solo Administrador (RLS); las etiquetas INACTIVAS siguen
        visibles en el Explorador de reportes históricos pero el LLM deja
        de asignarlas; el toggle damage_eligible controla la opción B de
      V9.2 (cambiarlo re-aplica el filtro en vivo).</rules>
      <tables written="[report_labels](BD/report_labels.md), [scraped_reports](BD/scraped_reports.md), [audit_log](BD/audit_log.md)" read="[scraped_report_labels](BD/scraped_report_labels.md), [scraped_reports](BD/scraped_reports.md)"/>
    </flow>

    <flow id="F9.5" name="Email semanal" actor="sistema (pg_cron '0 13 * * 1' → report-email) + Administrador ('Enviar ahora')">
      <entry>pg_cron lunes 7:00 AM (UTC-6) → net.http_post → report-email
        (service role) · o V9.6 → "Enviar ahora" con JWT admin (acción
        send_now).</entry>
      <steps>
        <step>1. Lee report_settings: si email_enabled = false → registra
          skipped y termina; si recipients vacío → skipped (visible en
          V9.6 para que el admin lo complete).</step>
        <step>2. Agrega la semana: total de reportes creados vs
          resueltos, conteo por etiqueta, no resueltos &gt; min_age_hours
          con sus habitaciones, top habitaciones, exportados al
          CMMS.</step>
        <step>3. Envía correo Brevo HTML (sin adjunto) a los destinatarios
          — misma vía transaccional que notification_log /
          send-scheduled-report.</step>
        <step>4. UPDATE report_settings.last_email_at /
          last_email_status (sent | failed | skipped) + last_email_error →
          visible en V9.6. (audit por el trigger de UPDATE).</step>
        <step>5. "Enviar ahora" exige JWT + rol administrador (403 sin
          él) — misma verificación que el paso 1 de F9.3.</step>
      </steps>
      <rules>Un envío por semana (cron) + reenvíos manuales ilimitados a
        voluntad del admin; sin destinatarios o desactivado → skipped sin
        errores; el email es HTML inline (sin adjunto — decisión 9.7).</rules>
      <tables written="[report_settings](BD/report_settings.md)" read="[scraped_reports](BD/scraped_reports.md), [scraped_report_labels](BD/scraped_report_labels.md), [report_labels](BD/report_labels.md), [report_settings](BD/report_settings.md)"/>
    </flow>

    <flow id="F9.6" name="Edición manual de etiquetas en una tarjeta" actor="Administrador (tablero)">
      <entry>V9.2 (chips) o V9.4 (fila) → M9.1.</entry>
      <steps>
        <step>1. El picker muestra el checklist de etiquetas activas con
          el estado actual del reporte.</step>
        <step>2. Marcar/desmarcar → INSERT/DELETE en
          scraped_report_labels con source='manual' (PostgREST + RLS
          administrador — sin edge function).</step>
        <step>3. Si el resultado es 0 etiquetas → UPDATE
          scraped_reports SET llm_classified_at = NULL (recuela — decisión
          9.13) con aviso en la UI.</step>
      </steps>
      <rules>Lo manual prevalece sobre el LLM (F9.2 solo agrega lo que no
        existe); source distingue quién etiquetó (auditable en la
        tabla).</rules>
      <tables written="[scraped_report_labels](BD/scraped_report_labels.md), [scraped_reports](BD/scraped_reports.md)" read="[report_labels](BD/report_labels.md)"/>
    </flow>

    <flow id="F9.7" name="Exploración: filtros y drill-down" actor="Administrador (frontend)">
      <entry>V9.4 directa, o clic en un widget/conteo de V9.3 (decisión
        9.11).</entry>
      <steps>
        <step>1. Los filtros se traducen a PostgREST: etiquetas → join
          con scraped_report_labels (?scraped_report_labels.label_id=in.(...))
          · rango → source_created_at=gte/lte · habitación →
          room_number=eq/ilike · estado → resolved / damage_exported_at ·
          texto → description=ilike.*...* · urgente → urgent=eq.</step>
        <step>2. Paginación server-side por range + count (decisión
          9.15); orden source_created_at desc.</step>
        <step>3. Drill-down desde V9.3 navega a V9.4 con los filtros en
          la URL (?tab=explorador&amp;label=...) — estado compartido por
          query params.</step>
      </steps>
      <rules>Los 6 filtros son combinables (AND); limpiar filtros = URL
        base; el conteo por etiqueta de V9.3 usa la misma fuente que el
        explorador (consistencia de números).</rules>
      <tables read="[scraped_reports](BD/scraped_reports.md), [scraped_report_labels](BD/scraped_report_labels.md), [report_labels](BD/report_labels.md)" written="[]"/>
    </flow>

    <flow id="F9.8" name="Resolución desde el CMMS (write-back a la web)" actor="Técnico / Mantenimiento / Administrador (V9.7) → Edge Function report-resolve">
      <entry>V9.7 → "Atender" (M9.5) → "Resolve" (M9.6) → notas + foto
        → POST /functions/v1/report-resolve con JWT.</entry>
      <steps>
        <step>1. report-resolve valida JWT + requireActor (admin |
          mantenimiento | técnico — decide 9.22) y re-valida server-side:
          el reporte EXISTE y resolved = false (si ya está resuelto →
          409 "ya resuelto"; si no existe → 404; jamás confiar en el
          front).</step>
        <step>2. Sube la foto a ot_evidencias/&lt;report_id&gt;/&lt;ts&gt;-&lt;rand&gt;.jpg
          (service role; el front ya la comprimió a ≤500 KB — patrón
          m2.uploadEvidence).</step>
        <step>3. OBTIENE LA SESIÓN DE LA WEB con la identidad del usuario
          (decisión 9.18): busca external_accounts(user_id) →
          ¿external_sessions con cookie vigente? → úsala; si no hay
          cuenta, password inválida o cookie expirada → login con esas
          credenciales → guarda cookie (30 días). SIN cuenta o login
          FALLIDO → FALLBACK a la cuenta del scraper
          (scraper_state.session_cookie / PB_REPORT_*) con
          resolved_via='scraper_fallback'.</step>
        <step>4. POST /api/reports/&lt;id&gt;/resolve multipart con
          resolved=true, notes, image (cookie del paso 3). Éxito (200
          JSON) → push_status='ok'. Respuesta HTML (login) → re-login 1
          vez y reintenta (AF9.2). 404 → el reporte ya no existe en la
          web → push_status='failed' con motivo. 5xx/red →
          push_status='failed' (se reintenta en F9.9).</step>
        <step>5. UPDATE scraped_reports (aunque el push falle — el CMMS
          es fuente de verdad local, decisión 9.28): resolved=true,
          resolved_source='cmms', resolved_at=now(),
          resolved_by=&lt;pb_username usado&gt;, resolved_by_cmms=&lt;usuario
          CMMS&gt;, resolution_notes, cmms_evidence_path,
          resolve_push_status, resolve_push_error, resolved_via.</step>
        <step>6. Respuesta { ok, push_status } → toast "Reporte
          resuelto" (+ aviso "se reintentará el cierre en la web" si
          failed) → cerrar M9.6 → refresh V9.7 (la tarjeta
          desaparece).</step>
      </steps>
      <rules>La foto es OBLIGATORIA (la web responde "Falta la foto.");
        notas obligatorias; UNA foto por resolve; el reporte sale de la
        bandeja aunque el push esté pendiente (se reintenta solo); si el
        reporte fue exportado a daños entre M9.5 y el submit, el resolve
        sigue siendo válido (no crea ni toca damage_reports — decisión
        9.24).</rules>
      <tables written="[scraped_reports](BD/scraped_reports.md), [external_sessions](BD/external_sessions.md), [ot_evidencias] (storage)" read="[external_accounts](BD/external_accounts.md), [scraped_reports](BD/scraped_reports.md)"/>
    </flow>

    <flow id="F9.9" name="Reintento de push pendiente + fallback de credenciales" actor="sistema (dentro de report-sync, cada 60 s)">
      <entry>Paso 5 de F9.1: scraped_reports con resolve_push_status IN
        ('pending','failed') AND resolved_source='cmms'.</entry>
      <steps>
        <step>1. Por cada reporte pendiente (ordenado por resolved_at
          asc, tope por corrida p.ej. 50): obtiene sesión — mismo
          procedimiento del paso 3 de F9.8 (cuenta del usuario →
          fallback scraper).</step>
        <step>2. Reenvía el multipart (resolved=true, notes =
          resolution_notes, image = descarga de cmms_evidence_path desde
          ot_evidencias) → 'ok' limpia resolve_push_error.</step>
        <step>3. Sigue fallando → deja 'failed' + resolve_push_error
          (visible en S9.1); la siguiente corrida (60 s) reintenta. Un
          404 definitivo (reporte borrado en la web) → NO se reintenta en
          bucle: queda 'failed' con motivo "no existe en la web" para
          revisión manual.</step>
      </steps>
      <rules>Fallback de credenciales también aplica aquí (9.18);
        resolved_via registra si alguna vez se usó el scraper; jamás
        pierde la resolución local (el CMMS ya la tiene — 9.28).</rules>
      <tables written="[scraped_reports](BD/scraped_reports.md), [external_sessions](BD/external_sessions.md)" read="[scraped_reports](BD/scraped_reports.md), [external_accounts](BD/external_accounts.md), [scraper_state](BD/scraper_state.md)"/>
    </flow>

    <flow id="F9.10" name="Asignación del reporte a un usuario de Mantenimiento" actor="Administrador / Mantenimiento (M9.5) → Edge Function report-assign">
      <entry>M9.5 (paso detalle) → bloque "Asignar a" (decisión 9.30):
        select de usuarios del grupo Mantenimiento + botón "Asignar".
        Roles: administrador | mantenimiento (requireActor — el técnico
        recibe 403).</entry>
      <steps>
        <step>1. Al abrir M9.5 con rol habilitado → GET
          /functions/v1/report-assign?action=list (JWT del usuario) →
          la EF valida requireActor(admin | mantenimiento) → obtiene la
          sesión de la web con la identidad del usuario (mismo paso 3 de
          F9.8: external_accounts → external_sessions → login →
          fallback scraper) → GET /api/users/assignable con cookie
          pb_session → 307/login o HTML → re-login 1 vez y reintenta →
          devuelve {users:[{username,displayName,cargo}]} filtrando el
          grupo id="maintenance" (la web responde {groups:[…]} con 15
          grupos; el CMMS normaliza).</step>
        <step>2. El front puebla el Select (displayName — cargo) y
          habilita "Asignar". Si la lista falla → select deshabilitado
          con aviso; M9.5 y Resolve siguen operativos (AF9.14).</step>
        <step>3. Clic "Asignar" → POST /functions/v1/report-assign con
          {reportId, assignedTo:["&lt;username&gt;"]} (JWT) → la EF
          re-valida server-side el reporte (no existe → 404; resolved =
          true → 409 "ya resuelto") → PATCH /api/reports/&lt;id&gt;/assign
          con cookie pb_session y body {"assignedTo":["&lt;username&gt;"]}
          (redirect: "manual"; manejo idéntico a pushResolve: HTML de
          login → re-login 1 vez y reintenta — AF9.2; 404 → not_found;
          5xx/red → error).</step>
        <step>4. Éxito (200 JSON {report:{…,assignedTo,assignedAt,
          assignedBy}}) → la EF responde {ok, report} → front:
          toast.success "Reporte asignado a X" + indicador "Asignado a:
          X · fecha" en M9.5. El modal PERMANECE abierto (se puede seguir
          a Resolve). Fallo → toast.error con el mensaje de la EF, sin
          indicador.</step>
      </steps>
      <rules>La asignación NO cambia el estado del reporte (sigue
        resolved = false), NO bloquea Resolve ni el export, y NO se
        persiste en el CMMS: es 100% un push a la web (decisión 9.30) —
        el próximo sync (60 s) refresca raw.assignedTo y el indicador se
        re-inicializa solo. Reasignar un reporte ya asignado es válido
        (el endpoint de la web recibe el array assignedTo). Sin eventos
        T2 ni notificaciones: el usuario asignado NO recibe aviso del
        CMMS.</rules>
      <tables written="(sin escritura en BD — la asignación vive solo en la web externa)" read="[scraped_reports](BD/scraped_reports.md) (re-validación), [external_accounts](BD/external_accounts.md), [external_sessions](BD/external_sessions.md), [scraper_state](BD/scraper_state.md) (sesión pb_session)"/>
    </flow>

  </flows>

  <alternative_flows>
    <note>Flujos alternativos y de error de la iteración de edición
      (F9.8/F9.9/F9.10). Cada uno indica detección → comportamiento →
      estado final.</note>

    <alt id="AF9.1" name="Usuario sin cuenta externa vinculada">
      <detect>external_accounts(user_id) no existe o is_active =
        false.</detect>
      <behavior>Fallback a la cuenta del scraper (paso 3 de F9.8):
        login con PB_REPORT_* si su cookie caducó.</behavior>
      <final>Resolución EXITOSA con resolved_via='scraper_fallback'; la
        tarjeta sale de V9.7; S9.1 resalta la fila en rojo para que el
        admin vincule la cuenta.</final>
    </alt>

    <alt id="AF9.2" name="Cookie pb_session expirada en pleno resolve">
      <detect>La web responde 200 con HTML de login (NO 401 — decisión
        9.25) en vez de JSON.</detect>
      <behavior>Re-login con las credenciales del paso 3 (usuario o
        fallback) → guarda la cookie nueva → REINTENTA el POST /resolve
        una sola vez.</behavior>
      <final>Si el reintento pasa → push_status='ok'. Si el re-login
        falla → AF9.3.</final>
    </alt>

    <alt id="AF9.3" name="Credenciales inválidas / login rechazado">
      <detect>POST /api/login responde credenciales rechazadas (no 303)
        para la cuenta del usuario.</detect>
      <behavior>Se descarta esa cuenta y se intenta el FALLBACK
        scraper. Si el fallback también falla → el resolve NO cierra en
        la web.</behavior>
      <final>Resolución local igual (paso 5 de F9.8) con
        resolve_push_status='failed' + resolve_push_error → F9.9
        reintentará cada 60 s (puede sanear solo si el admin corrige la
        cuenta en S9.1). El usuario ve toast de éxito con
        advertencia.</final>
    </alt>

    <alt id="AF9.4" name="La web externa está caída (5xx / red)">
      <detect>Fetch a /api/reports/…/resolve lanza red error o
        devuelve 5xx.</detect>
      <behavior>Mismo camino que AF9.3 (push_status='failed', resolución
        local completa).</behavior>
      <final>F9.9 reintenta cada 60 s hasta 'ok'; si la web vuelve,
        se cierra solo sin intervención del usuario.</final>
    </alt>

    <alt id="AF9.5" name="Reporte ya resuelto en la web entre M9.5 y el submit">
      <detect>report-sync trae resolved=true (y resolved_source IS NULL)
        mientras el usuario tenía M9.6 abierto; o el POST /resolve de la
        web responde error de estado.</detect>
      <behavior>La tarjeta desaparece de V9.7 con el próximo refresh
        (60 s); si el usuario igual envía, la re-validación del paso 1 de
        F9.8 (resolved = false) responde 409.</behavior>
      <final>Toast informativo "el reporte ya fue resuelto" + refresh;
        SIN doble registro (resolved_source sigue 'web').</final>
    </alt>

    <alt id="AF9.6" name="Imagen original (image_url) no accesible">
      <detect>&lt;img&gt; dispara onError (Blob caído o URL
        cambiada).</detect>
      <behavior>El modal M9.5 muestra placeholder "imagen no disponible"
        (mismo patrón que archivos con retención en M2); el resto de la
        información sigue visible y Atender/Resolve funcionan igual — la
        foto de RESOLUCIÓN es una subida nueva, no depende de
        image_url.</behavior>
      <final>Resolución normal; queda el pendiente de espejo en Storage
        (out_of_scope).</final>
    </alt>

    <alt id="AF9.7" name="Foto inválida o notas vacías (validación cliente)">
      <detect>Al enviar M9.6: notes con solo espacios, archivo que no es
        imagen, &gt; 5 MB, o sin archivo.</detect>
      <behavior>Validación ANTES del fetch (fileSizeError + trim):
        error inline en el campo + sin llamada al server (patrón
        localError de close-dialog).</behavior>
      <final>Nada cambia; el form conserva lo ya escrito.</final>
    </alt>

    <alt id="AF9.8" name="Sesión del CMMS expirada (401) en el resolve">
      <detect>apiFetch recibe 401 de /functions/v1/report-resolve.</detect>
      <behavior>Comportamiento genérico de lib/auth.ts: refreshSession →
        reintento 1 vez → si falla, logout forzado a '/'.</behavior>
      <final>Si el refresh salva: el resolve continúa normal; si no, el
        usuario re-login y rehace el paso (el form se perdió —
        aceptable).</final>
    </alt>

    <alt id="AF9.9" name="Rol sin permiso (calidad / sin roles)">
      <detect>Guard RequireAppReports en App.tsx redirige antes de
        entrar; report-resolve responde 403 si el JWT no tiene el
        rol.</detect>
      <behavior>Ninguna UI de resolución es accesible; el server jamás
        acepta el resolve sin rol.</behavior>
      <final>Sin cambios de estado.</final>
    </alt>

    <alt id="AF9.10" name="Doble click / dos usuarios atienden el mismo reporte">
      <detect>El segundo submit llega cuando resolved ya es true
        (re-validación paso 1 de F9.8) o el UPDATE matching resolved =
        false no encuentra filas.</detect>
      <behavior>409 "ya resuelto" al segundo; solo se aplica el primer
        resolve (candado lógico en la re-validación + UPDATE
        condicional).</behavior>
      <final>Un solo resolved_at/resolved_by_cmms; sin carreras de
        escritura (PostgREST + service role serializan por fila).</final>
    </alt>

    <alt id="AF9.11" name="Export a daños en paralelo (acciones independientes)">
      <detect>Un admin exporta (F9.3) un reporte que un técnico tenía en
        M9.6.</detect>
      <behavior>El resolve continúa: NO toca damage_reports; el export NO
        resuelve en la web (decisión 9.24). La tarjeta sale de V9.7 por
        cualquiera de los dos motivos (resuelto O exportado).</behavior>
      <final>scraped_reports puede tener damage_exported_at Y
        resolved_source='cmms' a la vez — coexistente, sin
        conflicto.</final>
    </alt>

    <alt id="AF9.12" name="La foto de la web externa tiene fotos de resolución en raw">
      <detect>raw.resolutionImageUrl u otros campos de resolución
        previa.</detect>
      <behavior>Solo lectura en M9.5 (se muestran como "resolución en la
        web"); el resolve del CMMS SIEMPRE sube su propia
        foto.</behavior>
      <final>Sin escritura.</final>
    </alt>

    <alt id="AF9.13" name="Rol sin permiso para asignar (técnico / calidad)">
      <detect>Un usuario con rol técnico (o sin rol admin|mantenimiento)
        abre M9.5 en V9.7.</detect>
      <behavior>El bloque "Asignar a" NO se renderiza (solo lectura: si
        raw.assignedTo existe se muestra el indicador). Si se llama
        igualmente a report-assign → 403 "No tiene permiso para esta
        operación" (requireActor server-side, no se confía en el
        front).</behavior>
      <final>Sin asignación; Atender/Resolve siguen funcionando igual
        (F9.8 es independiente).</final>
    </alt>

    <alt id="AF9.14" name="Lista de usuarios o push de asignación fallan">
      <detect>GET /api/users/assignable o PATCH /api/reports/&lt;id&gt;/assign
        devuelven 5xx / error de red, o la web responde HTML de login
        tras el re-login.</detect>
      <behavior>Lista caída → select deshabilitado con aviso breve, sin
        bloquear M9.5 ni M9.6. Push caído → toast.error con el mensaje y
        SIN indicador "Asignado a" (no se inventa estado local: el CMMS
        no persiste la asignación). Sesión expirada → la EF
        reintenta con re-login UNA vez (patrón AF9.2) y solo si vuelve a
        fallar se reporta el error.</behavior>
      <final>Estado del reporte intacto (resolved = false); reintento
        manual del usuario (volver a presionar Asignar).</final>
    </alt>

    <alt id="AF9.15" name="Asignación rechazada por la web (404 / 409)">
      <detect>La EF recibe 404 (reporte ya no existe en la web) o 404
        interno del report-local (resolved = true entre M9.5 y el clic) →
        409 "ya resuelto".</detect>
      <behavior>409 → toast.error "El reporte ya fue resuelto" y la
        tarjeta sale de V9.7 en el próximo refresh (60 s). 404 →
        toast.error "ya no existe en la web"; la fila local queda como
        está hasta que report-sync la reconcilie.</behavior>
      <final>Sin asignación registrada; sin escritura local.</final>
    </alt>

  </alternative_flows>

  <cross_module_flows>
    <from module="2">F9.3 inserta en damage_reports con
      origin='external_app' + external_ref (CHECK ya existente — no se
      toca el M2): aterriza en la bandeja V2.4 como pending_review con
      location = habitación (asset_id NULL habilitado por la migración
      20261022). Los triggers de auditoría y Evento 5 existentes cubren el
      alta; la revisión (convertir/descartar) es 100% del M2 sin
      cambios. NUEVO (9.21): la evidencia de resolución del CMMS sube al
      bucket ot_evidencias del M2 con la MISMA política del
      bucket (service role inserta; lectura por RLS existente) pero en
      una carpeta por report_id — sin fila en wo_evidence (su CHECK
      exige OT o damage_report).</from>
    <from module="T1">login-custom/auth-refresh reutilizados por la
      sección /app/externos de apps/web (misma lib/auth.ts — sin copias);
      el acceso exige has_role('administrador'), excepto
      "Reportes no resueltos" que también abre para mantenimiento
      (unificación) y V9.7 "Reportes del App" que abre para admin +
      mantenimiento + técnico (guard nuevo RequireAppReports — decisión
      9.22); se crea 1 fila en users SIN rol —
      usuario sistema "Reportes Externos" para reported_by (script estilo
      create-admin.mjs, decisión 9.9). external_accounts hace FK a
      users(id) (usuarios reales del CMMS).</from>
    <from module="T2">SIN eventos nuevos (catálogo 1–12 intacto, sin
      filas en notification_config): el email semanal es mecanismo propio
      con report_settings (mismo razonamiento que la decisión 7.7 de
      M7).</from>
    <from module="7">report-email reutiliza el patrón de
      send-scheduled-report (verificación JWT admin + vía Brevo + pg_cron)
      y el utilitario de export si se pide (F7.3); el KPI "OTs por origen"
      de M7 ya contempla origin='external_app' (el "futuro" de la spec
      queda materializado).</from>
    <to module="T3">audit_log recibe los CRUD de report_labels, los
      UPDATE de report_settings y el CRUD de external_accounts (module
      configuration, triggers fn_audit_row / entity_type
      external_account); el export queda auditado por el trigger de
      damage_reports (fn_audit_damage_reports, entidad "Reporte de daño
      #N"); los resolve se distinguen en scraped_reports
      (resolved_by_cmms + resolved_at).</to>
  </cross_module_flows>

  <notifications>
    <event_changes>SIN eventos nuevos — el catálogo T2 queda intacto; el
      módulo no añade filas en notification_config ni notification_log ni
      envía push.</event_changes>
    <email_semanal>Email semanal con Brevo = mecanismo propio (decisión
      9.7), configurable en V9.6 — igual que los reportes programados de
      M7 están separados de las notificaciones.</email_semanal>
    <evento5_heredado>El export a damage_reports dispara el Evento 5
      EXISTENTE del M2 (correo inmediato de reporte de daño a
      Mantenimiento) — comportamiento heredado y deseado, sin
      cambios.</evento5_heredado>
    <no_push>El tablero no genera push; la "alerta" es la propia sección
      V9.2 + V9.7 (bandeja con polling 60 s) + el email semanal.</no_push>
  </notifications>

  <supabase_mapping>
    <tables written="[scraped_reports](BD/scraped_reports.md), [scraped_report_labels](BD/scraped_report_labels.md), [report_labels](BD/report_labels.md), [scraper_runs](BD/scraper_runs.md), [scraper_state](BD/scraper_state.md), [report_settings](BD/report_settings.md), [external_accounts](BD/external_accounts.md), [external_sessions](BD/external_sessions.md), [damage_reports](BD/damage_reports.md) (F9.3), [audit_log](BD/audit_log.md) (triggers)" read="[scraped_reports](BD/scraped_reports.md), [scraped_report_labels](BD/scraped_report_labels.md), [report_labels](BD/report_labels.md), [scraper_runs](BD/scraper_runs.md), [report_settings](BD/report_settings.md), [external_accounts](BD/external_accounts.md), [users](BD/users.md) (usuario sistema), [user_roles](BD/users.md) (verif roles), [damage_reports](BD/damage_reports.md) (dedup + link)"/>
    <rls>
      report_labels: SELECT = has_role('administrador') OR
        has_role('mantenimiento') OR has_role('tecnico') (chips en V9.2 /
        V9.7 — decisión 9.29); INSERT/UPDATE/DELETE = solo
        has_role('administrador') (CRUD del tablero). ·
      scraped_reports: SELECT = has_role('administrador') OR
        has_role('mantenimiento') OR has_role('tecnico') (V9.7 lee con
        estos roles — decide 9.22); INSERT/UPDATE solo service
        role (el resolve pasa por report-resolve; sin policy de UPDATE
        para authenticated); DELETE prohibido. ·
      scraped_report_labels: SELECT = has_role('administrador') OR
        has_role('mantenimiento') OR has_role('tecnico') (misma regla que
        scraped_reports — decisión 9.29); INSERT/DELETE = administrador
        (picker manual — F9.6, en solo lectura para el resto); el service
        role escribe sin policy (bypass en F9.2); UPDATE no aplica (o
        existe o no). ·
      scraper_runs: SELECT = administrador; INSERT = solo service role;
        UPDATE/DELETE prohibidos (append-only — log del job). ·
      scraper_state: RLS habilitado SIN policies para authenticated →
        solo service role (la cookie pb_session es secreta; ni el admin la
        lee). ·
      report_settings: SELECT/UPDATE = administrador; la fila la siembra
      la migración (sin INSERT/DELETE para authenticated). ·
      external_accounts: SIN policies para authenticated → solo service
        role escribe (CRUD vía Edge Function report-accounts con JWT
        admin y cifrado PB_ENCRYPT_KEY — 9.18); lectura admin por la
        función SECURITY DEFINER fn_v9_external_accounts() (columnas
        seguras + estado de sesión, jamás pb_password_enc). ·
      external_sessions: RLS habilitado SIN policies → solo service
        role (mismo razonamiento que scraper_state: la cookie pb_session
        es secreta).
    </rls>
    <cron>'* * * * *' (cada 60 s — decisión 9.19) → report-sync (scrape
      + LLM + reintento de pushes, F9.1/F9.9) ·
      '0 13 * * 1' (lunes 7:00 AM UTC-6) → report-email (semanal,
      decisión 9.7) — ambos vía cron.schedule + net.http_post, patrón
      M1–M7.</cron>
    <edge_functions>
      report-sync (--no-verify-jwt, invocada por pg_cron con service
        key): F9.1 + F9.2 + F9.9. ·
      report-export (REQUIERE JWT — invocada desde el tablero): F9.3,
        valida rol administrador server-side. ·
      report-email (--no-verify-jwt para el cron; acción send_now REQUIERE
        JWT admin — patrón dual de send-scheduled-report): F9.5. ·
      report-resolve (REQUIERE JWT — invocada desde V9.7): F9.8,
        valida rol admin|mantenimiento|tecnico (requireActor), recibe
        multipart (reportId, notes, image), sube la foto a
        ot_evidencias, hace el write-back a la web con las credenciales
        del usuario (fallback scraper) y actualiza scraped_reports. ·
      report-accounts (REQUIERE JWT admin — invocada desde S9.1/M9.7):
        CRUD de external_accounts con cifrado/descifrado AES-GCM
        (PB_ENCRYPT_KEY) y validación de rol administrador
        server-side. ·
      report-assign (REQUIERE JWT — invocada desde M9.5): F9.10, valida
        requireActor(admin | mantenimiento), proxy de la web externa —
        ?action=list → GET /api/users/assignable (grupo maintenance) y
        POST {reportId, assignedTo} → PATCH /api/reports/&lt;id&gt;/assign —
        con la sesión pb_session del usuario (fallback scraper) y SIN
        escritura en el CMMS (la asignación vive solo en la web).
    </edge_functions>
    <storage>Bucket EXISTENTE ot_evidencias para la evidencia de
      resolución (decisión 9.21): carpeta &lt;report_id&gt;/ — subida por
      report-resolve (service role), lectura por RLS del bucket
      existente; SIN fila en wo_evidence y SIN bucket nuevo. Las fotos
      originales siguen solo por URL pública de la web (Vercel
      Blob).</storage>
    <sequences>Sin sequences nuevas (sin códigos autogenerados; la PK de
      scraped_reports es el UUID de la web; external_accounts usa el PK
      de users).</sequences>
    <no_push>FCM no aplica (sin eventos).</no_push>
  </supabase_mapping>

  <open_pending_items>
    <item>Ampliar semilla / histórico completo (decisión 9.2) si se
      necesita más tendencia en V9.3.</item>
    <item>Zona horaria del cron semanal: asumida UTC-6 ('0 13 * * 1') —
      confirmar con el hotel.</item>
    <item>RESUELTO (unificación) — lib/auth.ts ya no se copia: el módulo
      vive en apps/web y usa su auth directamente (el extraerlo a
      packages/shared dejó de hacer falta).</item>
    <item>Export del Explorador/Estadísticas a PDF/Excel (utilitario F7.3
      ya existente) si el usuario lo pide.</item>
    <item>Alerta inmediata de reportes urgentes nuevos (hoy: tablero +
      email semanal) y re-evaluar export automático.</item>
    <item>Refinar descripciones de etiquetas con operación real
      (precisión LLM) y, si crece, subir el tope llm_max_per_run.</item>
    <item>PASAR A COMPRA: endpoint de la web externa pendiente —
      ÚLTIMO paso de la iteración; el botón queda en la tarjeta sin
      acción (AF/decisión 9.22).</item>
    <item>RESUELTO (e2e 07-dic): el JSON de éxito del POST /resolve es
      816 B con forma {report:{id, resolved, resolvedAt, resolvedBy,
      resolutionImageUrl, resolutionNotes, attempts[]}} — el estimado
      de351 B era bajo. Verificado además con header X-Pb-User del
      usuario real. CORRECCIÓN de9.17: la ruta real verificada es
      POST /api/reports/&lt;id&gt;/resolve (la de purchases devolvía
      [404] Solicitud no encontrada. para cualquier reporte).</item>
    <item>RESUELTO (e2e 08-dic): la cuenta PB_REPORT_* (hoy cmms.pb —
      secrets PB_REPORT_* = SCRAPPER_USER/SCRAPPER_PASSWORD de .env.local)
      sí tiene permiso de resolve en la web — fallback probado de
      extremo a extremo cerrando un reporte sin cuenta vinculada
      (supervisor@mail.com): resolved_via='scraper_fallback',
      push_status='ok', X-Pb-User=cmms.pb en la web. Nota: PB_REPORT_*
      es también la identidad del scraper de lectura cada 60 s; si se
      cambia, invalidar scraper_state.session_cookie para forzar
      re-login.</item>
    <item>Alta de cuentas externas por admin antes del roll-out; si
      crece el uso del fallback, evaluar aviso por email (Brevo) en vez
      de solo el resaltado en S9.1.</item>
    <item>Rate limit / cuota: el login por usuario en cada resolve
      (cuando caduca la cookie) suma llamadas a /api/login — si la web
      limita, cachear más agresivamente.</item>
  </open_pending_items>

</module>
```
