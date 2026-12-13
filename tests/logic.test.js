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
