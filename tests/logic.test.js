// Pruebas de la lógica de límites. Ejecutar con:  TZ=Europe/Madrid node --test tests/logic.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../logic.js');

const at = (m, d, h = 12, min = 0) => new Date(2026, m - 1, d, h, min).getTime(); // mes 1-12
let n = 0;
const dose = (medId, t) => ({ id: 'd' + (++n), medId, t, pain: null, note: '' });
const tript = (limit, extra = {}) => Object.assign({ id: 'trip', name: 'Triptán', limit, maxPer24h: null, minHours: null }, extra);

test('10 tomas en días distintos: límite alcanzado, vuelve 30 días después de la más antigua', () => {
  const med = tript({ count: 10, unit: 'tomas', window: 'movil' });
  const doses = []; for (let d = 1; d <= 10; d++) doses.push(dose('trip', at(11, d)));
  const st = R.computeStatus(med, doses, at(11, 23, 20));
  assert.equal(st.limit.used, 10);
  assert.equal(st.limit.remaining, 0);
  assert.equal(st.canTake, false);
  assert.equal(st.level, 'bloqueado');
  assert.equal(st.nextAt, new Date(2026, 11, 1).getTime()); // 1 dic 00:00
});

test('al llegar la fecha liberada ya puede tomar', () => {
  const med = tript({ count: 10, unit: 'tomas', window: 'movil' });
  const doses = []; for (let d = 1; d <= 10; d++) doses.push(dose('trip', at(11, d)));
  const st = R.computeStatus(med, doses, at(12, 1, 0, 1));
  assert.equal(st.canTake, true);
  assert.equal(st.limit.remaining, 1);
});

test('dos tomas el mismo día cuentan como 2 en modo tomas y como 1 en modo días', () => {
  const doses = [dose('trip', at(11, 5, 9)), dose('trip', at(11, 5, 15))];
  for (let d = 6; d <= 13; d++) doses.push(dose('trip', at(11, d)));
  const now = at(11, 23);
  const porTomas = R.computeStatus(tript({ count: 10, unit: 'tomas', window: 'movil' }), doses, now);
  assert.equal(porTomas.limit.used, 10);
  assert.equal(porTomas.canTake, false);
  assert.equal(porTomas.nextAt, new Date(2026, 11, 5).getTime());
  assert.equal(porTomas.limit.releaseCount, 2);
  const porDias = R.computeStatus(tript({ count: 10, unit: 'dias', window: 'movil' }), doses, now);
  assert.equal(porDias.limit.used, 9);
  assert.equal(porDias.limit.remaining, 1);
  assert.equal(porDias.canTake, true);
});

test('modo días: con el límite gastado puede repetir hoy si hoy ya contaba', () => {
  const med = tript({ count: 3, unit: 'dias', window: 'movil' });
  const doses = [dose('trip', at(11, 20)), dose('trip', at(11, 21)), dose('trip', at(11, 23, 8))];
  const hoy = R.computeStatus(med, doses, at(11, 23, 18));
  assert.equal(hoy.canTake, true);
  assert.equal(hoy.limit.todayCounted, true);
  assert.equal(hoy.limit.availableAt, new Date(2026, 11, 20).getTime()); // día nuevo: 20 nov + 30
  const manana = R.computeStatus(med, doses, at(11, 24, 10));
  assert.equal(manana.canTake, false);
  assert.equal(manana.nextAt, new Date(2026, 11, 20).getTime());
});

test('mes natural: las de octubre no cuentan y se reinicia el día 1', () => {
  const med = tript({ count: 3, unit: 'tomas', window: 'natural' });
  const doses = [dose('trip', at(10, 30)), dose('trip', at(10, 31)), dose('trip', at(11, 2)), dose('trip', at(11, 10)), dose('trip', at(11, 20))];
  const st = R.computeStatus(med, doses, at(11, 23));
  assert.equal(st.limit.used, 3);
  assert.equal(st.canTake, false);
  assert.equal(st.nextAt, new Date(2026, 11, 1).getTime());
});

test('por encima del límite: espera a que salgan las sobrantes', () => {
  const med = tript({ count: 10, unit: 'tomas', window: 'movil' });
  const doses = []; for (let d = 1; d <= 12; d++) doses.push(dose('trip', at(11, d)));
  const st = R.computeStatus(med, doses, at(11, 23));
  assert.equal(st.limit.over, 2);
  assert.equal(st.nextAt, new Date(2026, 11, 3).getTime()); // la 3.ª más antigua (3 nov) + 30
});

