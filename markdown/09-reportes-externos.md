# Módulo 9: Reportes Externos — Spec Detallado

> **Origen:** requerimiento del cliente — integración con la app web externa de reportes de incidencias (`playa-blanca-reportes.vercel.app`); resuelve el pendiente "integración por API con la app web externa" de `00-proyecto-general.md`.
> **Entregables:** este spec · **Flujos/Interfaces:** [09-reportes-externos-flujos.md](09-reportes-externos-flujos.md) · **Tablas BD (6 nuevas):** [report_labels](BD/report_labels.md) · [scraped_reports](BD/scraped_reports.md) · [scraped_report_labels](BD/scraped_report_labels.md) · [scraper_runs](BD/scraper_runs.md) · [scraper_state](BD/scraper_state.md) · [report_settings](BD/report_settings.md)
> **Compartidas:** [audit_log](BD/audit_log.md) (module `configuration`) · [users](BD/users.md) (usuario sistema) · [user_roles](BD/users.md) (verificación de rol admin) — **escritura hacia otro módulo:** [damage_reports](BD/damage_reports.md) (export manual, F9.3)

```xml
<module id="9" name="Reportes Externos" type="operativo">

  <goal>Sincronizar periódicamente los reportes de la app web externa de
    Playa Blanca, clasificarlos con Gemini en etiquetas configurables por el
    usuario (multi-etiqueta, TODOS los reportes etiquetados), exponer en el
    CMMS (sección /app/externos, rol Administrador) la vista
    "Reportes no resueltos" como candidatos a EXPORT MANUAL a damage_reports
    del CMMS, más estadísticas con drill-down, explorador de reportes y
    email semanal. Infraestructura $0 (Supabase + Brevo + Gemini
    free).</goal>

  <decisions_taken>
    <decision n="9.1">INTEGRACIÓN = SCRAPE HTTP PURO, SIN API PROPIA NI
      PLAYWRIGHT (user entregó credenciales de la web): el job hace POST
      /api/login (form-urlencoded username/password/next) → 303 + cookie
      `pb_session` (30 días, HttpOnly) → GET /api/reports con la cookie →
      JSON `{ reports: [...] }` (8,401 reportes, 7.3 MB, rango 2026-06-12 →
      actual — verificado en sesión). La web externa es de SOLO LECTURA: no
      se modifica ni se le agregan endpoints. Re-login automático cuando la
      cookie expira (scraper_state).</decision>
    <decision n="9.2">SEMILLA = ÚLTIMOS 100 REPORTES + SOLO NUEVOS A PARTIR
      DE LA FECHA (user: "toma los ultimos 100 solamente. Tomaremos en
      cuenta solo los que surjan a la fecha"): la primera corrida inserta
      los 100 más recientes —cubren los pendientes actuales, así el export
      funciona desde el día 1— y fija un corte de fecha; los ~8,300
      restantes se ignoran. En adelante solo entran reportes NUEVOS (no
      existentes y con createdAt ≥ corte).</decision>
    <decision n="9.3">MULTI-ETIQUETA Y TODOS LOS REPORTES ETIQUETADOS
      (user: "varias etiquetas por reporte" + "todos los reportes deben ser
      etiquetados"): relación N:M en scraped_report_labels; el prompt de
      Gemini obliga a asignar ≥ 1 etiqueta del catálogo activo con fallback
      a la etiqueta "Otros"; el LLM SOLO AGREGA etiquetas (nunca borra) y
      solo toca reportes con `llm_classified_at IS NULL`; las asignaciones
      manuales (`source='manual'`) se preservan en cualquier
      reclasificación.</decision>
    <decision n="9.4">ETIQUETAS CONFIGURABLES POR EL USUARIO (user: "debo
      poder registrar las etiquetas en las que quiero que se dividan los
      reportes"): CRUD completo en el tablero sobre report_labels (nombre
      único, descripción para el LLM, toggle `damage_eligible`, toggle
      `is_active`) con seed de 11 etiquetas —4 no elegibles: Toallas,
      Lencería, Limpieza, Amenidades; 7 elegibles incluyendo el fallback
      "Otros"—. Cambios auditados en audit_log (module
      `configuration`).</decision>
    <decision n="9.5">EXPORT MANUAL — SECCIÓN "REPORTES NO RESUELTOS"
      (user: "no se hara automatico... el usuario podra elegir los reportes
      que desea"): tarjetas con antigüedad &gt; report_settings.min_age_hours
      (5) + `resolved = false` + sin exportar + (≥ 1 etiqueta con
      `damage_eligible = true` —opción B del user— o sin etiqueta aún,
      transitoria). El usuario selecciona las que quiera → Edge Function
      report-export RE-VALIDA server-side (edad, estado, elegibilidad,
      dedup) → INSERT en damage_reports con `origin='external_app'`,
      `external_ref` = UUID de la web, `location` = roomNumber (asset_id
      NULL — vale el CHECK `dr_asset_or_location`), `reported_by` =
      usuario sistema, `status='pending_review'` → el CMMS lo trata como
      cualquier reporte de daño (bandeja V2.4). Dedup en 3 frentes: filtro
      en UI + validación en servidor + NOT EXISTS sobre `external_ref` —
      jamás se re-exporta un reporte.</decision>
    <decision n="9.6">TABLERO = APLICACIÓN SEPARADA CON EL LOGIN DEL CMMS
      (user: "no puedo ingresar usando el sistema de login del cmms? con un
      rol de administrador"): nuevo workspace `apps/dashboard` (proyecto
      Vercel aparte) que reutiliza login-custom/auth-refresh (lib/auth.ts)
      — SIN contraseña estática nueva. Todas las tablas del módulo con RLS
      `has_role('administrador')`; el front NUNCA lleva la service role key
      (proxy same-origin a Supabase igual que apps/web: rewrites vercel.json
      + proxy de Vite en dev).
      ACTUALIZADO (unificación 2026-12): el tablero pasó a ser la sección
      /app/externos de apps/web y apps/dashboard + su proyecto Vercel se
      eliminaron — ver ui_changes.</decision>
    <decision n="9.7">EMAIL SEMANAL CON DESTINATARIOS EN PANTALLA DE
      CONFIGURACIÓN (user: "frecuencia semanal" + "Colocar como opcion en la
      pantalla de configuracion"): pg_cron lunes 7:00 AM hora local
      (asumido UTC-6 → `0 13 * * 1`) → Edge Function report-email → correo
      Brevo en HTML (sin adjunto) con el resumen semanal. Destinatarios,
      activación y parámetros viven en report_settings (editables en V9.6);
      botón "Enviar ahora" que valida JWT + rol administrador server-side
      (patrón send-scheduled-report).</decision>
    <decision n="9.8">INFRAESTRUCTURA $0 — SOLO LO QUE YA EXISTE: el job
      corre en Supabase Edge Functions + pg_cron (mismo patrón que M1–M7),
      sync cada 30 min (`*/30 * * * *`), tablero en el CMMS (apps/web —
      sin Vercel desde la unificación), correos
      con Brevo (ya integrado), LLM con Gemini free tier (API key propia del
      user). LLM en LOTES con tope configurable (report_settings
      .llm_batch_size / llm_max_per_run) para no romper el rate limit del
      free tier: si llega cuota, queda registrado en scraper_runs y se
      reintenta en la siguiente corrida.</decision>
    <decision n="9.9">USUARIO SISTEMA PARA reported_by: fila exclusiva en
      public.users (sin rol — script estilo scripts/create-admin.mjs con
      service role) para que el export no dependa de quién hizo clic en el
      tablero; el origen real del reporte es la app externa.</decision>
    <decision n="9.10">AUDITORÍA: triggers fn_audit_row en report_labels
      (create/update/delete) y report_settings (update), module
      `configuration`, entity_type `report_label` / `report_settings`; el
      EXPORT queda auditado por el trigger existente de damage_reports
      (fn_audit_damage_reports) junto con el Evento 5 de notificación —
      comportamiento heredado del Módulo 2, sin eventos T2 nuevos.</decision>
  </decisions_taken>

  <scope>

    <source url="https://playa-blanca-reportes.vercel.app">
      <flow>Login POST /api/login (form-urlencoded: username, password,
        next=%2F) → 303 + Set-Cookie pb_session (Max-Age 2592000, HttpOnly)
        → GET /api/reports (cookie) → { reports: [...] }.</flow>
      <volumen>8,401 reportes · 7.3 MB · ~3.8 s · rango 2026-06-12 →
        actual · 13 pendientes al momento de la prueba.</volumen>
      <fields>id (UUID — clave de dedup), description, imageUrl,
        roomNumber, urgent, createdBy, createdAt, resolved, resolvedAt,
        resolvedBy, resolutionNotes, attempts[], assignedTo/At/By,
        notified30m/1h/3h.</fields>
      <access>Solo fetch nativo (Edge Function en Deno) — el endpoint ya
        devuelve JSON, sin Playwright ni scraping de HTML.</access>
    </source>

    <ingesta>
      <seed>Primeras corridas: últimos 100 por createdAt desc; fija
        seed_cutoff_at y marca seed_completed (scraper_state).</seed>
      <ongoing>Corridas siguientes: INSERT de no existentes con
        createdAt ≥ corte; UPDATE de existentes (resolved, resolvedAt,
        resolutionNotes, attempts...) — los reportes se resuelven en la web
        externa entre corridas.</ongoing>
      <dedup>PK de scraped_reports = id de la web (UUID) → upsert
        ON CONFLICT (id).</dedup>
    </ingesta>

    <classification>
      <model>Gemini free tier (API key del usuario como secreto
        GEMINI_API_KEY).</model>
      <catalogo>report_labels activas (name + description) como catálogo
        del prompt; obliga ≥ 1 etiqueta; fallback 'Otros'.</catalogo>
      <batching>Lotes de llm_batch_size (default 50) con tope
        llm_max_per_run (default 200) por corrida; SOLO filas con
        llm_classified_at IS NULL (nuevos + reclasificados).</batching>
      <on_quota>Rate limit / cuota → se registra en scraper_runs (status
        'partial' + error) y la siguiente corrida reintenta.</on_quota>
      <manual>Picker en tarjeta o explorador (M9.1) →
        scraped_report_labels source='manual'; quitar la última etiqueta
        devuelve el reporte a la cola del LLM (llm_classified_at = NULL) —
        mantiene el invariante "todos etiquetados" sin bloquear al
        usuario.</manual>
    </classification>

    <export>
      <filter>antigüedad &gt; min_age_hours (5) + resolved=false + sin
        exportar + (≥ 1 etiqueta elegible O sin etiqueta aún).</filter>
      <server_validation>report-export re-valida TODO antes de insertar
        (nunca confiar en el front): edad, estado, ≥ 1 etiqueta
        damage_eligible, dedup external_ref.</server_validation>
      <insert>damage_reports: origin='external_app', external_ref,
        location=roomNumber, reported_by=usuario sistema,
        status='pending_review' → bandeja V2.4 del M2 + Evento 5 +
        auditoría (triggers existentes, sin cambios).</insert>
      <post>UPDATE scraped_reports.damage_exported_at /
        damage_report_id; la tarjeta sale de "Reportes no resueltos" y
        queda marcada "Exportado" en el Explorador con el enlace al
        reporte del CMMS.</post>
    </export>

    <dashboard>apps/web → /app/externos/* (misma Vite + React app del
      CMMS): login CMMS → V9.1 Estado · V9.2 Reportes no resueltos ·
      V9.3 Estadísticas · V9.4 Explorador · V9.5 Etiquetas ·
      V9.6 Ajustes.</dashboard>

    <email>HTML inline (sin adjunto): totales de la semana, conteo por
      etiqueta, no resueltos &gt; 5 h, top habitaciones; destinatarios de
      report_settings; skipped si está desactivado o sin destinatarios.
      Último envío visible en Configuración (last_email_*).</email>

  </scope>

  <ui_changes>
    <change>Unificación (2026-12): el módulo vive en apps/web bajo
      /app/externos/* — grupo "Reportes Externos" en el menú lateral
      (rol Administrador ve las 6 vistas; mantenimiento solo "Reportes no
      resueltos"). El antiguo workspace apps/dashboard y su proyecto Vercel
      fueron eliminados.</change>
    <change>El KPI "OTs por origen" de M7 ya soporta
      origin='external_app' (el "futuro" de la spec queda
      materializado).</change>
  </ui_changes>

  <config_and_scheduling>
    <secrets supabase="PB_REPORT_USERNAME, PB_REPORT_PASSWORD, GEMINI_API_KEY, BREVO_API_KEY (ya existente)">
      Credenciales de la web externa (frank.mendoza) y key de Gemini como
      secretos de Supabase — nunca en el repo ni en el front.</secrets>
    <secrets front="VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY">
      Solo anon key en apps/web: todo pasa por RLS; sin service role en
      el bundle.</secrets>
    <cron>pg_cron '*/30 * * * *' → net.http_post → report-sync (scrape +
      clasificación). · pg_cron '0 13 * * 1' (lunes 7:00 AM, UTC-6) →
      report-email (semanal). Mismo patrón cron.schedule de M1–M7.</cron>
    <deploy>migración m9 (tablas + seeds + RLS + crons) · supabase
      functions deploy report-sync report-export report-email · script de
      usuario sistema · build de apps/web (sin proyecto Vercel
      propio).</deploy>
  </config_and_scheduling>

  <acceptance>
    <case>Primera corrida: login OK, 100 reportes insertados, corte fijado;
      segunda corrida inserta SOLO nuevos (0 si no hubo altas) y actualiza
      cambios de estado (resueltos entre corridas).</case>
    <case>Todos los reportes quedan con ≥ 1 etiqueta tras la corrida (11
      seeds disponibles); 'Otros' se usa solo cuando nada aplica; crear una
      etiqueta nueva reclasifica los reportes sin etiqueta en la siguiente
      corrida.</case>
    <case>Reportes no resueltos: tarjeta de 6 h sin resolver con
      [Fugas de Agua, Toallas] SÍ aparece; con [Toallas, Limpieza] NO
      aparece; con solo etiquetas no elegibles NO aparece; el picker
      agrega/quita etiquetas y quitar la última recola el reporte.</case>
    <case>Export: selección múltiple → confirmación → INSERT con
      origin='external_app' + external_ref; reintentar el mismo reporte
      queda bloqueado (dedup); aparece en la bandeja V2.4 del CMMS en
      pending_review con location = habitación y el enlace visible en el
      Explorador.</case>
    <case>Email: "Enviar ahora" con JWT de admin → correo Brevo a los
      destinatarios de Configuración + last_email_* actualizado; con
      email_enabled=false o destinatarios vacíos → skipped sin enviar;
      sin JWT/admin → 401/403.</case>
    <case>RLS: un usuario no administrador no puede leer ni escribir las 6
      tablas; el tablero funciona con solo la anon key (sin service
      role).</case>
    <case>typecheck / lint / build de apps/web ✓.</case>
  </acceptance>

  <out_of_scope>
    <item>Los ~8,300 reportes históricos fuera de la semilla de 100
      (decisión 9.2) — ampliable si el usuario lo pide.</item>
    <item>Export automático a damage_reports (decisión 9.5 — hoy es
      manual, a elección del usuario).</item>
    <item>Modificar la web externa o exigirle una API (solo
      lectura).</item>
    <item>Descarga de fotos a Storage propio (se muestran por URL de la
      web externa).</item>
    <item>Notificaciones push o eventos T2 nuevos (solo tablero + email
      semanal).</item>
    <item>Integración con el PMS (exclusión permanente del
      proyecto).</item>
  </out_of_scope>

  <open_pending_items>
    <item>Ampliar la semilla o cargar histórico completo si se necesita
      más tendencia (hoy: 100 + nuevos — decisión 9.2).</item>
    <item>Zona horaria del cron semanal asumida UTC-6 ('0 13 * * 1') —
      confirmar con el hotel y ajustar el número si cambia.</item>
    <item>RESUELTO (unificación) — lib/auth.ts ya no se copia: el módulo
      vive en apps/web y usa su auth directamente (el extraerlo a
      packages/shared dejó de hacer falta).</item>
    <item>Refinar las descripciones de las etiquetas con la operación
      real (precisión del clasificador LLM).</item>
    <item>Alerta inmediata de reportes URGENTES nuevos (hoy: solo
      tablero + email semanal) y re-evaluar export automático con más
      confianza.</item>
    <item>Fotos: si la web externa cambia las URLs de Vercel Blob,
      evaluar espejo en Storage propio.</item>
  </open_pending_items>

</module>
```
