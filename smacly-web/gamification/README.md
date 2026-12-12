# Gamificación (CEP4Fun)

Módulo independiente: puntos persistentes por usuario, niveles, insignias y vista del profesor.

| Fichero | Contenido |
|---|---|
| `rules.js` | Niveles, insignias y qué puntúa. Es lo que normalmente hay que cambiar |
| `store.js` | Base de datos Mongo `cep4fun` (`players`, `sessions`, `awards`, `warnings`, `held`, `history`) |
| `index.js` | Rutas `/gamification/*`, observación del compilador y consumidor Kafka |
| `public/gamification.css` | Estilos del nivel y del panel |
| `public/gamification.js` | Nivel y panel de insignias |
| `public/pending.js` | Icono y panel de avisos pendientes |
| `teacher.js` | Rutas `/gamification/teacher/*` (informe y CSV) |
| `public/teacher.html`, `teacher.css`, `teacher-page.js` | Página de la vista del profesor |

## Puntos de unión con SmaCly

Al integrar una versión nueva de SmaCly hay que conservar:

1. `server.js`: `require('./gamification')({ app, io, kafka });` después de la sesión de Express y antes de las rutas `/api`.
2. `public/index.html`: `<script src="/gamification/gamification.js"></script>` después de `cep4fun/socket.js`.
3. `public/i18n/es.json` y `en.json`: sección `gamification` (todos los textos, también los de la vista del profesor).
4. `package.json`: dependencia `mongodb`.
5. `docker-compose.yml`: `MONGO_URL` y dependencia de `mongo` en `smacly-web`.

El módulo depende además de:

- La colección `users` de la base de datos de SmaCly (`SMACLY_DB`, por defecto `smacly`), solo lectura, y las rutas `DELETE /api/admin/usuarios`.
- `req.session.compiladorUser.id` y las rutas `/api/compilarSolidity` y `/api/compilarVyper` (campo `resultadoCompilacion`).
- Las salas de socket.io `session:<idSession>` de `server.js`.
- En el navegador: `idSession`, `socket`, `toastr`, `buildHttpPost`, `#points`, `translate`, `applyTranslations` y `window.I18N`; `compileSolidity`, `compileVyper`, `workspace`, `nombreWorkspaceActual` y `localStorage.workspaceIdActual`.

## Insignias

| Grupo | Id | Condición |
|---|---|---|
| Hitos | `first_compile` | Primera compilación correcta (Solidity o Vyper) |
| Hitos | `first_fix` | Primer aviso corregido |
| Hitos | `compile_5`, `fix_10` | 5 contratos distintos compilados, 10 avisos corregidos |
| Calidad | `workspace_fix_5` | 5 correcciones en un mismo workspace guardado o sesión del editor |
| Calidad | `first_try_3` | 3 bloques correctos a la primera, sin fallos en ningún evento |
| Seguridad | `security_trio` | Corregidos SCE007, SCE008 y SCE009 |
| Seguridad | `clean_contract` | Contrato con alguna función que compila sin avisos SCE ni NTD005–007 abiertos |

`first_try_3` y `clean_contract` se conceden unos 12 segundos después, para esperar a las demás evaluaciones.

## Avisos pendientes

El icono de advertencia junto al marcador muestra cuántos avisos siguen abiertos en los bloques del editor, con su texto y un botón para ir al bloque. Usa los mismos textos que los avisos emergentes: al añadir un evento en `FLINK_TOPIC_HANDLERS` (`server.js`) hay que añadirlo también a `MESSAGES` en `pending.js`.

Un aviso sale de la lista cuando su regla vuelve a evaluarse como correcta o cuando se borra el bloque. `pending.js` publica la lista en `window.gmPendingWarnings`, que usan `js/cep4fun/reevaluate.js` y `securityRules.js` para revisar los avisos que quedaron abiertos antes de recargar.

## Cuándo se evalúa cada evento

Las reglas están en `js/cep4fun/` (`functions.js`, `securityRules.js`, `structureRules.js`, `reevaluate.js`, `evaluateOnLoad.js`) y envían su resultado a Flink; este módulo solo lo puntúa.

Formas de disparo:

- **Arrastrar:** sacar el bloque de la caja de herramientas.
- **Editar campo:** cambiar un campo del bloque (nombre, visibilidad, versión, texto).
- **Cualquier cambio:** conectar, quitar o editar bloques. Se espera a que el usuario deje de editar: 1,5 s en seguridad y 2,5 s en NTD001, NTD003 y NTD004.
- **Contenido:** añadir o quitar contenido de una función, 1,5 s después. Solo en bloques que la regla ya había evaluado o que tienen el aviso pendiente (`reevaluate.js`).
- **Cargar:** importar XML, abrir un workspace guardado o recuperar el borrador. Se evalúa una vez (`evaluateOnLoad.js`).

| Evento | Qué lo dispara | Al cargar |
|---|---|---|
| DEP001 (versión obsoleta) | Editar campo de `version` | Sí |
| SYE001 (versión inválida) | Arrastrar `version` o editar campo | Sí |
| SYE002/3/4 (nombres duplicados) | Editar el nombre de una interfaz, librería o contrato | Sí |
| PRG001 (inactividad) | Unos 3 minutos sin actividad en las reglas basadas en bloques | No |
| PRG002 (falta la versión) | Arrastrar un bloque a un editor vacío o con un solo bloque | No |
| PRG003/004 (función o modificador sin cuerpo) | Arrastrar, editar campo o cambiar el contenido | Sí |
| NTD001 (variable sin valor) | Cualquier cambio | Sí |
| NTD002 (más de 4 funciones públicas) | Editar nombre o visibilidad de una función | Sí |
| NTD003/004 (herencia) | Cualquier cambio | Sí |
| NTD005/006/007 | Cualquier cambio | Sí |
| SCE002 (sin control de errores) | Editar campo de la función o de la expresión con `msg.sender`; cambiar el contenido | Sí |
| SCE003 (sin modificadores) | Editar nombre o visibilidad; cambiar el contenido | Sí |
| SCE005 (compilador anterior a 0.8) | Arrastrar o editar `version` o un `casting` | Sí |
| SCE006 (`unchecked`) | Editar el texto `unchecked` o la asignación | Sí |
| SCE007/008/009 | Cualquier cambio | Sí |

Detalles:

- NTD005–007 y SCE007–009 analizan el código Solidity de funciones, modificadores, constructor, `receive` y `fallback`. Los bloques desactivados no se evalúan.
- SYE002/3/4 ignoran los bloques que conservan su nombre por defecto hasta que se editan.
- Los avisos emergentes que llegan en los 10 s siguientes a una carga desde XML se agrupan en uno solo ("Se han encontrado N avisos…"), que al pulsarlo abre el panel de pendientes. Si llega uno solo, se muestra tal cual.
- NTD001 no evalúa `mapping` ni arrays, que no necesitan valor inicial.
- Las penalizaciones y correcciones puntúan al momento; el premio por acertar a la primera, unos 12 s después y solo si el bloque no tiene avisos abiertos (ver Retención).

## Vista del profesor

`/gamification/teacher.html`, enlazada desde el panel de insignias para `PROFESSOR` y `ADMIN`. El permiso se comprueba en el servidor en cada petición.

- `PROFESSOR` ve las cuentas `USER` que ha creado (`creadoPorUserId`); `ADMIN` ve todas.
- Por alumno: puntos, nivel, insignias, correcciones, compilaciones y última actividad. Al pulsarlo se ve su ficha: cada insignia (con la fecha si la tiene) y sus avisos por evento.
- Por evento: avisos que han fallado, corregidos y alumnos afectados.
- El CSV usa `;` como separador.

## Reglas

- **Retención:** el premio por acertar a la primera queda retenido unos 12 segundos, hasta que llegan las demás reglas del bloque. Si el bloque tiene algún aviso abierto, sigue retenido y se cobra al cerrarse el último. Las penalizaciones y las correcciones se aplican al momento. Si se borra el bloque, no se cobra.
- El marcador no baja de 0. El nivel usa la mejor puntuación alcanzada, así que no se pierde.
- La primera evaluación y la primera corrección de un bloque y evento cuentan una sola vez por usuario.
- Una compilación cuenta para insignias si tiene éxito, contiene un contrato y su código no se había compilado antes.
- Puntos, compilaciones, insignias y niveles quedan registrados en `history`.
- Al borrar un usuario se eliminan todos sus datos, incluido `history`. Se comprueba tras cada borrado desde la administración y al arrancar.