test('máximo en 24 h', () => {
  const med = tript(null, { maxPer24h: 2 });
  const now = at(11, 23, 20);
  const doses = [dose('trip', now - 5 * R.HOUR), dose('trip', now - 1 * R.HOUR)];
  const st = R.computeStatus(med, doses, now);
  assert.equal(st.canTake, false);
  assert.equal(st.level, 'espera');
  assert.equal(st.nextAt, now - 5 * R.HOUR + R.DAY);
});

test('horas mínimas entre tomas', () => {
  const med = tript(null, { minHours: 2 });
  const now = at(11, 23, 20);
  const st = R.computeStatus(med, [dose('trip', now - R.HOUR)], now);
  assert.equal(st.canTake, false);
  assert.equal(st.nextAt, now + R.HOUR);
  const later = R.computeStatus(med, [dose('trip', now - 3 * R.HOUR)], now);
  assert.equal(later.canTake, true);
});

test('se combinan restricciones: manda la más tardía', () => {
  const med = tript({ count: 2, unit: 'tomas', window: 'movil' }, { minHours: 2 });
  const now = at(11, 23, 20);
  const st = R.computeStatus(med, [dose('trip', at(11, 1)), dose('trip', now - R.HOUR)], now);
  assert.equal(st.blocks.length, 2);
  assert.equal(st.nextAt, new Date(2026, 11, 1).getTime());
  assert.equal(st.level, 'bloqueado');
});

test('aviso de "quedan pocas" con el 20 % o menos', () => {
  const med = tript({ count: 10, unit: 'tomas', window: 'movil' });
  const doses = []; for (let d = 1; d <= 8; d++) doses.push(dose('trip', at(11, d)));
  assert.equal(R.computeStatus(med, doses, at(11, 23)).level, 'pocas');
  assert.equal(R.computeStatus(med, doses.slice(0, 7), at(11, 23)).level, 'ok');
});

test('las tomas de otros medicamentos y las futuras no cuentan', () => {
  const med = tript({ count: 2, unit: 'tomas', window: 'movil' });
  const doses = [dose('otro', at(11, 20)), dose('otro', at(11, 21)), dose('trip', at(11, 24))];
  const st = R.computeStatus(med, doses, at(11, 23));
  assert.equal(st.limit.used, 0);
  assert.equal(st.canTake, true);
});

test('ventana de 30 días que cruza el cambio de hora (25 oct)', () => {
  const med = tript({ count: 1, unit: 'tomas', window: 'movil' });
  const st = R.computeStatus(med, [dose('trip', at(10, 20, 23, 30))], at(11, 1));
  assert.equal(st.canTake, false);
  assert.equal(st.nextAt, new Date(2026, 10, 19).getTime()); // 19 nov 00:00 hora local
  assert.equal(R.periodDays(med.limit, at(11, 1)).length, 30);
});

test('días con alguna medicación en los últimos 30 días', () => {
  const doses = [dose('a', at(11, 20, 9)), dose('b', at(11, 20, 18)), dose('a', at(11, 22)), dose('a', at(10, 1))];
  assert.equal(R.daysWithMedication(doses, at(11, 23)), 2);
});

/* ---------- Estado diario y resúmenes ---------- */
const meds3 = [
  { id: 'z', name: 'Zolmitriptán 5 mg', limit: { count: 10, unit: 'tomas', window: 'movil' } },
  { id: 'a', name: 'Antalgin (naproxeno)', limit: { count: 15, unit: 'dias', window: 'movil' } },
  { id: 'm', name: 'Metoclopramida (10 ml)', limit: null }
];

test('triptán por nombre o por marca explícita', () => {
  assert.equal(R.isTriptan({ name: 'Zolmitriptán 5 mg' }), true);
  assert.equal(R.isTriptan({ name: 'Relpax 40' }), true);
  assert.equal(R.isTriptan({ name: 'Antalgin' }), false);
  assert.equal(R.isTriptan({ name: 'Antalgin', triptan: true }), true);
  assert.equal(R.isTriptan({ name: 'Zolmitriptán', triptan: false }), false);
});

