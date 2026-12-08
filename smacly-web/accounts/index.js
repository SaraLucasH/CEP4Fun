// Cuentas por defecto de CEP4Fun: al arrancar crea un ADMIN y un PROFESSOR si no existe
// ninguna cuenta con ese rol. Unico punto de union con SmaCly (server.js):
//   require('./accounts')();
const crypto = require('crypto');
const { MongoClient } = require('mongodb');
const compilerProxy = require('../compilerProxy');

const RETRY_MS = 5000;

function settings(role, env) {
  const prefix = role === 'ADMIN' ? 'ADMIN' : 'PROFESSOR';
  const user = env[prefix + '_USER'] || prefix.toLowerCase();
  return {
    role,
    user,
    email: env[prefix + '_EMAIL'] || user + '@cep4fun.local',
    password: env[prefix + '_PASSWORD'] || null,
    passwordVariable: prefix + '_PASSWORD'
  };
}

// El alta la hace el compilador (valida y cifra la contrasena) y despues se asigna el rol
async function ensureAccount(users, account, createdBy) {
  const existing = await users.findOne({ rol: account.role });
  if (existing) return existing;

  const password = account.password || crypto.randomBytes(12).toString('base64url');
  const response = await compilerProxy.call(null, 'POST', '/api/registrarUsuario', {
    user: account.user,
    nombre: account.role,
    apellido: 'CEP4Fun',
    institucion: 'CEP4Fun',
    email: account.email,
    password
  });
  // Si el nombre o el correo ya estan cogidos no se toca esa cuenta: podria ser de otra persona
  if (!response || !response.exito) {
    console.error('Accounts: could not create the ' + account.role + ' account "' + account.user + '": '
      + ((response && response.mensaje) || 'unknown error'));
    return null;
  }

  const set = { rol: account.role };
  if (createdBy) set.creadoPorUserId = String(createdBy._id);
  await users.updateOne({ user: account.user }, { $set: set });
  console.log('Accounts: created the ' + account.role + ' account "' + account.user + '"');
  if (!account.password) {
    console.log('Accounts: ' + account.passwordVariable + ' was not set. Generated password, shown only now: ' + password);
  }
  return users.findOne({ user: account.user });
}

module.exports = function ensureDefaultAccounts(env = process.env) {
  const client = new MongoClient(env.MONGO_URL || 'mongodb://mongo:27017', { serverSelectionTimeoutMS: 3000 });
  const users = client.db(env.SMACLY_DB || 'smacly').collection('users');

  async function run() {
    try {
      const admin = await ensureAccount(users, settings('ADMIN', env));
      // El profesor queda como creado por el admin, para que este pueda gestionarlo y borrarlo
      await ensureAccount(users, settings('PROFESSOR', env), admin);
      await client.close();
    } catch (err) {
      // El compilador tarda mas en arrancar que smacly-web
      console.log('Accounts: waiting for Mongo and the compiler (' + err.message + ')');
      setTimeout(run, RETRY_MS);
    }
  }
  run();
};
