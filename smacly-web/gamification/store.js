// Persistencia en una base de datos propia ("cep4fun"), separada de la de SmaCly.
//   players  : puntos, estadisticas e insignias por usuario
//   sessions : idSession del editor -> usuario
//   awards   : lo que ya ha puntuado y no puede volver a contar
//   warnings : estado (abierto o resuelto) de cada aviso por usuario, bloque y evento
//   held     : premios de bloques con avisos abiertos, pendientes de cobrar
//   history  : registro de puntos, compilaciones, insignias y niveles (para investigacion)
const { MongoClient, ObjectId } = require('mongodb');
const rules = require('./rules');

function createStore(url, dbName, smaclyDbName) {
  const client = new MongoClient(url, { serverSelectionTimeoutMS: 3000 });
  const db = client.db(dbName);
  const players = db.collection('players');
  const sessions = db.collection('sessions');
  const awards = db.collection('awards');
  const history = db.collection('history');
  const warnings = db.collection('warnings');
  const held = db.collection('held');
  // Solo lectura: usuarios de SmaCly, para saber cuales se han borrado
  const smaclyUsers = client.db(smaclyDbName).collection('users');

  const log = (user, type, data) => history.insertOne({ user, type, at: new Date(), ...data });

  // true la primera vez que se registra la clave
  async function claim(key) {
    try {
      await awards.insertOne({ _id: key, at: new Date() });
      return true;
    } catch (err) {
      if (err.code === 11000) return false;
      throw err;
    }
  }

  async function profile(user) {
    const player = (await players.findOne({ _id: user })) || {};
    const stats = { fixes: player.fixes || 0, compiles: player.compiles || 0 };
    return {
      points: player.points || 0,
      level: rules.levelFor(player.bestPoints || 0),
      stats,
      badges: (player.badges || []).map((b) => b.id),
      allBadges: rules.BADGES.map(({ id, group }) => ({ id, group }))
    };
  }

  // Suma puntos (sin bajar de 0, como el marcador original) y estadisticas, y devuelve
  // las insignias y el nivel que se acaban de conseguir. Las de "best" solo pueden crecer.
  async function apply(user, { points = 0, fixes = 0, compiles = 0, cleanContracts = 0 }, best = {}) {
    const before = (await players.findOne({ _id: user })) || {};
    const add = (field, value) => ({ $add: [{ $ifNull: ['$' + field, 0] }, value] });
    const keep = (field) => ({ $max: [{ $ifNull: ['$' + field, 0] }, best[field] || 0] });
    const player = await players.findOneAndUpdate(
      { _id: user },
      [
        { $set: {
          points: { $max: [0, add('points', points)] },
          fixes: add('fixes', fixes),
          compiles: add('compiles', compiles),
          cleanContracts: add('cleanContracts', cleanContracts),
          workspaceFixes: keep('workspaceFixes'),
          firstTryBlocks: keep('firstTryBlocks'),
          securityFixed: keep('securityFixed'),
          badges: { $ifNull: ['$badges', []] }
        } },
        { $set: { bestPoints: { $max: [{ $ifNull: ['$bestPoints', 0] }, '$points'] } } }
      ],
      { upsert: true, returnDocument: 'after' }
    );

    const newBadges = [];
    for (const id of rules.earnedBadges(player)) {
      const added = await players.updateOne(
        { _id: user, 'badges.id': { $ne: id } },
        { $push: { badges: { id, at: new Date() } } }
      );
      if (added.modifiedCount) {
        newBadges.push(id);
        await log(user, 'badge', { badge: id });
      }
    }

    const level = rules.levelFor(player.bestPoints);
    const newLevel = level.id !== rules.levelFor(before.bestPoints || 0).id ? level.id : null;
    if (newLevel) await log(user, 'level', { level: newLevel });

    return { profile: await profile(user), newBadges, newLevel };
  }

  const scored = (user, result) => ({ user, type: 'points', result });

  // Mayor numero de correcciones en un mismo workspace guardado o sesion del editor
  async function bestWorkspaceFixes(user) {
    const results = await Promise.all(['$workspace', '$idSession'].map((group) => history.aggregate([
      { $match: scored(user, 'FIXED_FIRST_TIME') },
      { $group: { _id: group, total: { $sum: 1 } } },
      { $match: { _id: { $ne: null } } },
      { $sort: { total: -1 } },
      { $limit: 1 }
    ]).toArray()));
    return Math.max(0, ...results.map((r) => (r.length ? r[0].total : 0)));
  }

  // Bloques correctos en su primera evaluacion y sin ningun fallo en ningun evento
  async function cleanFirstTryBlocks(user, olderThan) {
    const correct = await history.distinct('blockId', { ...scored(user, 'CORRECT_FIRST_TRY'), at: { $lte: olderThan } });
    const broken = new Set(await history.distinct('blockId', scored(user, { $in: ['BROKEN_FIRST_TIME', 'WORKING_TO_BROKEN'] })));
    return correct.filter((id) => !broken.has(id)).length;
  }

  // Cobra los premios retenidos de un bloque si ya no tiene avisos abiertos
  async function release(user, blockId) {
    if (await warnings.findOne({ user, blockId, open: true })) return null;
    let total = 0;
    // De uno en uno y borrando: dos llamadas a la vez no pueden cobrar el mismo premio
    for (let prize; (prize = await held.findOneAndDelete({ user, blockId }));) {
      const { topic, result, points, idSession, workspace, at } = prize;
      total += points;
      // Conserva la fecha en que se gano, que es la que cuenta para "a la primera"
      await log(user, 'points', { topic, result, points, blockId, idSession, workspace, at });
    }
    return total ? apply(user, { points: total }) : null;
  }

  // Premios que quedaron sin cobrar porque smacly-web se paro durante la espera
  async function releaseSettled(settleMs) {
    const waiting = await held.aggregate([
      { $match: { at: { $lte: new Date(Date.now() - settleMs) } } },
      { $group: { _id: { user: '$user', blockId: '$blockId' } } }
    ]).toArray();
    for (const { _id } of waiting) await release(_id.user, _id.blockId);
  }

  const unchanged = async (user) => ({ profile: await profile(user), newBadges: [], newLevel: null });

  // Puntos de un resultado. El premio por acertar a la primera no se suma aqui: queda retenido
  // hasta comprobar que el bloque no tiene avisos (ver release)
  async function score(user, result) {
    const key = rules.onceKey(user, result);
    if (key && !(await claim(key))) return unchanged(user);
    const points = Number(result.points) || 0;
    if (points !== 0) {
      const session = await sessions.findOne({ _id: result.sessionId });
      const entry = {
        topic: result.topic, result: result.result, points, blockId: result.blockId,
        idSession: result.sessionId, workspace: (session && session.workspace) || null
      };
      if (result.result === 'CORRECT_FIRST_TRY' && points > 0) {
        await held.insertOne({ _id: key, user, at: new Date(), ...entry });
        return unchanged(user);
      }
      await log(user, 'points', entry);
    }
    const fixed = result.result === 'FIXED_FIRST_TIME';
    const best = fixed ? {
      workspaceFixes: await bestWorkspaceFixes(user),
      securityFixed: (await history.distinct('topic', {
        ...scored(user, 'FIXED_FIRST_TIME'), topic: { $in: rules.SECURITY_TRIO }
      })).length
    } : {};
    return apply(user, { points, fixes: fixed ? 1 : 0 }, best);
  }

  const MANAGERS = ['PROFESSOR', 'ADMIN'];

  // Cuenta de SmaCly con permiso para ver alumnos, o null
  async function manager(userId) {
    if (!ObjectId.isValid(userId)) return null;
    const account = await smaclyUsers.findOne({ _id: new ObjectId(userId) }, { projection: { rol: 1, cuentaBloqueada: 1 } });
    return account && !account.cuentaBloqueada && MANAGERS.includes(account.rol) ? { id: userId, role: account.rol } : null;
  }

  // Misma visibilidad que los logs de SmaCly: el admin ve a todos y el profesor a los que creo
  async function report(viewer) {
    const filter = viewer.role === 'ADMIN' ? { rol: 'USER' } : { rol: 'USER', creadoPorUserId: viewer.id };
    const accounts = await smaclyUsers.find(filter, {
      projection: { user: 1, nombre: 1, apellido: 1, email: 1, institucion: 1, creadoPorUserId: 1 }
    }).toArray();
    const ids = accounts.map((a) => String(a._id));

    const lastBy = async (collection, field) => collection.aggregate([
      { $match: { user: { $in: ids } } },
      { $group: { _id: '$user', at: { $max: '$' + field } } }
    ]).toArray();
    const lastActivity = new Map();
    for (const { _id, at } of [...(await lastBy(history, 'at')), ...(await lastBy(sessions, 'seenAt'))]) {
      if (at && !(lastActivity.get(_id) >= at)) lastActivity.set(_id, at);
    }
    const stored = new Map((await players.find({ _id: { $in: ids } }).toArray()).map((p) => [p._id, p]));

    const teacherIds = [...new Set(accounts.map((a) => a.creadoPorUserId).filter((id) => ObjectId.isValid(id)))];
    const teachers = new Map((await smaclyUsers
      .find({ _id: { $in: teacherIds.map((id) => new ObjectId(id)) } }, { projection: { user: 1 } })
      .toArray()).map((t) => [String(t._id), t.user]));

    // Avisos de cada alumno por evento, para su ficha
    const eventsOf = new Map();
    for (const { _id, failed, open } of await warnings.aggregate([
      { $match: { user: { $in: ids }, $or: [{ everFailed: true }, { open: true }] } },
      { $group: { _id: { user: '$user', topic: '$topic' }, failed: { $sum: 1 }, open: { $sum: { $cond: ['$open', 1, 0] } } } },
      { $sort: { '_id.topic': 1 } }
    ]).toArray()) {
      if (!eventsOf.has(_id.user)) eventsOf.set(_id.user, []);
      eventsOf.get(_id.user).push({ topic: _id.topic, failed, fixed: failed - open, open });
    }

    const students = accounts.map((account) => {
      const id = String(account._id);
      const player = stored.get(id) || {};
      return {
        user: account.user,
        name: [account.nombre, account.apellido].filter(Boolean).join(' '),
        email: account.email || '',
        institution: account.institucion || '',
        teacher: teachers.get(account.creadoPorUserId) || '',
        points: player.points || 0,
        level: rules.levelFor(player.bestPoints || 0).id,
        badges: (player.badges || []).map((b) => b.id),
        badgeDates: Object.fromEntries((player.badges || []).map((b) => [b.id, b.at])),
        events: eventsOf.get(id) || [],
        fixes: player.fixes || 0,
        compiles: player.compiles || 0,
        lastActivity: lastActivity.get(id) || null
      };
    }).sort((a, b) => b.points - a.points || String(a.user).localeCompare(String(b.user)));

    // Por evento: avisos (usuario y bloque) que han fallado y cuantos siguen sin corregir
    const topics = (await warnings.aggregate([
      { $match: { user: { $in: ids }, $or: [{ everFailed: true }, { open: true }] } },
      { $group: {
        _id: '$topic',
        failed: { $sum: 1 },
        open: { $sum: { $cond: ['$open', 1, 0] } },
        users: { $addToSet: '$user' }
      } },
      { $sort: { failed: -1, _id: 1 } }
    ]).toArray()).map((t) => ({ topic: t._id, failed: t.failed, fixed: t.failed - t.open, students: t.users.length }));

    return { role: viewer.role, students, topics, allBadges: rules.BADGES.map(({ id, group }) => ({ id, group })) };
  }

  return {
    connect: () => client.connect(),
    profile,
    manager,
    report,
    release,
    releaseSettled,

    // Borra todos los datos de los usuarios que ya no existen en SmaCly
    async purgeDeletedUsers() {
      // Una lista de usuarios vacia indica antes un error de configuracion que un borrado total
      if (!(await smaclyUsers.estimatedDocumentCount())) return [];
      const known = new Set([
        ...(await players.distinct('_id')),
        ...(await sessions.distinct('user')),
        ...(await history.distinct('user'))
      ]);
      const ids = [...known].filter((id) => ObjectId.isValid(id));
      const found = await smaclyUsers.find({ _id: { $in: ids.map((id) => new ObjectId(id)) } }, { projection: { _id: 1 } }).toArray();
      const existing = new Set(found.map((u) => String(u._id)));
      const deleted = ids.filter((id) => !existing.has(id));
      for (const user of deleted) {
        await sessions.deleteMany({ user });
        await players.deleteOne({ _id: user });
        await history.deleteMany({ user });
        await warnings.deleteMany({ user });
        await held.deleteMany({ user });
        // Todas las claves "<usuario>|..." ('}' es el caracter siguiente a '|')
        await awards.deleteMany({ _id: { $gte: user + '|', $lt: user + '}' } });
      }
      return deleted;
    },

    // La primera vinculacion manda: otro usuario no puede apropiarse de una sesion ajena
    async bindSession(idSession, user, workspace) {
      try {
        await sessions.updateOne({ _id: idSession, user }, { $set: { seenAt: new Date(), workspace } }, { upsert: true });
        return true;
      } catch (err) {
        if (err.code === 11000) return false;
        throw err;
      }
    },

    async userOfSession(idSession) {
      const session = await sessions.findOne({ _id: idSession });
      return session ? session.user : null;
    },

    async sessionsOfUser(user) {
      const found = await sessions.find({ user }).sort({ seenAt: -1 }).limit(20).toArray();
      return found.map((s) => s._id);
    },

    // Avisos sin resolver de los bloques indicados
    async openWarnings(user, blockIds) {
      const found = await warnings.find({ user, open: true, blockId: { $in: blockIds } }).sort({ topic: 1 }).limit(200).toArray();
      const prizes = await held.aggregate([
        { $match: { user, blockId: { $in: blockIds } } },
        { $group: { _id: '$blockId', points: { $sum: '$points' } } }
      ]).toArray();
      const heldBy = new Map(prizes.map((p) => [p._id, p.points]));
      return found.map(({ blockId, topic, name }) => ({ blockId, topic, name: name || null, held: heldBy.get(blockId) || 0 }));
    },

    // Un resultado puntuado por Flink
    async recordResult(user, result) {
      const open = rules.isOpenWarning(result);
      const previous = await warnings.findOneAndUpdate(
        { _id: [user, result.blockId, result.topic].join('|') },
        {
          $set: { user, blockId: result.blockId, topic: result.topic, name: result.param1 || null, open },
          // Haber fallado alguna vez no se pierde al corregirlo
          $max: { everFailed: open || /^FIXED/.test(result.result) }
        },
        { upsert: true, returnDocument: 'before' }
      );
      const update = await score(user, result);
      // Si este resultado cierra un aviso, quiza ya se puedan cobrar los premios del bloque
      const released = previous && previous.open && !open ? await release(user, result.blockId) : null;
      if (!released) return update;
      return {
        profile: released.profile,
        newBadges: [...update.newBadges, ...released.newBadges],
        newLevel: released.newLevel || update.newLevel
      };
    },
    // Se comprueba con retraso: los demas eventos de un mismo bloque tienen que haber llegado
    async checkFirstTry(user, settleMs) {
      return apply(user, {}, { firstTryBlocks: await cleanFirstTryBlocks(user, new Date(Date.now() - settleMs)) });
    },

    // Cada codigo distinto que compila cuenta una vez
    async recordCompilation(user, { language, success, hash, counts }) {
      await log(user, 'compile', { language, success, hash });
      const isNew = success && counts && (await claim([user, 'compile', hash].join('|')));
      return apply(user, { compiles: isNew ? 1 : 0 });
    },

    // Contrato compilado cuyos bloques no tienen ningun aviso de seguridad abierto
    async checkCleanContract(user, { hash, blockIds }) {
      const open = await warnings.find({ user, open: true, blockId: { $in: blockIds } }).toArray();
      if (open.some((w) => rules.isSecurityTopic(w.topic))) return null;
      if (!(await claim([user, 'clean', hash].join('|')))) return null;
      return apply(user, { cleanContracts: 1 });
    }
  };
}

module.exports = { createStore };