test('casilla del día con los símbolos del papel', () => {
  const days = { '2026-11-10': { pain: 3, vomit: true, dizzy: false }, '2026-11-11': { pain: 0 } };
  const idx = R.indexDoses([dose('z', at(11, 10, 9)), dose('a', at(11, 10, 10))]);
  const c = R.dayCell('2026-11-10', days, idx, R.byId(meds3));
  assert.equal(c.text, 'XX V T');
  assert.equal(c.doses.length, 2);
  assert.equal(R.dayCell('2026-11-11', days, idx, R.byId(meds3)).text, '');
  assert.equal(R.dayCell('2026-11-11', days, idx, R.byId(meds3)).pain, 0);
  assert.equal(R.dayCell('2026-11-12', days, idx, R.byId(meds3)).pain, null);
});

test('resumen mensual: dolor, vómitos, mareo y medicación frente a límites', () => {
  const days = {};
  for (let d = 1; d <= 20; d++) days[R.keyOf(2026, 10, d)] = { pain: d % 4, vomit: d % 5 === 0, dizzy: d % 7 === 0 };
  const doses = [];
  for (let d = 1; d <= 18; d++) doses.push(dose('a', at(11, d, 10)));
  for (let d = 1; d <= 6; d++) { doses.push(dose('z', at(11, d, 9))); doses.push(dose('z', at(11, d, 15))); }
  const s = R.monthSummary(2026, 10, days, R.indexDoses(doses), meds3, at(11, 30, 23));
  assert.equal(s.elapsed, 30);
  assert.equal(s.sinApuntar, 10);
  assert.equal(s.sinDolor, 5);
  assert.equal(s.painDays, 15);
  assert.equal(s.fuerte, 5);
  assert.equal(s.vomit, 4);
  assert.equal(s.dizzy, 2);
  assert.equal(s.triptanDoses, 12);
  assert.equal(s.triptanDays, 6);
  const z = R.medMonthValue(meds3[0], s), a = R.medMonthValue(meds3[1], s), m = R.medMonthValue(meds3[2], s);
  assert.deepEqual([z.value, z.limit, z.over], [12, 10, true]);
  assert.deepEqual([a.value, a.unit, a.over], [18, 'dias', true]);
  assert.deepEqual([m.value, m.limit, m.over], [0, null, false]);
});

test('el resumen del mes en curso no cuenta días futuros', () => {
  const s = R.monthSummary(2026, 11, {}, {}, meds3, at(12, 2, 11));
  assert.equal(s.elapsed, 2);
  assert.equal(s.sinApuntar, 2);
});

test('rango de meses que cruza de año', () => {
  const r = R.monthsRange(2026, 1, 3);
  assert.deepEqual(r, [{ y: 2025, m: 11 }, { y: 2026, m: 0 }, { y: 2026, m: 1 }]);
});

/* ---------- Regla y migraña ---------- */
const reg = (days, y, m, d, n) => { for (let i = 0; i < n; i++) { const k = R.dayKey(new Date(y, m - 1, d + i).getTime()); days[k] = Object.assign(days[k] || {}, { period: true }); } };

test('la regla añade la R a la casilla', () => {
  const days = { '2026-11-13': { pain: 3, period: true } };
  assert.equal(R.dayCell('2026-11-13', days, {}, {}).text, 'XX R');
});

test('inicios de regla: un hueco de un día no parte la regla; 10 días sin regla empiezan ciclo nuevo', () => {
  const days = {};
  reg(days, 2026, 9, 18, 3); reg(days, 2026, 9, 22, 2);   // 18-20 y 22-23 sep: misma regla (falta el 21)
  reg(days, 2026, 10, 16, 4); reg(days, 2026, 11, 13, 5);
  const runs = R.periodRuns(days);
  assert.equal(runs.length, 3);
  assert.equal(runs[0].days, 5);
  assert.equal(R.dayKey(runs[0].start), '2026-09-18');
  assert.equal(R.dayKey(runs[2].start), '2026-11-13');
});

