# SDD ledger — plan: docs/superpowers/plans/2026-12-18-etapa2-video.md
Ruling: sin worktree ni commits — el usuario pidió trabajar en la sesión sin commit/push; árbol ya con cambios sin commit — costo si mal: ninguno
Pre-flight: tareas 3-8 consumen perfiles/reglas/adaptador previos; interfaces del plan coherentes.
Task 1: complete (npm test 63/63)
Task 2: Ruling: sniffMedia con kinds=["image"] y basura sigue dando 415 (Etapa 1); 422 solo si se detecta otro tipo o kinds distintos — mantiene pruebas previas
Task 2: complete (npm test 73/73)
Task 3: Ruling: billableSeconds con duración de video ilegible cuenta 30 s (peor caso) — costo incierto no es cero; Ruling: Seedance 2.5 caps.imagesTotal 30 (image_with_roles total ≤30); defaults Seedance aspect adaptive (default de la ficha); Muse/Kling exclusive frames×references
Task 3: complete (npm test 91/91)
Task 4: complete (npm test 101/101)
Task 5: Ruling: input_hash de video excluye scene_revision (incluye sceneId, modo, catálogo, tarifa, refs con rol) — duplicados por contenido aunque se renombre la escena; Ruling: createQuote de imagen rechaza refs no-imagen (422) — endurecimiento mínimo
Task 5: complete (npm test 112/112)
Task 6: pasos 1-2 hechos (122/122); paso 3 Fable en curso
Task 7: Ruling: implementación escrita junto con el test sin ver RED antes; validado por mutación (2 mutaciones rompen tests) — costo si mal: bajo
Task 7: complete (npm test 127/127)
Task 6: revisión Fable hecha. Arreglados con TDD (tests/video-jobs-review.test.mjs 6/6): (1) period_key de release/charge = mes de la reserva (tope mensual); (2) completada sin salidas: guarda cuerpo crudo, attention=1, recoverJob re-consulta (solo GET); adaptador por job.kind (2b); (3) cota de costo >0; (6) attention de costo sin confirmar no se pisa; (10) escena movida de proyecto => quote_invalidated.
Task 6: minor (deferred): Fable#4 timeout POST descarta respuesta tardía; #5 persistOutcome ignora transition accepted tras cierre manual; #7 settleCharge sin transacción (se autocorrige); #8 moneda de cargo manual sin validar; #9 lock 120 s no se renueva en descargas largas (inocuo, uq_takes_output); #11 polling 404 permanente sin salida; #12 confirm_cost simultáneos. Notas para transporte real: redirect manual + 0 reintentos, Idempotency-Key, error.cause.code.
Task 6: complete (npm test 143/143)
Task 8: complete
Task 9: complete (check 56 files; npm test 143/143; browser verified: 6 models change slots, MP4+WAV+PNG uploads, quote/generate x2, compare, approve exclusive, stale badge after prompt edit, reload persistence, Actividad shows video jobs, console 0 errors; screenshots in .impeccable/review/)
Ruling: app.js is CRLF (not LF) — patches normalize EOL; public/*.js(other) LF.
Ruling: entering Producción saves the Escena prompt if it differs (so quote/takes see same) — cost: extra PUT on tab switch only when prompt changed.
Ruling: changing model resets params to defaults and drops refs the new model doesn't admit (status line says how many) — never silent.
Task 10: Ruling: sin prueba automática (el frontend no tiene arnés; TDD aplica al servidor, cuya ruta ya tiene 9 pruebas en Tarea 8) — verificado en navegador con evidencia — costo si mal: regresión de UI sin red de seguridad
Task 10: Ruling: «Usar este modelo» en Producción pasa por applyModel (la misma ruta que el selector manual: guarda la elección de la escena, reinicia parámetros, nunca cotiza ni genera) — consistente con elegir a mano — costo: un PUT de la escena
Task 10: Ruling: en la vista Video el botón es «Abrir en Producción con este modelo» (navega a la escena y aplica el modelo al entrar) porque el selector solo existe en Producción — costo si mal: un clic extra
Task 10: Ruling: «Usar como primer fotograma» con modelo que no admite primer fotograma o que lo excluye con referencias: avisa en el diálogo y no cambia nada (no quita referencias en silencio) — costo: el operador cambia de modelo a mano
Task 10: Ruling: «Recomendar modelos» guarda la escena activa antes de llamar (el servidor lee de BD) — costo: un PUT que sube la revisión de la escena
Task 10: complete (check 56 files; npm test 143/143; browser: reglas sin clave con mensaje claro, Lía simulada con route mock (Dato de la ficha / Opinión de Lía / Concesión), Usar este modelo, vista Video→Producción, primer fotograma sin escena (aviso) y con escena, clip Seedance generado con imagen simulada como primer fotograma; quotes/jobs/costs/takes 6/6/18/2 sin cambio tras clics de Lía; consola 0 errores; 1440 y 1180 sin desborde; capturas t10-*.png en .impeccable/review/)
Task 11: Ruling: PROGRESO.md y README/AGENTS están en LF en disco (no CRLF como decía la instrucción); se preservó el EOL real de cada archivo (ETAPAS.md y proveedores.md sí CRLF) — costo si mal: ninguno
Task 11: Ruling: ETAPAS.md línea 1 corregida (migraciones 003-005 ya estaban en el servidor) — dato ya registrado en la memoria; costo: ninguno
Task 11: pasos 1-3 hechos: docs actualizados; check 56 archivos; npm test 143/143; recorrido manual T9 (6 modelos/casillas, subidas MP4+WAV+PNG, rechazo 422 de audio de 0.5 s con motivo, cotizar/generar x2, comparar, aprobar exclusivo, obsoleta, recarga en Escena 2, Actividad) y T10 sin errores de consola; revisión Fable en curso
Final: revisión Fable del branch: 0 Critical, 5 Important, varios Minor. Re-graduados por efecto; entran al arreglo 1,2,3,4,5 y 8 (8 sube de Minor a Important: el aviso de pérdida de referencias se pisaba y el reinicio de parámetros no se anunciaba, contra «nada cambia en silencio»).
Final: fixed #4 Kling con fotogramas descartaba la proporción sin aviso — tests/video-rules.test.mjs «Kling con fotogramas avisa…» RED→GREEN (+ selector deshabilitado y nota en la UI), suite 145/145
Final: fixed #5 sniff aceptaba texto como MP3/MP4 (BOM UTF-16, «ID3»+texto, ftyp sin moov, marcas heic/M4A) — tests/media-sniff.test.mjs «texto disfrazado…» RED→GREEN, suite 145/145; navegador: fake.mp3 UTF-16 rechazado con 422 y motivo
Final: fixed #1 «Dato de la ficha» rotulaba texto de Lía; #2 cotización tardía (y su error) se pintaba/generaba en otra escena; #3 referencias guardaban con estado viejo (updateRefs lee el estado actual, subida deshabilita la casilla); #8 panel de Lía no se limpiaba por escena, «Usar este modelo» ignoraba la escena y el aviso de reinicio se pisaba; #6 carrera de carga de modelos (ensureModels con una sola promesa) — SIN prueba automática (el frontend no tiene arnés; ruling de Task 10 sigue), verificados en navegador: etiquetas «Motivo (Lía)» + «Datos de la ficha» del catálogo, panel vacío al cambiar de escena, cotización con retraso no aparece en la otra escena, aviso completo al cambiar de modelo; consola 0 errores
Final: Ruling: #1-#3 y #8 sin prueba que falle primero (no hay arnés de frontend) — verificación manual con retraso de red simulado en el navegador — costo si mal: una regresión de UI no la detecta ninguna prueba; prodChoice/splitOpinion/applyModel son puras y se pueden probar como crop.js en una etapa posterior
Final: Ruling: la sospecha «rename sobre archivo abierto en Windows (misma storage_key en tomas simuladas)» no se arregla: solo afecta al simulador en Windows y no se pudo reproducir; en Linux (Dokploy) no aplica — costo si mal: una toma simulada podría quedar en download_failed al reproducirse otra
Final: Ruling: sospecha «referencias SIMULADO en modo real» queda para el transporte real (resolveReferences deberá rechazar is_simulated) — hoy no hay transporte real — costo si mal: nulo hoy
Final: minor (deferred): #7 loadTakes con candado booleano (carga de la escena A en vuelo deja a B sin tomas hasta reentrar; el catch vacía takes)
Final: minor (deferred): #9 MAX_UPLOAD_VIDEO_BYTES/MAX_UPLOAD_BYTES no numéricos dejan la subida sin tope (validar Number.isFinite al arrancar)
Final: minor (deferred): #10 duración declarada enorme desborda duration_ms (500 y archivo huérfano en uploads/)
Final: minor (deferred): #11 no se validan límites que la ficha sí documenta (Muse 40/100 MiB y formatos; Seedance 300–6000 px y proporción 0.4–2.5) y el aviso de Muse «no documenta formatos» es falso — cerrar antes del modo real
Final: minor (deferred): #12 PUT /api/rates/:modelId solo admite perImage; no hay forma de cargar tarifa por segundo de video (costo queda desconocido con cota manual)
Final: minor (deferred): #13 reconcileJob usa el parseTask de imagen para trabajos de video (inocuo hoy)
Final: minor (deferred): #14 director: escenas 41+ se descartan sin aviso; un elemento null en production.refs da 500; la ruta usa la cubeta general de rate limit y llama a Opus con max_tokens 16000 por clic
Final: minor (deferred): #15 useAsFirstFrame muta la escena en memoria antes de saber si guardó (no revierte si falla el guardado)
Final: minor (deferred): #16 tras quote_expired/quote_invalidated/revision_changed la cotización muerta conserva «Generar» activo (el servidor la rechaza de todos modos)
Final: minor (deferred): #17 pendingModel no caduca; la biblioteca trae 40 sin paginar; prodCostCap no se limpia entre escenas
Final: minor (deferred): #18 migración 006 sin transacción (DDL de MySQL): si falla a medias hay que reanudar a mano; sin índice único que blinde «una aprobada por escena» (hoy lo garantiza la transacción de takes.mjs)
Final: minor (deferred): entrar a Producción guarda el borrador del prompt y sube la revisión sin avisarlo en la línea de estado
Task 11: complete (check 56 archivos; npm test 145/145; revisión final hecha; docs y memoria actualizadas)
Post: migración 006 aplicada al servidor el 2026-12-19 por orden explícita del usuario; respaldo data/backups/pre-006-20261219184104.sql (20 tablas verificadas); verificado: schema_migrations con 001-006, tabla takes, 7 columnas nuevas, rates 1→7, budgets 6
