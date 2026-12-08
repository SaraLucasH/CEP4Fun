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

Un aviso sale de la lista cuando su regla vuelve a evaluarse como correcta o cuando se borra el bloque.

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