test('ventana −2 a +3 sin día 0, ciclo medio y próxima estimada', () => {
  const days = {};
  reg(days, 2026, 9, 18, 5); reg(days, 2026, 10, 16, 4); reg(days, 2026, 11, 13, 5);
  assert.equal(R.cycleDayOf(new Date(2026, 10, 11).getTime(), new Date(2026, 10, 13).getTime()), -2);
  assert.equal(R.cycleDayOf(new Date(2026, 10, 13).getTime(), new Date(2026, 10, 13).getTime()), 1);
  assert.equal(R.cycleDayOf(new Date(2026, 10, 15).getTime(), new Date(2026, 10, 13).getTime()), 3);
  const st = R.periodStatus(days, at(11, 14));
  assert.equal(st.inPeriod.dayN, 2);
  assert.equal(st.window.k, 2);
  assert.equal(st.avgCycle, 28);
  assert.equal(R.dayKey(st.next), '2026-12-11');
  assert.equal(R.periodStatus(days, at(11, 16)).window, null);           // día +4: fuera de la ventana
  assert.equal(R.periodStatus(days, at(11, 11)).window.k, -2);
});

test('si falta una regla por apuntar, ese intervalo no cuenta para el ciclo medio', () => {
  const days = {};
  reg(days, 2026, 8, 21, 4); reg(days, 2026, 9, 18, 4); reg(days, 2026, 11, 13, 4);  // falta la de octubre
  assert.equal(R.periodStatus(days, at(11, 20)).avgCycle, 28);
});

test('análisis: dolor dentro y fuera de la ventana, ciclos y perfil', () => {
  const days = {};
  for (let d = 1; d <= 30; d++) days[R.keyOf(2026, 10, d)] = { pain: 1 };        // noviembre: leve todos los días
  [11, 12, 13, 14, 15].forEach((d) => { days[R.keyOf(2026, 10, d)].pain = 3; });  // fuerte en la ventana
  [20, 25].forEach((d) => { days[R.keyOf(2026, 10, d)].pain = 2; });              // dos días medios fuera
  reg(days, 2026, 11, 13, 5);
  const idx = R.indexDoses([dose('z', at(11, 12, 9)), dose('a', at(11, 12, 10))]);
  const a = R.periodAnalysis(days, idx, meds3, '2026-11-01', '2026-11-30', at(11, 30, 23));
  assert.equal(a.runs.length, 1);
  assert.deepEqual(a.inside, { days: 5, pain: 5, heavy: 5 });
  assert.deepEqual(a.outside, { days: 25, pain: 25, heavy: 2 });
  assert.equal(a.cycles[0].windowHeavy, 5);
  assert.equal(a.cycles[0].windowTriptan, 1);
  assert.equal(a.cyclesWithHeavy, 1);
  const p = (k) => a.profile.find((x) => x.k === k);
  assert.deepEqual([p(-2).heavy, p(3).heavy, p(4).heavy], [1, 1, 0]);
});

test('regla prevista y no apuntada: se muestra como retraso unos días', () => {
  const days = {};
  reg(days, 2026, 10, 16, 4); reg(days, 2026, 11, 13, 5);
  const st = R.periodStatus(days, at(12, 13));
  assert.equal(R.dayKey(st.next), '2026-12-11');
  assert.equal(st.late, 2);
  const lejos = R.periodStatus(days, at(12, 25));
  assert.equal(R.dayKey(lejos.next), '2027-01-08');
  assert.equal(lejos.late, undefined);
});

/* ---------- Impacto diario y MIDAS ---------- */
const key = (ms) => R.dayKey(ms);
// Días de prueba: el último día del periodo es `end` y `i` cuenta hacia atrás (0 = end)
const END = at(12, 24);
const back = (i) => R.addDays(R.startOfDay(END), -i);

test('MIDAS: 30 días que faltó + 15 sin poder con la casa + 10 planes perdidos = 55, grave', () => {
  const days = {};
  for (let i = 0; i < 30; i++) days[key(back(i))] = { imClase: 'f' };
  for (let i = 30; i < 45; i++) days[key(back(i))] = { imCasa: 'f' };
  for (let i = 45; i < 55; i++) days[key(back(i))] = { imPlanes: true };
  const m = R.midasAuto(days, END);
  assert.deepEqual(m.q, [30, 0, 15, 0, 10]);
  assert.equal(m.total, 55);
  assert.equal(m.grade.label, 'Grave');
  assert.equal(m.logged, 55);
  assert.equal(m.partial, true);
});

