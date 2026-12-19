# SDD ledger — plan: docs/superpowers/plans/2026-12-19-transporte-real-imagen.md

Pre-flight: tareas 5-8 consumen 1,3,4 (net-guard, live-guard, provider_uploads); firmas del plan coherentes. Sin commits (orden del usuario: no commit ni push).
MySQL local (Laragon 5.7) arrancado por mi; detener al terminar.

Task 0: complete — ficha oficial releida, adaptador/catálogo coinciden (sin cambio de código); docs/proveedores.md actualizado. Ruling: no se escribe prueba nueva — no hay discrepancia que probar — costo si falla: nulo (la validación real lo revelaría). check+test base 154/154.

Task 1: complete — net-guard 8/8 RED→GREEN.
Task 2: complete — client-ip 6/6 RED→GREEN, server.mjs clientKey usa TRUSTED_PROXY.
Task 3: complete — live-guard 13/13 RED→GREEN, assertLiveStartup en server.mjs y worker-main.mjs, .env.example.
Task 4: complete — migración 007 + prueba 1/1 RED→GREEN en base de pruebas. Ruling: NO ejecuté `npm run migrate` (con el .env actual apunta al servidor; el sistema lo bloqueó). La base de desarrollo local recibirá la 007 al arrancar el servidor en local (Tarea 12) o con DB_* locales explícitos — costo si falla: nulo.
Task 5: complete — live-transport 12/12 RED→GREEN (submit/getTask, fake-apimart helper). Requests con mensajes de error propios (sin clave).
Task 6: complete — live-download 10/10 RED→GREEN (lista de hosts en cada salto, ≤3 redirecciones, sin Authorization, idle timeout).
Task 7: complete — live-upload 10/10 RED→GREEN (referenceUrl: caché por sha256, 2 reintentos solo red/5xx, uploadMs 60 s). Bug propio atrapado por la prueba: UPLOAD_FAILED se clasificaba como transitorio.
Task 8: complete — live-cost 7/7 + live-send 6/6 RED→GREEN; suite 227/227. Cambios: sim-transport (costUnit usd, escenario remote_failed_zero_cost), providers/index.mjs (createProvider/modeInfo reales; se quitó `liveRequested`), worker (await referenceUrl → reference_upload_failed, Idempotency-Key = job.id, settleRemoteCost por unidad, attention se conserva si cost_state=unconfirmed), server.mjs/worker-main/harness pasan storage.
Task 8: Ruling: en unidad `usd` solo se liquida si snapshot.currency === "USD" (cost remoto es USD; cargarlo en otra moneda lo falsearía); si no, queda sin confirmar — costo si falla: una cotización en MXN en modo sim con unidad usd quedaría "sin confirmar" (no hay ninguna hoy; la suite lo confirma).
Task 8: Ruling: se retiró `liveRequested` (exigía APIMART_API_KEY; con la guarda nueva pedir live sin clave debe NO arrancar, no caer al simulador) y se reescribió la prueba de units.test.mjs sobre `liveEnabled` — costo si falla: nulo.
Task 8: Ruling: el evento cost_unconfirmed lleva detail { unit, remoteCost[], remoteCredits[] } con números por tarea (el plan decía `{ remoteCost, remoteCredits }`).
Task 9: complete — live-quote 6/6 RED→GREEN. catalog.livePermitted (solo gpt-image-2), compuertas en createQuote (modelo, ID sin verificar salvo unverifiedOk, referencias SIMULADAS) y createVideoQuote (livePermitted).
Task 9: Ruling: NO se subió `catalogVersion` al añadir `livePermitted` (una prueba existente fija "2026-12-18.2" y el campo no cambia precios ni parámetros de cotizaciones) — costo si falla: una cotización vieja no registra la bandera; irrelevante porque la compuerta se evalúa al cotizar.
Task 9 (cont.): se ajustaron 2 pruebas existentes de tests/jobs.test.mjs (cotización live ahora exige unverifiedOk para el ID sin verificar; la de [[sim:]] verifica el mensaje para no pasar por la razón equivocada). Suite 233/233.
Task 10: complete — revisión Fable (solo lectura, general-solution-architect/fable): 0 Critical, 4 Important, 9 Minor.
Task 10: fixed #1 costo "" / "0x10" / "1e3" leído como 0 — tests/live-review.test.mjs RED→GREEN (adaptador: numberOrNull estricto), suite 241/241.
Task 10: fixed #2 tarea completed con costo 0 se liquidaba gratis en usd/credits — live-review RED→GREEN (freeCompleted → sin confirmar), suite 241/241.
Task 10: fixed #3 modo del trabajo ≠ modo del proveedor solo se comprobaba al enviar — live-review RED→GREEN (handle→holdForMode para sondeo/descarga; reconcileJob 409), suite 241/241.
Task 10: Ruling: #4 (topes live no acotan el gasto real mientras no haya tarifa; la reserva es la cota que escribe el operador) NO se cambia — es el diseño aprobado (spec: «mientras la unidad sea unverified, cuentan la reserva») y imponer una cota mínima por imagen es una decisión de dinero del usuario; mitigación: la validación real usa 1 imagen low con cota mínima, y conviene fijar una tarifa `live` tras la Tarea 12 — costo si falla: con una cota demasiado baja el gasto real podría exceder los topes 2/10/20 USD.
Final: minor (deferred) #5 faltan códigos TLS (SELF_SIGNED_CERT_IN_CHAIN, UNABLE_TO_GET_ISSUER_CERT_LOCALLY, ERR_TLS_CERT_ALTNAME_INVALID, CERT_NOT_YET_VALID) y EREQUEST en preSendCodes; si un antivirus intercepta TLS la primera prueba quedaría «Envío por verificar» (seguro para el dinero).
Final: minor (deferred) #6 el tope de 60 s de subida es por referencia, no total (16 refs > claimLockMs); hace falta plazo global y renovar el bloqueo.
Final: minor (deferred) #7 expires_at de la subida sin acotar (milisegundos → año > 9999 rompe el INSERT; proveedor que miente → URL muerta en caché); usar min(expires, ahora + retention_days) y detectar ms.
Final: minor (deferred) #8 redondeo a 6 decimales antes de comparar con 0; rangos que desbordan DECIMAL(18,6); APIMART_CREDIT_USD se trunca a 6 decimales (guarda: rechazar más de 6).
Final: minor (deferred) #9 estado terminal leído del nivel raíz del cuerpo (200 de envoltura {"status":"error"} marca failed definitivo); aceptar terminales solo dentro de data.
Final: minor (deferred) #10 rangos IPv6/IPv4 sin cubrir en isPublicIp (::a.b.c.d, 2002::/16, 2001::/32, fec0::/10, 100::/64, 192.88.99.0/24).
Final: minor (deferred) #11 descarga sin tiempo total (solo inactividad 30 s): un CDN que gotea retiene al worker serial.
Final: minor (deferred) #12 texto remoto (error.message) guardado sin redactar la clave en lastError/eventos si el proveedor la devolviera.
Final: minor (deferred) #13 limitador: TRUSTED_PROXY mayor que los proxies reales o puerto expuesto sin proxy deja elegir la entrada de X-Forwarded-For; IPv6 sin agrupar por /64; entrada con puerto cae a la IP del proxy.
Final: fixed (a petición del usuario) menor #5 — códigos TLS (SELF_SIGNED_CERT_IN_CHAIN, UNABLE_TO_GET_ISSUER_CERT_LOCALLY, ERR_TLS_CERT_ALTNAME_INVALID, CERT_NOT_YET_VALID) y EREQUEST en preSendCodes: falla sin envío (not_sent) y libera reserva — tests/live-review.test.mjs RED→GREEN, suite 250/250.
Final: fixed (a petición del usuario) menor #7 — expires_at de la subida: ms detectado (>1e11), acotado a hoy + retention_days, ausente/no numérico/pasado = expira ya — live-review RED→GREEN, suite 250/250.
Final: Ruling: un expires_at en segundos > 1e11 (p. ej. 253402300800) se lee como milisegundos (1978 = vencido, no se reutiliza, se vuelve a subir) — lado seguro; costo si falla: una subida extra.
