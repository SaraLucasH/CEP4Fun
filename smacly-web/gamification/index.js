// Modulo de gamificacion de CEP4Fun. Unico punto de union con SmaCly (server.js):
//   require('./gamification')({ app, io, kafka });
// despues de la sesion de Express y antes de las rutas /api. Un fallo aqui no debe
// afectar al editor ni a la compilacion.
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { createStore } = require('./store');
const attachTeacher = require('./teacher');
const rules = require('./rules');

const COMPILE_ROUTES = { '/api/compilarSolidity': 'solidity', '/api/compilarVyper': 'vyper' };
const RESULTS_TOPIC = 'cep4fun-events-output';
// Margen para que las reglas del editor y Flink terminen de evaluar los ultimos cambios
const SETTLE_MS = 12000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function userKey(req) {
  const profile = req.session && req.session.compiladorCookie && req.session.compiladorUser;
  return profile && profile.id ? String(profile.id) : null;
}

module.exports = function attachGamification({ app, io, kafka }) {
  const store = createStore(process.env.MONGO_URL || 'mongodb://mongo:27017', 'cep4fun', process.env.SMACLY_DB || 'smacly');

  const purgeDeletedUsers = () => store.purgeDeletedUsers()
    .then((ids) => { if (ids.length) console.log('Gamification: removed data of ' + ids.length + ' deleted user(s)'); })
    .catch((err) => console.error('Gamification: could not purge deleted users: ' + err.message));

  store.connect()
    .then(purgeDeletedUsers)
    .then(() => store.releaseSettled(SETTLE_MS))
    .catch((err) => console.error('Gamification: Mongo not available: ' + err.message));

  // Tras borrar usuarios desde la administracion de SmaCly
  app.delete(['/api/admin/usuarios', '/api/admin/usuarios/:id'], (req, res, next) => {
    res.on('finish', () => { if (res.statusCode < 400) purgeDeletedUsers(); });
    next();
  });

  const publish = (sessionIds, update) => {
    if (sessionIds.length) io.to(sessionIds.map((id) => 'session:' + id)).emit('Gamification', update);
  };

  // Bloques presentes en el editor al pulsar compilar, por usuario
  const compileContexts = new Map();

  const later = (task) => setTimeout(() => task().catch((err) => console.error('Gamification: ' + err.message)), SETTLE_MS);

  const guard = (handler) => async (req, res) => {
    const user = userKey(req);
    if (!user) return res.sendStatus(401);
    try {
      await handler(user, req, res);
    } catch (err) {
      console.error('Gamification: ' + err.message);
      res.sendStatus(503);
    }
  };

  const router = express.Router();
  router.use(express.static(path.join(__dirname, 'public')));
  router.get('/me', guard(async (user, req, res) => {
    res.json({ ...(await store.profile(user)), teacher: Boolean(await store.manager(user)) });
  }));
  attachTeacher({ router, guard, store });
  const isText = (value) => typeof value === 'string' && value.length > 0 && value.length <= 100;
  router.post('/session', guard(async (user, req, res) => {
    const { idSession, workspace } = req.body || {};
    if (!isText(idSession)) return res.sendStatus(400);
    res.sendStatus((await store.bindSession(idSession, user, isText(workspace) ? workspace : null)) ? 204 : 409);
  }));
  router.post('/compile-context', guard(async (user, req, res) => {
    const blockIds = req.body && req.body.blockIds;
    if (!Array.isArray(blockIds)) return res.sendStatus(400);
    compileContexts.set(user, { blockIds: blockIds.filter(isText).slice(0, 5000), at: Date.now() });
    res.sendStatus(204);
  }));
  router.post('/warnings', guard(async (user, req, res) => {
    const blockIds = req.body && req.body.blockIds;
    if (!Array.isArray(blockIds)) return res.sendStatus(400);
    res.json(await store.openWarnings(user, blockIds.filter(isText).slice(0, 5000)));
  }));
  app.use('/gamification', router);

  // Observa la respuesta del compilador sin cambiar el proxy original
  Object.entries(COMPILE_ROUTES).forEach(([route, language]) => {
    app.post(route, (req, res, next) => {
      const json = res.json.bind(res);
      res.json = (body) => {
        const user = userKey(req);
        if (user && res.statusCode === 200 && body && typeof body.resultadoCompilacion === 'boolean') {
          onCompilation(user, language, req.body && req.body.codigoFuenteContrato, body.resultadoCompilacion)
            .catch((err) => console.error('Gamification: ' + err.message));
        }
        return json(body);
      };
      next();
    });
  });

  async function onCompilation(user, language, source, success) {
    const hash = crypto.createHash('sha256').update(String(source || '')).digest('hex');
    const update = await store.recordCompilation(user, {
      language, success, hash, counts: rules.containsContract(language, source)
    });
    publish(await store.sessionsOfUser(user), update);

    const context = compileContexts.get(user);
    compileContexts.delete(user);
    if (success && context && Date.now() - context.at < 60000
        && rules.containsContract(language, source) && rules.containsFunction(language, source)) {
      later(async () => {
        const clean = await store.checkCleanContract(user, { hash, blockIds: context.blockIds });
        if (clean) publish(await store.sessionsOfUser(user), clean);
      });
    }
  }

  // Consumidor propio de los resultados de Flink, independiente del puente de server.js.
  // Grupo fijo: lo puntuado mientras smacly-web esta parado se suma al arrancar.
  async function consumeResults() {
    const consumer = kafka.consumer({ groupId: 'cep4fun-gamification' });
    consumer.on(consumer.events.CRASH, async (event) => {
      console.error('Gamification: consumer crashed: ' + event.payload.error.message);
      if (event.payload.restart) return;
      await consumer.disconnect().catch(() => {});
      setTimeout(consumeResults, 5000);
    });
    try {
      await consumer.connect();
      await consumer.subscribe({ topic: RESULTS_TOPIC, fromBeginning: false });
      await consumer.run({
        eachMessage: async ({ message }) => {
          let result;
          try {
            result = JSON.parse(message.value.toString());
          } catch (err) {
            return;
          }
          // Si Mongo falla, la excepcion hace que kafkajs reintente el mensaje
          const user = result.sessionId && (await store.userOfSession(result.sessionId));
          if (!user) return;
          publish([result.sessionId], await store.recordResult(user, result));
          if (result.result === 'CORRECT_FIRST_TRY') {
            later(async () => {
              // Ya han llegado las demas reglas del bloque: se cobra el premio si no hay avisos
              const released = await store.release(user, result.blockId);
              if (released) publish([result.sessionId], released);
              publish([result.sessionId], await store.checkFirstTry(user, SETTLE_MS));
            });
          }
        }
      });
    } catch (err) {
      console.error('Gamification: could not consume results, retrying in 5s: ' + err.message);
      await consumer.disconnect().catch(() => {});
      await sleep(5000);
      consumeResults();
    }
  }
  consumeResults();
};