test('MIDAS: un mismo día puede contar en clase, casa y planes; la mitad y el «no pude» suman cada uno', () => {
  const days = { [key(back(0))]: { imClase: 'h', imCasa: 'f', imPlanes: true }, [key(back(1))]: { imClase: 'f', imCasa: 'h' } };
  const m = R.midasAuto(days, END);
  assert.deepEqual(m.q, [1, 1, 1, 1, 1]);
  assert.equal(m.total, 5);
  assert.equal(m.logged, 2);
});

test('MIDAS: cambios de grado en 5/6, 10/11 y 20/21', () => {
  const grade = (n) => R.midasGrade(n).label;
  assert.equal(grade(0), 'Mínima o ninguna');
  assert.equal(grade(5), 'Mínima o ninguna');
  assert.equal(grade(6), 'Leve');
  assert.equal(grade(10), 'Leve');
  assert.equal(grade(11), 'Moderada');
  assert.equal(grade(20), 'Moderada');
  assert.equal(grade(21), 'Grave');
  assert.equal(grade(90), 'Grave');
  // y con el cálculo automático completo
  const con = (n) => { const d = {}; for (let i = 0; i < n; i++) d[key(back(i))] = { imPlanes: true }; return R.midasAuto(d, END); };
  assert.equal(con(5).grade.n, 1); assert.equal(con(6).grade.n, 2);
  assert.equal(con(10).grade.n, 2); assert.equal(con(11).grade.n, 3);
  assert.equal(con(20).grade.n, 3); assert.equal(con(21).grade.n, 4);
});

test('MIDAS: el primer día del periodo de 90 cuenta, el anterior y el posterior no (también con el cambio de hora)', () => {
  assert.equal(key(back(89)), '2026-09-26'); // 90 días incluyendo el 24 dic; pasa por el cambio de hora de octubre
  const days = { [key(back(89))]: { imPlanes: true }, [key(back(90))]: { imPlanes: true }, [key(R.addDays(back(0), 1))]: { imPlanes: true } };
  const m = R.midasAuto(days, END);
  assert.equal(m.q[4], 1);
  assert.equal(m.fromKey, '2026-09-26');
  assert.equal(m.toKey, '2026-12-24');
  assert.equal(R.midasAuto({ [key(back(90))]: { imPlanes: true } }, END).total, 0);
  assert.equal(R.midasAuto({ [key(back(89))]: { imPlanes: true } }, END).total, 1);
  assert.equal(R.midasAuto({ [key(back(0))]: { imPlanes: true } }, END).total, 1);
});

test('MIDAS: qué cuenta como día apuntado y un día sin apuntar no es un día sin impacto', () => {
  const days = {
    [key(back(0))]: { imNada: true },                 // apuntado
    [key(back(1))]: { pain: 0 },                      // «sin dolor» cuenta como apuntado
    [key(back(2))]: { pain: 2 },                      // dolor sin decir el impacto: NO cuenta
    [key(back(3))]: { vomit: true, note: 'x' },       // otras cosas: NO cuenta
    [key(back(4))]: { imClase: 'h' },                 // marca: sí
    [key(back(5))]: { pain: 3, imPlanes: true }       // marca: sí
  };
  const m = R.midasAuto(days, END);
  assert.equal(m.logged, 4);
  assert.equal(m.span, 90);
  assert.equal(m.partial, true);
  assert.equal(m.painDays, 2);
  assert.equal(m.total, 2);
  // con todos los días apuntados el cálculo ya no es parcial
  const full = {}; for (let i = 0; i < 90; i++) full[key(back(i))] = { imNada: true };
  const mf = R.midasAuto(full, END);
  assert.equal(mf.logged, 90); assert.equal(mf.partial, false); assert.equal(mf.total, 0);
});

test('MIDAS: sin datos de impacto en registros antiguos, todo funciona y vale 0', () => {
  const old = { [key(back(3))]: { pain: 2, vomit: true, dizzy: false, note: 'antiguo', by: 'Mamá', at: 1 } };
  const m = R.midasAuto(old, END);
  assert.equal(m.total, 0); assert.equal(m.logged, 0);
  assert.deepEqual(R.impactOf(old[key(back(3))]), { clase: null, casa: null, planes: false, nada: false });
  assert.deepEqual(R.impactOf(undefined), { clase: null, casa: null, planes: false, nada: false });
});

