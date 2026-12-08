# Cuentas por defecto (CEP4Fun)

Al arrancar `smacly-web` se crea una cuenta `ADMIN` y otra `PROFESSOR` si no existe ninguna con ese rol. Si ya existen, no se modifican.

## Configuración (`.env` en la raíz, no se sube a git)

| Variable | Por defecto |
|---|---|
| `ADMIN_USER`, `PROFESSOR_USER` | `admin`, `professor` |
| `ADMIN_EMAIL`, `PROFESSOR_EMAIL` | `<usuario>@cep4fun.local` |
| `ADMIN_PASSWORD`, `PROFESSOR_PASSWORD` | Sin valor: se genera una al azar |

Una contraseña generada se muestra una sola vez en `docker compose logs smacly-web`. Las variables solo se usan al crear la cuenta: cambiarlas después no cambia la contraseña.

Si el nombre o el correo ya están registrados, la cuenta no se crea ni se asciende; hay que elegir otro nombre.

## Puntos de unión con SmaCly

1. `server.js`: `require('./accounts')();`
2. `docker-compose.yml`: variables de `smacly-web`.

Usa `compilerProxy.js`, la ruta `/api/registrarUsuario` y la colección `users` (campos `user`, `rol`, `creadoPorUserId`).
