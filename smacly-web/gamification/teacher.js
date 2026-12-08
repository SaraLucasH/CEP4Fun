// Rutas de la vista del profesor. Solo PROFESSOR y ADMIN; el alcance lo decide store.report.

const CSV_COLUMNS = ['user', 'name', 'email', 'institution', 'teacher', 'points', 'level', 'badges', 'fixes', 'compiles', 'lastActivity'];

function csvCell(value) {
  let text = Array.isArray(value) ? value.join(' ') : value instanceof Date ? value.toISOString() : String(value ?? '');
  // Una hoja de calculo ejecutaria como formula un nombre que empiece asi
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}

function toCsv(students) {
  const rows = [CSV_COLUMNS, ...students.map((s) => CSV_COLUMNS.map((column) => s[column]))];
  // BOM para que Excel respete los acentos
  return '﻿' + rows.map((row) => row.map(csvCell).join(';')).join('\r\n') + '\r\n';
}

module.exports = function attachTeacher({ router, guard, store }) {
  const onlyManagers = (handler) => guard(async (user, req, res) => {
    const viewer = await store.manager(user);
    if (!viewer) return res.sendStatus(403);
    res.set('Cache-Control', 'no-store');
    await handler(await store.report(viewer), res);
  });

  router.get('/teacher/report', onlyManagers((report, res) => res.json(report)));
  router.get('/teacher/export.csv', onlyManagers((report, res) => {
    res.attachment('cep4fun-students.csv').type('text/csv; charset=utf-8').send(toCsv(report.students));
  }));
};