test('Impacto: en clase y en casa solo una opción a la vez, y al repetirla se desmarca', () => {
  let d = {};
  const tap = (what, val) => { d = R.mergeDay(d, R.impactToggle(d, what, val), {}); return R.impactOf(d); };
  assert.equal(tap('clase', 'f').clase, 'f');
  assert.equal(tap('clase', 'h').clase, 'h');            // cambia, no se suman
  assert.equal(tap('clase', 'h').clase, null);           // al volver a tocar, se desmarca
  assert.equal(tap('casa', 'h').casa, 'h');
  assert.equal(tap('casa', 'f').casa, 'f');
  assert.equal(tap('casa', 'f').casa, null);
  // independientes entre sí
  tap('clase', 'f'); tap('casa', 'h'); const im = tap('planes');
  assert.deepEqual(im, { clase: 'f', casa: 'h', planes: true, nada: false });
});

test('Impacto: «Hoy no me ha afectado» borra las marcas y marcar otra lo desmarca', () => {
  let d = { imClase: 'f', imCasa: 'h', imPlanes: true };
  d = R.mergeDay(d, R.impactToggle(d, 'nada'), {});
  assert.deepEqual(R.impactOf(d), { clase: null, casa: null, planes: false, nada: true });
  for (const [what, val] of [['clase', 'f'], ['casa', 'h'], ['planes', undefined]]) {
    let e = R.mergeDay({}, R.impactToggle({}, 'nada'), {});
    e = R.mergeDay(e, R.impactToggle(e, what, val), {});
    assert.equal(R.impactOf(e).nada, false, what);
    assert.ok(R.impactOf(e).clase || R.impactOf(e).casa || R.impactOf(e).planes, what);
  }
  // tocar «no me ha afectado» otra vez lo quita
  const off = R.mergeDay(d, R.impactToggle(d, 'nada'), {});
  assert.equal(R.impactOf(off).nada, false);
});

test('Impacto: guardarlo no cambia el dolor, V, M, R, la nota ni las tomas, y al revés', () => {
  const day = { pain: 3, vomit: true, dizzy: true, period: true, note: 'urgencias', date: '2026-12-20', by: 'Papá', at: 5 };
  const meta = { date: '2026-12-20', by: 'Mamá', at: 99 };
  const doses = [dose('trip', at(12, 20, 9)), dose('trip', at(12, 20, 21))];
  const dosesBefore = JSON.stringify(doses);
  const patch = R.impactToggle(day, 'clase', 'f');
  assert.deepEqual(Object.keys(patch).sort(), ['imClase', 'imNada']);   // el parche solo lleva campos de impacto
  const after = R.mergeDay(day, patch, meta);
  for (const k of ['pain', 'vomit', 'dizzy', 'period', 'note']) assert.equal(after[k], day[k], k);
  assert.equal(after.imClase, 'f');
  assert.equal(JSON.stringify(doses), dosesBefore);
  // al revés: cambiar el dolor conserva el impacto
  const back2 = R.mergeDay(after, { pain: 1 }, meta);
  assert.equal(back2.pain, 1);
  assert.deepEqual(R.impactOf(back2), { clase: 'f', casa: null, planes: false, nada: false });
  assert.equal(back2.vomit, true); assert.equal(back2.note, 'urgencias');
  // un día con solo impacto no se considera vacío; sin nada sí
  assert.equal(R.dayIsEmpty(R.mergeDay({}, { imPlanes: true }, meta)), false);
  assert.equal(R.dayIsEmpty(R.mergeDay({ imPlanes: true }, { imPlanes: false }, meta)), true);
  assert.equal(R.dayIsEmpty(R.mergeDay({ pain: 2 }, { pain: null }, meta)), true);
});

