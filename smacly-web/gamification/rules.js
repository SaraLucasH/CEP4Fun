// Reglas de gamificacion: niveles, insignias y que resultados puntuan. Sin dependencias,
// para poder cambiarlas y probarlas sin tocar el resto del modulo.

const LEVELS = [
  { id: 'beginner', minPoints: 0 },
  { id: 'apprentice', minPoints: 300 },
  { id: 'builder', minPoints: 1000 },
  { id: 'auditor', minPoints: 2500 }
];

const BADGES = [
  { id: 'first_compile', group: 'milestone', stat: 'compiles', min: 1 },
  { id: 'first_fix', group: 'milestone', stat: 'fixes', min: 1 },
  { id: 'compile_5', group: 'milestone', stat: 'compiles', min: 5 },
  { id: 'fix_10', group: 'milestone', stat: 'fixes', min: 10 },
  { id: 'workspace_fix_5', group: 'quality', stat: 'workspaceFixes', min: 5 },
  { id: 'first_try_3', group: 'quality', stat: 'firstTryBlocks', min: 3 },
  { id: 'security_trio', group: 'security', stat: 'securityFixed', min: 3 },
  { id: 'clean_contract', group: 'security', stat: 'cleanContracts', min: 1 }
];

// Avisos que hay que haber arreglado para la insignia "security_trio"
const SECURITY_TRIO = ['SCE007', 'SCE008', 'SCE009'];

// Avisos que impiden considerar limpio un contrato
function isSecurityTopic(topic) {
  return /^SCE\d+$/.test(topic) || ['NTD005', 'NTD006', 'NTD007'].includes(topic);
}

// true si el resultado deja el aviso abierto, false si lo deja resuelto
function isOpenWarning(result) {
  return ['BROKEN_FIRST_TIME', 'WORKING_TO_BROKEN', 'NO_CHANGE_STILL_BROKEN'].includes(result.result);
}

// El nivel depende de la mejor puntuacion alcanzada: nunca se pierde un nivel
function levelFor(bestPoints) {
  let index = 0;
  LEVELS.forEach((level, i) => { if (bestPoints >= level.minPoints) index = i; });
  return { ...LEVELS[index], next: LEVELS[index + 1] || null };
}

function earnedBadges(stats) {
  return BADGES.filter((badge) => (stats[badge.stat] || 0) >= badge.min).map((badge) => badge.id);
}

// Clave de lo que solo puede contar una vez por usuario, bloque y evento. Flink puntua por
// sesion: sin esto, reabrir un workspace guardado volveria a sumar lo ya conseguido.
function onceKey(user, result) {
  const kind = {
    BROKEN_FIRST_TIME: 'first',
    CORRECT_FIRST_TRY: 'first',
    FIXED_FIRST_TIME: 'fixed'
  }[result.result];
  return kind ? [user, result.blockId, result.topic, kind].join('|') : null;
}

// Un fichero sin contrato (p. ej. solo el pragma) compila, pero no cuenta como logro
function containsContract(language, source) {
  const code = String(source || '').replace(/\/\*[\s\S]*?\*\/|\/\/.*|#.*/g, '');
  if (language === 'solidity') return /\bcontract\s+\w+/.test(code);
  // En Vyper el fichero es el contrato: basta con que tenga algo mas que el pragma
  return code.replace(/^\s*(pragma|from|import)\b.*$/gm, '').trim() !== '';
}

function containsFunction(language, source) {
  return language === 'solidity' ? /\b(function|constructor)\b/.test(String(source)) : /\bdef\s+\w+/.test(String(source));
}

module.exports = {
  LEVELS, BADGES, SECURITY_TRIO, levelFor, earnedBadges, onceKey,
  isSecurityTopic, isOpenWarning, containsContract, containsFunction
};
