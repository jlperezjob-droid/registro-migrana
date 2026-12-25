/*
 * Lógica de cálculo de límites. Sin dependencias del DOM para poder probarla con Node.
 *
 * Modelo:
 *   med   = { id, name, color, limit: { count, unit: 'tomas'|'dias', window: 'movil'|'natural' } | null,
 *             maxPer24h: number|null, minHours: number|null, archived: bool }
 *   dose  = { id, medId, t: ms epoch, pain: 1..10|null, note: string }
 */
(function (root) {
  'use strict';

  var HOUR = 3600000;
  var DAY = 86400000;
  var WINDOW_DAYS = 30;

  function startOfDay(ms) { var d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function addDays(ms, n) { var d = new Date(ms); d.setDate(d.getDate() + n); return d.getTime(); }
  function startOfMonth(ms) { var d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), 1).getTime(); }
  function startOfNextMonth(ms) { var d = new Date(ms); return new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime(); }
  function daysBetween(a, b) { return Math.round((startOfDay(b) - startOfDay(a)) / DAY); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function dayKey(ms) { var d = new Date(ms); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

  /** Inicio del periodo que cuenta para el límite (incluido). */
  function periodStart(limit, now) {
    if (limit && limit.window === 'natural') return startOfMonth(now);
    return startOfDay(addDays(now, -(WINDOW_DAYS - 1))); // últimos 30 días contando hoy
  }

  /** Días (inicio de día en ms) que forman el periodo, para dibujar la tira. */
  function periodDays(limit, now) {
    var out = [];
    var start = periodStart(limit, now);
    var end = (limit && limit.window === 'natural') ? addDays(startOfNextMonth(now), -1) : startOfDay(now);
    for (var d = start; d <= end; d = addDays(d, 1)) out.push(d);
    return out;
  }

  function uniqueDays(list) {
    var seen = {}, out = [];
    for (var i = 0; i < list.length; i++) {
      var k = startOfDay(list[i].t);
      if (!seen[k]) { seen[k] = true; out.push(k); }
    }
    return out.sort(function (a, b) { return a - b; });
  }

  /**
   * Estado de un medicamento en el instante `now`.
   * Devuelve cuántas quedan, si puede tomar ya y, si no, desde cuándo.
   */
  function computeStatus(med, doses, now) {
    var mine = doses
      .filter(function (d) { return d.medId === med.id && d.t <= now; })
      .sort(function (a, b) { return a.t - b.t; });
    var last = mine.length ? mine[mine.length - 1] : null;
    var res = {
      medId: med.id,
      last: last,
      blocks: [],        // [{ type: 'limite'|'24h'|'intervalo', until: ms }]
      canTake: true,
      nextAt: null,      // ms desde el que puede volver a tomar (si está bloqueado)
      level: 'ok',       // 'ok' | 'pocas' | 'espera' | 'bloqueado'
      limit: null
    };

    var todayStart = startOfDay(now);

    if (med.limit && med.limit.count > 0) {
      var L = med.limit.count;
      var natural = med.limit.window === 'natural';
      var start = periodStart(med.limit, now);
      var inPeriod = mine.filter(function (d) { return d.t >= start; });
      var used, blocked, availableAt = null, nextRelease = null, releaseCount = 0, todayCounted = false;

      if (med.limit.unit === 'dias') {
        var days = uniqueDays(inPeriod);
        used = days.length;
        todayCounted = days.indexOf(todayStart) !== -1;
        // Si hoy ya cuenta como día de toma, otra toma hoy no gasta un día nuevo.
        blocked = used > L || (used >= L && !todayCounted);
        if (used >= L) availableAt = natural ? startOfNextMonth(now) : addDays(days[used - L], WINDOW_DAYS);
        if (used > 0) {
          nextRelease = natural ? startOfNextMonth(now) : addDays(days[0], WINDOW_DAYS);
          releaseCount = natural ? used : 1;
        }
      } else {
        used = inPeriod.length;
        blocked = used >= L;
        if (used >= L) availableAt = natural ? startOfNextMonth(now) : addDays(startOfDay(inPeriod[used - L].t), WINDOW_DAYS);
        if (used > 0) {
          var firstDay = startOfDay(inPeriod[0].t);
          nextRelease = natural ? startOfNextMonth(now) : addDays(firstDay, WINDOW_DAYS);
          releaseCount = natural ? used : inPeriod.filter(function (d) { return startOfDay(d.t) === firstDay; }).length;
        }
      }

      res.limit = {
        count: L,
        unit: med.limit.unit,
        window: med.limit.window,
        used: used,
        remaining: Math.max(0, L - used),
        over: Math.max(0, used - L),
        todayCounted: todayCounted,
        periodStart: start,
        nextRelease: nextRelease,   // cuándo se libera la más antigua (aunque no esté bloqueado)
        releaseCount: releaseCount, // cuántas se liberan ese día
        availableAt: availableAt    // cuándo podrá tomar en un día nuevo si se ha agotado
      };
      if (blocked) res.blocks.push({ type: 'limite', until: availableAt });
    }

    if (med.maxPer24h > 0) {
      var recent = mine.filter(function (d) { return d.t > now - DAY; });
      if (recent.length >= med.maxPer24h) {
        res.blocks.push({ type: '24h', until: recent[recent.length - med.maxPer24h].t + DAY });
      }
    }

    if (med.minHours > 0 && last) {
      var until = last.t + med.minHours * HOUR;
      if (until > now) res.blocks.push({ type: 'intervalo', until: until });
    }

    if (res.blocks.length) {
      res.canTake = false;
      res.nextAt = Math.max.apply(null, res.blocks.map(function (b) { return b.until; }));
      res.level = res.blocks.some(function (b) { return b.type === 'limite'; }) ? 'bloqueado' : 'espera';
    } else if (res.limit) {
      var warnAt = Math.max(1, Math.ceil(res.limit.count * 0.2));
      if (res.limit.remaining <= warnAt) res.level = 'pocas';
    }
    return res;
  }

  /**
   * Ritmo máximo para no quedarse sin tomas antes de recuperar otras, a partir de res.limit de computeStatus.
   * Devuelve null si no quedan; si no, { days, every, perDay }: «quedan para `days` días, 1 cada `every` días»
   * (o `perDay` al día si cabe más de una). Se simula tomar una hoy (salvo que ya la haya tomado) y luego cada N días, teniendo en cuenta
   * todas las fechas en que se van liberando las anteriores, no solo la primera.
   */
  function pace(med, doses, now) {
    var L = computeStatus(med, doses, now).limit;
    if (!L || !L.remaining) return null;
    var natural = L.window === 'natural', byDay = L.unit === 'dias';
    var end = natural ? startOfNextMonth(now) : (L.nextRelease || addDays(now, WINDOW_DAYS));
    var days = daysBetween(now, end);
    var horizon = natural ? days : 2 * WINDOW_DAYS;
    var old = {}; // tomas (o días) ya gastadas, por antigüedad en días: 0 = hoy, -1 = ayer...
    doses.forEach(function (d) {
      if (d.medId !== med.id || d.t > now || d.t < L.periodStart) return;
      var k = daysBetween(now, d.t); old[k] = byDay ? 1 : (old[k] || 0) + 1;
    });
    var takenToday = !!old[0]; // si hoy ya tomó, el ritmo cuenta desde hoy: la siguiente es dentro de N días
    function fits(every, n) {
      var used = Object.assign({}, old);
      for (var d = takenToday ? every : 0; d < horizon; d += every) {
        used[d] = (used[d] || 0) + n;
        var sum = 0;
        Object.keys(used).forEach(function (k) { if (natural || +k > d - WINDOW_DAYS) sum += used[k]; });
        if (sum > L.count) return false;
      }
      return true;
    }
    var every = 1, perDay = 1;
    while (every < WINDOW_DAYS && !fits(every, 1)) every++;
    if (every === 1 && !byDay) while (perDay < (med.maxPer24h || 24) && fits(1, perDay + 1)) perDay++;
    return { days: days, every: every, perDay: perDay };
  }

  /** Recuento de tomas por día para una lista de días (para la tira y el calendario). */
  function countsByDay(doses, medId) {
    var out = {};
    doses.forEach(function (d) {
      if (medId && d.medId !== medId) return;
      var k = startOfDay(d.t);
      out[k] = (out[k] || 0) + 1;
    });
    return out;
  }

  /** Días distintos con cualquier medicación en los últimos 30 días (contando hoy). */
  function daysWithMedication(doses, now, medIds) {
    var start = startOfDay(addDays(now, -(WINDOW_DAYS - 1)));
    var list = doses.filter(function (d) {
      return d.t >= start && d.t <= now && (!medIds || medIds.indexOf(d.medId) !== -1);
    });
    return uniqueDays(list).length;
  }

  /* ---------- Estado diario (dolor, vómitos, mareo) y resúmenes ---------- */

  // Dolor: null sin apuntar · 0 sin dolor · 1 leve · 2 medio · 3 fuerte (como en el papel: 1 / X / XX)
  var PAIN_SYMBOL = ['', '1', 'X', 'XX'];
  var PAIN_LABEL = ['Sin dolor', 'Leve', 'Medio', 'Fuerte'];
  var TRIPTAN_RE = /tript[aá]n|relpax|zomig|maxalt|imigran|almogran|naramig|frovatr/i;

  function keyToMs(key) { var p = key.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]).getTime(); }
  function keyOf(y, m, d) { return y + '-' + pad(m + 1) + '-' + pad(d); }

  /** Un medicamento es triptán si se marcó así o, si no se ha dicho, por su nombre. */
  function isTriptan(med) {
    if (!med) return false;
    if (med.triptan === true || med.triptan === false) return med.triptan;
    return TRIPTAN_RE.test(med.name || '');
  }

  /** Tomas agrupadas por día (clave AAAA-MM-DD). */
  function indexDoses(doses) {
    var idx = {};
    doses.forEach(function (d) { var k = dayKey(d.t); (idx[k] = idx[k] || []).push(d); });
    Object.keys(idx).forEach(function (k) { idx[k].sort(function (a, b) { return a.t - b.t; }); });
    return idx;
  }

  function byId(list) { var o = {}; list.forEach(function (x) { o[x.id] = x; }); return o; }

  /** Lo que se pinta en una casilla del calendario para un día. */
  function dayCell(key, days, idx, medsById) {
    var st = days[key] || null;
    var list = idx[key] || [];
    var triptan = list.some(function (d) { return isTriptan(medsById[d.medId]); });
    var pain = st && st.pain != null ? st.pain : null;
    var parts = [];
    if (pain > 0) parts.push(PAIN_SYMBOL[pain]);
    if (st && st.vomit) parts.push('V');
    if (st && st.dizzy) parts.push('M');
    if (triptan) parts.push('T');
    if (st && st.period) parts.push('R');
    return {
      key: key, pain: pain, vomit: !!(st && st.vomit), dizzy: !!(st && st.dizzy), triptan: triptan, period: !!(st && st.period),
      doses: list, note: (st && st.note) || '', text: parts.join(' '), status: st
    };
  }

  /** Resumen de un mes natural hasta hoy (los días futuros no cuentan). */
  function monthSummary(y, m, days, idx, meds, now) {
    var medsById = byId(meds);
    var nd = new Date(y, m + 1, 0).getDate();
    var todayKey = dayKey(now);
    var s = { year: y, month: m, elapsed: 0, painDays: 0, leve: 0, medio: 0, fuerte: 0, sinDolor: 0, sinApuntar: 0,
              vomit: 0, dizzy: 0, period: 0, medDays: 0, triptanDoses: 0, triptanDays: 0, perMed: {} };
    for (var d = 1; d <= nd; d++) {
      var key = keyOf(y, m, d);
      if (key > todayKey) break;
      s.elapsed++;
      var c = dayCell(key, days, idx, medsById);
      if (c.pain === null) s.sinApuntar++;
      else if (c.pain === 0) s.sinDolor++;
      else { s.painDays++; if (c.pain === 1) s.leve++; else if (c.pain === 2) s.medio++; else s.fuerte++; }
      if (c.vomit) s.vomit++;
      if (c.dizzy) s.dizzy++;
      if (c.period) s.period++;
      if (c.doses.length) s.medDays++;
      if (c.triptan) s.triptanDays++;
      var seen = {};
      c.doses.forEach(function (dd) {
        var pm = s.perMed[dd.medId] = s.perMed[dd.medId] || { doses: 0, days: 0 };
        pm.doses++;
        if (!seen[dd.medId]) { pm.days++; seen[dd.medId] = true; }
        if (isTriptan(medsById[dd.medId])) s.triptanDoses++;
      });
    }
    return s;
  }

  /** Valor de un medicamento en el resumen mensual, según cómo se cuenta su límite. */
  function medMonthValue(med, summary) {
    var pm = summary.perMed[med.id] || { doses: 0, days: 0 };
    var unit = med.limit && med.limit.unit === 'dias' ? 'dias' : 'tomas';
    var value = unit === 'dias' ? pm.days : pm.doses;
    var limit = med.limit && med.limit.count > 0 ? med.limit.count : null;
    return { value: value, unit: unit, limit: limit, over: limit !== null && value > limit };
  }

  /** Lista de meses [{y, m}] en orden: los `n` que acaban en (endY, endM). */
  function monthsRange(endY, endM, n) {
    var out = [];
    for (var i = n - 1; i >= 0; i--) { var d = new Date(endY, endM - i, 1); out.push({ y: d.getFullYear(), m: d.getMonth() }); }
    return out;
  }

  /* ---------- Regla y migraña ---------- */
  // Ventana perimenstrual (ICHD-3): día 1 ± 2, es decir, días −2 a +3. El día 1 es el primero de la regla
  // y el anterior es el −1 (no hay día 0). En fechas: del inicio − 2 al inicio + 2.
  var NEW_CYCLE_GAP = 10;   // días sin regla para considerar que empieza un ciclo nuevo
  var PROFILE_DAYS = [-7, -6, -5, -4, -3, -2, -1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

  /** Reglas registradas: [{ start, end, days }] (start/end = inicio de día en ms), en orden. */
  function periodRuns(days) {
    var keys = Object.keys(days).filter(function (k) { return days[k] && days[k].period; }).sort();
    var runs = [];
    keys.forEach(function (k) {
      var ms = keyToMs(k), last = runs[runs.length - 1];
      if (last && daysBetween(last.end, ms) < NEW_CYCLE_GAP) { last.end = ms; last.days++; }
      else runs.push({ start: ms, end: ms, days: 1 });
    });
    return runs;
  }

  /** Día del ciclo (−7…+10, sin 0) de una fecha respecto a un inicio de regla. */
  function cycleDayOf(ms, start) {
    var d = daysBetween(start, ms);
    return d < 0 ? d : d + 1;
  }
  function dateOfCycleDay(start, k) { return addDays(start, k < 0 ? k : k - 1); }

  /** Situación de un día: dentro de la regla, en la ventana, y la próxima regla estimada. */
  function periodStatus(days, ms) {
    var runs = periodRuns(days);
    var day = startOfDay(ms), out = { runs: runs, inPeriod: null, window: null, avgCycle: null, next: null };
    runs.forEach(function (r) {
      if (day >= r.start && day <= r.end) out.inPeriod = { dayN: daysBetween(r.start, day) + 1, start: r.start };
      var k = cycleDayOf(day, r.start);
      if (k >= -2 && k <= 3) out.window = { k: k, start: r.start, until: addDays(r.start, 2) };
    });
    // Ciclo medio con los intervalos razonables (si falta una regla por apuntar, ese intervalo no cuenta)
    var gaps = [];
    for (var i = 1; i < runs.length; i++) {
      var g = daysBetween(runs[i - 1].start, runs[i].start);
      if (g >= 18 && g <= 45) gaps.push(g);
    }
    if (gaps.length) {
      out.avgCycle = Math.round(gaps.reduce(function (a, b) { return a + b; }, 0) / gaps.length);
      var next = addDays(runs[runs.length - 1].start, out.avgCycle);
      // Si ya pasó la fecha prevista sin apuntarla (hasta 10 días), se muestra como retraso; si no, el ciclo siguiente
      if (next < day && daysBetween(next, day) <= 10 && !out.inPeriod) out.late = daysBetween(next, day);
      else while (next < day) next = addDays(next, out.avgCycle);
      out.next = next;
    }
    return out;
  }

  /** Claves de los días de ventana (−2 a +3) de todas las reglas. */
  function windowKeys(runs) {
    var set = {};
    runs.forEach(function (r) { for (var i = -2; i <= 2; i++) set[dayKey(addDays(r.start, i))] = true; });
    return set;
  }

  /**
   * Análisis entre dos fechas (claves AAAA-MM-DD, incluidas), solo con días que tienen el dolor apuntado.
   * «Dolor fuerte» aquí es medio o fuerte (X o XX).
   */
  function periodAnalysis(days, idx, meds, fromKey, toKey, now) {
    var medsById = byId(meds);
    var todayKey = dayKey(now);
    if (toKey > todayKey) toKey = todayKey;
    var all = periodRuns(days);
    var runs = all.filter(function (r) { var k = dayKey(r.start); return k >= fromKey && k <= toKey; });
    var win = windowKeys(all);
    var res = { runs: runs, inside: { days: 0, pain: 0, heavy: 0 }, outside: { days: 0, pain: 0, heavy: 0 }, cycles: [], profile: [],
                cyclesWithHeavy: 0, avgCycle: null, avgPeriod: null };
    for (var d = keyToMs(fromKey); dayKey(d) <= toKey; d = addDays(d, 1)) {
      var k = dayKey(d), st = days[k];
      if (!st || st.pain == null) continue;
      var bucket = win[k] ? res.inside : res.outside;
      bucket.days++;
      if (st.pain > 0) bucket.pain++;
      if (st.pain >= 2) bucket.heavy++;
    }
    runs.forEach(function (r) {
      var i = all.indexOf(r), nextRun = all[i + 1];
      var c = { start: r.start, periodDays: r.days, cycleLength: nextRun ? daysBetween(r.start, nextRun.start) : null,
                windowRecorded: 0, windowPain: 0, windowHeavy: 0, windowTriptan: 0 };
      for (var j = -2; j <= 2; j++) {
        var key = dayKey(addDays(r.start, j)), st = days[key];
        if (st && st.pain != null) { c.windowRecorded++; if (st.pain > 0) c.windowPain++; if (st.pain >= 2) c.windowHeavy++; }
        (idx[key] || []).forEach(function (x) { if (isTriptan(medsById[x.medId])) c.windowTriptan++; });
      }
      if (c.windowHeavy > 0) res.cyclesWithHeavy++;
      res.cycles.push(c);
    });
    PROFILE_DAYS.forEach(function (kk) {
      var p = { k: kk, days: 0, heavy: 0 };
      runs.forEach(function (r) {
        var st = days[dayKey(dateOfCycleDay(r.start, kk))];
        if (st && st.pain != null) { p.days++; if (st.pain >= 2) p.heavy++; }
      });
      res.profile.push(p);
    });
    var lens = res.cycles.map(function (c) { return c.cycleLength; }).filter(function (g) { return g && g >= 18 && g <= 45; });
    if (lens.length) res.avgCycle = Math.round(lens.reduce(function (a, b) { return a + b; }, 0) / lens.length);
    if (runs.length) res.avgPeriod = Math.round(10 * runs.reduce(function (a, r) { return a + r.days; }, 0) / runs.length) / 10;
    return res;
  }

  /* ---------- Impacto diario y puntuación MIDAS ---------- */
  // Campos del día: imClase y imCasa ('f' = falté / no pude · 'h' = rendí la mitad o menos · null), imPlanes (bool), imNada (bool).
  var MIDAS_DAYS = 90;
  var MIDAS_LABELS = [
    'Días que faltó a clase o al trabajo',
    'Días que rindió la mitad o menos en clase o en el trabajo',
    'Días que no pudo hacer las tareas de casa',
    'Días que rindió la mitad o menos en las tareas de casa',
    'Días que se perdió planes familiares, sociales o de ocio'
  ];
  var MIDAS_GRADES = [
    { n: 1, label: 'Mínima o ninguna', max: 5 }, { n: 2, label: 'Leve', max: 10 },
    { n: 3, label: 'Moderada', max: 20 }, { n: 4, label: 'Grave', max: Infinity }
  ];

  /** Un día se guarda como un objeto parcial; esto da siempre la misma forma para leer el impacto. */
  function impactOf(st) {
    st = st || {};
    return {
      clase: st.imClase === 'f' || st.imClase === 'h' ? st.imClase : null,
      casa: st.imCasa === 'f' || st.imCasa === 'h' ? st.imCasa : null,
      planes: !!st.imPlanes, nada: !!st.imNada
    };
  }

  /**
   * Qué cambia al tocar un botón del impacto. Devuelve solo los campos de impacto que se modifican
   * (el dolor, V, M, R, la nota y las tomas no se tocan nunca).
   * what: 'clase' | 'casa' (val 'f' o 'h') · 'planes' · 'nada'
   */
  function impactToggle(st, what, val) {
    var im = impactOf(st);
    if (what === 'nada') {
      return im.nada ? { imNada: false } : { imClase: null, imCasa: null, imPlanes: false, imNada: true };
    }
    var p = { imNada: false };
    if (what === 'clase') p.imClase = im.clase === val ? null : val;
    else if (what === 'casa') p.imCasa = im.casa === val ? null : val;
    else if (what === 'planes') p.imPlanes = !im.planes;
    return p;
  }

  /** Une lo que ya había del día con el cambio; los campos que no se mencionan se conservan tal cual. */
  function mergeDay(prev, patch, meta) {
    return Object.assign({ pain: null, vomit: false, dizzy: false, period: false, note: '' }, prev || {}, patch, meta);
  }
  function dayIsEmpty(d) {
    var im = impactOf(d);
    return d.pain == null && !d.vomit && !d.dizzy && !d.period && !d.note && !im.clase && !im.casa && !im.planes && !im.nada;
  }

  function midasGrade(total) {
    for (var i = 0; i < MIDAS_GRADES.length; i++) if (total <= MIDAS_GRADES[i].max) return { n: MIDAS_GRADES[i].n, label: MIDAS_GRADES[i].label };
    return { n: 4, label: 'Grave' };
  }

  /**
   * MIDAS calculado con el registro diario: 90 días naturales (hoy o la fecha final, incluida) según la fecha local.
   * Un día cuenta como apuntado si tiene alguna marca de impacto, «no me ha afectado» o el dolor apuntado como «sin dolor».
   * Si un día tuviera marcas y «no me ha afectado» a la vez (dos móviles a la vez), valen las marcas.
   */
  function midasAuto(days, endMs) {
    var end = startOfDay(endMs), start = addDays(end, -(MIDAS_DAYS - 1));
    var q = [0, 0, 0, 0, 0], logged = 0, painDays = 0;
    for (var d = start; d <= end; d = addDays(d, 1)) {
      var st = days[dayKey(d)];
      if (!st) continue;
      var im = impactOf(st), marked = false;
      if (im.clase === 'f') { q[0]++; marked = true; } else if (im.clase === 'h') { q[1]++; marked = true; }
      if (im.casa === 'f') { q[2]++; marked = true; } else if (im.casa === 'h') { q[3]++; marked = true; }
      if (im.planes) { q[4]++; marked = true; }
      if (marked || im.nada || st.pain === 0) logged++;
      if (st.pain > 0) painDays++;
    }
    var total = q.reduce(function (a, b) { return a + b; }, 0);
    return { from: start, to: end, fromKey: dayKey(start), toKey: dayKey(end), q: q, total: total, grade: midasGrade(total),
             logged: logged, span: MIDAS_DAYS, painDays: painDays, partial: logged < MIDAS_DAYS };
  }

  /** Comprueba las 5 respuestas del cuestionario manual (días de 0 a 90). */
  function midasCheck(a) {
    var v = [];
    for (var i = 0; i < 5; i++) {
      var s = a && a[i] != null ? String(a[i]).trim() : '';
      if (!/^\d+$/.test(s)) return { ok: false, field: i, error: 'Contesta las 5 preguntas con un número de días (pon 0 si ningún día).' };
      v.push(parseInt(s, 10));
      if (v[i] > MIDAS_DAYS) return { ok: false, field: i, error: 'Cada respuesta va de 0 a ' + MIDAS_DAYS + ' días.' };
    }
    if (v[0] + v[1] > MIDAS_DAYS) return { ok: false, field: 1, error: 'Las preguntas 1 y 2 no pueden sumar más de ' + MIDAS_DAYS + ' días: un día contado en la 1 no se repite en la 2.' };
    if (v[2] + v[3] > MIDAS_DAYS) return { ok: false, field: 3, error: 'Las preguntas 3 y 4 no pueden sumar más de ' + MIDAS_DAYS + ' días: un día contado en la 3 no se repite en la 4.' };
    var total = v.reduce(function (x, y) { return x + y; }, 0);
    return { ok: true, a: v, total: total, grade: midasGrade(total) };
  }

  var api = {
    MIDAS_DAYS: MIDAS_DAYS, MIDAS_LABELS: MIDAS_LABELS, MIDAS_GRADES: MIDAS_GRADES,
    impactOf: impactOf, impactToggle: impactToggle, mergeDay: mergeDay, dayIsEmpty: dayIsEmpty,
    midasGrade: midasGrade, midasAuto: midasAuto, midasCheck: midasCheck,
    HOUR: HOUR, DAY: DAY, WINDOW_DAYS: WINDOW_DAYS, PROFILE_DAYS: PROFILE_DAYS,
    periodRuns: periodRuns, periodStatus: periodStatus, windowKeys: windowKeys, periodAnalysis: periodAnalysis,
    cycleDayOf: cycleDayOf, dateOfCycleDay: dateOfCycleDay,
    PAIN_SYMBOL: PAIN_SYMBOL, PAIN_LABEL: PAIN_LABEL,
    keyToMs: keyToMs, keyOf: keyOf, isTriptan: isTriptan, indexDoses: indexDoses, byId: byId,
    dayCell: dayCell, monthSummary: monthSummary, medMonthValue: medMonthValue, monthsRange: monthsRange,
    startOfDay: startOfDay, addDays: addDays, startOfMonth: startOfMonth, startOfNextMonth: startOfNextMonth,
    daysBetween: daysBetween, dayKey: dayKey, pad: pad,
    periodStart: periodStart, periodDays: periodDays,
    computeStatus: computeStatus, pace: pace, countsByDay: countsByDay, daysWithMedication: daysWithMedication
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RegMed = api;
})(this);