test('Cuestionario MIDAS manual: validación (0 a 90, 1+2 y 3+4 no pasan de 90) y total', () => {
  const ok = R.midasCheck(['3', '4', '0', '2', '1']);
  assert.equal(ok.ok, true); assert.equal(ok.total, 10); assert.equal(ok.grade.label, 'Leve');
  assert.equal(R.midasCheck([45, 45, 90, 0, 90]).ok, true);                   // justo en el límite
  assert.equal(R.midasCheck([45, 46, 0, 0, 0]).ok, false);                    // 1+2 = 91
  assert.equal(R.midasCheck([0, 0, 50, 41, 0]).ok, false);                    // 3+4 = 91
  assert.equal(R.midasCheck([91, 0, 0, 0, 0]).ok, false);
  assert.equal(R.midasCheck([-1, 0, 0, 0, 0]).ok, false);
  assert.equal(R.midasCheck(['', 0, 0, 0, 0]).ok, false);                      // hay que contestar todo
  assert.equal(R.midasCheck([1.5, 0, 0, 0, 0]).ok, false);
  assert.equal(R.midasCheck([0, 0, 0, 0, 91]).ok, false);
  assert.equal(R.midasCheck([0, 0, 0, 0, 0]).grade.label, 'Mínima o ninguna');
});

test('ritmo máximo: tomas que quedan, días y cada cuánto', () => {
  const movil = tript({ count: 10, unit: 'tomas', window: 'movil' });
  const mk = (...ds) => ds.map((d) => dose('trip', at(12, d)));
  const hoy = at(12, 25, 13);
  // 6 de 10, recupera 1 el 17 de enero: 23 días, 1 cada 4
  assert.deepEqual(R.pace(movil, mk(18, 20, 22, 24), hoy), { days: 23, every: 4, perDay: 1 });
  // sin tomas: 10 para 30 días, 1 cada 3
  assert.deepEqual(R.pace(movil, [], hoy), { days: 30, every: 3, perDay: 1 });
  // quedan 2 y mañana recupera 1, pero las demás tardan: no puede decir «1 al día»
  const ocho = [dose('trip', at(11, 26)), ...mk(17, 18, 19, 20, 21, 22, 23)];
  assert.deepEqual(R.pace(movil, ocho, hoy), { days: 1, every: 8, perDay: 1 });
  // agotado: no hay ritmo
  assert.equal(R.pace(movil, mk(10, 11, 12, 13, 14, 15, 16, 17, 18, 19), hoy), null);
  // mes natural: hasta el reinicio del día 1
  const nat = tript({ count: 10, unit: 'tomas', window: 'natural' });
  assert.deepEqual(R.pace(nat, mk(3, 8, 12, 20), hoy), { days: 7, every: 2, perDay: 1 });
  // límite en días: dos tomas el mismo día gastan un día, y hoy ya contado no gasta otro
  const dd = tript({ count: 3, unit: 'dias', window: 'natural' });
  assert.deepEqual(R.pace(dd, [...mk(25, 25)], hoy), { days: 7, every: 3, perDay: 1 });
  // tomar hoy siguiendo el ritmo no cambia el ritmo
  assert.equal(R.pace(movil, mk(25), hoy).every, 3);
  assert.equal(R.pace(tript({ count: 15, unit: 'dias', window: 'movil' }), mk(2, 9, 25), hoy).every, 2);
  // límite alto: varias al día, sin pasar del máximo en 24 h
  assert.equal(R.pace(tript({ count: 90, unit: 'tomas', window: 'movil' }), [], hoy).perDay, 3);
  assert.equal(R.pace(tript({ count: 90, unit: 'tomas', window: 'movil' }, { maxPer24h: 2 }), [], hoy).perDay, 2);
});

test('ritmo máximo: seguirlo nunca llega al límite (casos al azar)', () => {
  let x = 7; const rnd = (k) => (x = (x * 1103515245 + 12345) % 2147483648) % k;
  const med = tript({ count: 10, unit: 'tomas', window: 'movil' });
  const now = at(6, 15, 9);
  for (let c = 0; c < 200; c++) {
    const ds = []; for (let i = rnd(10); i > 0; i--) ds.push(dose('trip', R.addDays(at(6, 15, 8), -rnd(30))));
    const p = R.pace(med, ds, now);
    const hoyYa = ds.some((d) => R.dayKey(d.t) === R.dayKey(now));
    for (let k = hoyYa ? p.every : 0; k < 90; k += p.every) {
      const t = R.addDays(now, k);
      assert.ok(R.computeStatus(med, ds, t).limit.remaining >= 1, 'caso ' + c + ' día ' + k);
      ds.push(dose('trip', t));
    }
  }
});
