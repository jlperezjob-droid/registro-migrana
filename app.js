(function () {
  'use strict';
  var R = window.RegMed;
  var KEY = 'regmed.v1';
  var APP_VERSION = '2.6.1';
  var COLORS = ['#6cc4b8', '#e3b14f', '#9b8cf0', '#e2706b', '#6aa8e8', '#d98ad0', '#9bc46c'];

  var view = document.getElementById('view');
  var sheet = document.getElementById('sheet');
  var sheetHandlers = {};

  /* ---------- Datos ---------- */
  function uid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }
  function seed() {
    return {
      version: 2,
      // Configuración inicial. Se puede cambiar desde Ajustes.
      meds: [],                       // cada familia añade los suyos
      doses: [],
      days: {},                       // 'AAAA-MM-DD' → { pain, vomit, dizzy, note, by, at }
      config: { patientName: '' },    // compartido con la familia
      midas: [],                      // cuestionarios MIDAS rellenados a mano: { id, date, a[5], total, grade, by, at }
      settings: { theme: 'oscuro', lastBackup: null }   // solo de este móvil
    };
  }
  function isValidState(s) {
    return s && Array.isArray(s.meds) && Array.isArray(s.doses) &&
      s.meds.every(function (m) { return m && m.id && typeof m.name === 'string'; }) &&
      s.doses.every(function (d) { return d && d.id && d.medId && typeof d.t === 'number'; }) &&
      (s.days == null || typeof s.days === 'object');
  }
  function normalize(s) {
    s.version = 2;
    s.settings = Object.assign({ theme: 'oscuro', lastBackup: null }, s.settings || {});
    s.days = s.days && typeof s.days === 'object' && !Array.isArray(s.days) ? s.days : {};
    s.config = Object.assign({ patientName: '' }, s.config || {});
    s.midas = (Array.isArray(s.midas) ? s.midas : []).filter(function (f) {
      return f && f.id && f.date && typeof f.total === 'number' && Array.isArray(f.a) && f.a.length === 5;
    });
    s.meds.forEach(function (m, i) { if (m.order == null) m.order = i; });
    return s;
  }
  function load() {
    try {
      var s = JSON.parse(localStorage.getItem(KEY));
      if (isValidState(s)) return normalize(s);
    } catch (e) {}
    return null;
  }
  var state = load();
  var firstRun = !state;
  if (!state) state = normalize(seed());
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); }
    catch (e) { toast('No se ha podido guardar. Haz una copia de seguridad desde Ajustes.'); }
  }
  if (firstRun) save();

  var today0 = new Date();
  var ui = {
    tab: 'hoy', calMonth: R.startOfMonth(Date.now()), selDay: R.startOfDay(Date.now()),
    statusDay: R.startOfDay(Date.now()),
    hist: { mode: 'mes', fMes: 'med', fAnio: 'todo', year: today0.getFullYear(), half: today0.getMonth() < 6 ? 0 : 1 }
  };

  function med(id) { return state.meds.find(function (m) { return m.id === id; }); }
  function periodOn() { return !!(state.config && state.config.trackPeriod); }
  function impactOn() { return !!(state.config && state.config.trackImpact); }
  function sortMeds(list) { return list.slice().sort(function (a, b) { return (a.order || 0) - (b.order || 0) || a.name.localeCompare(b.name); }); }
  function activeMeds() { return sortMeds(state.meds.filter(function (m) { return !m.archived; })); }
  // Activos y, además, los archivados que tienen tomas en lo que se está viendo (para la leyenda y los totales)
  function histMeds(used) { return sortMeds(state.meds.filter(function (m) { return !m.archived || (used && used[m.id]); })); }
  // Guarda un orden nuevo (los activos primero, en el orden dado; luego los archivados) y sincroniza solo lo que cambia
  function applyOrder(list) {
    var rest = state.meds.filter(function (m) { return list.indexOf(m) === -1; });
    list.concat(sortMeds(rest)).forEach(function (m, i) { if (m.order !== i) putMed(Object.assign({}, m, { order: i })); });
  }

  /* ---------- Escrituras: en este móvil y, si hay sesión, en la familia ---------- */
  var cloud = { available: false, on: false, user: null, error: null, fam: null, pending: null, requests: [], profile: null };
  function who() {
    if (cloud.user) return cloud.user.displayName || (cloud.user.email || '').split('@')[0];
    return null;
  }
  function syncError(e) {
    console.error(e);
    toast(e && e.code === 'permission-denied' ? 'Tu usuario no tiene permiso para guardar en la familia' : 'No se ha podido sincronizar; se reintentará');
  }
  function plain(o) { var c = JSON.parse(JSON.stringify(o)); delete c.id; return c; }
  function push(col, id, data, merge) { if (cloud.on && window.RegSync) window.RegSync.put(col, id, data, merge).catch(syncError); }
  function pull(col, id) { if (cloud.on && window.RegSync) window.RegSync.del(col, id).catch(syncError); }
  function upsert(list, item) {
    var i = list.findIndex(function (x) { return x.id === item.id; });
    if (i < 0) list.push(item); else list[i] = item;
  }
  function putDose(d) { upsert(state.doses, d); save(); push('doses', d.id, plain(d)); }
  function delDose(id) { state.doses = state.doses.filter(function (d) { return d.id !== id; }); save(); pull('doses', id); }
  function putMed(m) { upsert(state.meds, m); save(); push('meds', m.id, plain(m)); }
  function delMed(id) { state.meds = state.meds.filter(function (m) { return m.id !== id; }); save(); pull('meds', id); }
  function putDay(key, patch) {
    var prev = state.days[key], meta = { date: key, by: who(), at: Date.now() };
    var next = R.mergeDay(prev, patch, meta);
    if (R.dayIsEmpty(next)) { delete state.days[key]; save(); pull('days', key); return null; }
    // Si el día ya existía, solo se envía lo que cambia (el dolor y el impacto no se pisan entre móviles)
    state.days[key] = next; save(); push('days', key, prev ? Object.assign({}, patch, meta) : next, !!prev); return next;
  }
  function putMidas(f) { upsert(state.midas, f); save(); push('config', 'midas-' + f.id, plain(f)); }
  function delMidas(id) { state.midas = state.midas.filter(function (f) { return f.id !== id; }); save(); pull('config', 'midas-' + id); }
  function putConfig(patch) { state.config = Object.assign({}, state.config, patch); save(); push('config', 'app', state.config); }

  /* ---------- Formato ---------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
  function fmtTime(ms) { return new Date(ms).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }); }
  function fmtDay(ms) { return new Date(ms).toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', ''); }
  function fmtDayShort(ms) { return new Date(ms).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }); }
  function fmtDayLong(ms) { return new Date(ms).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' }); }
  function relDay(ms, now) {
    var d = R.daysBetween(now, ms);
    if (d === 0) return 'hoy';
    if (d === -1) return 'ayer';
    if (d === 1) return 'mañana';
    return 'el ' + fmtDay(ms);
  }
  function fmtDuration(ms) {
    var m = Math.max(1, Math.ceil(ms / 60000));
    if (m < 60) return m + ' min';
    var h = Math.floor(m / 60), mm = m % 60;
    if (h < 48) return h + ' h' + (mm ? ' ' + mm + ' min' : '');
    return Math.floor(ms / R.DAY) + ' días';
  }
  /** "el jue 3 dic (dentro de 10 días)" o "hoy a las 22:15 (faltan 1 h 49 min)" */
  function whenText(at, now) {
    if (R.startOfDay(at) === at) {
      var d = R.daysBetween(now, at);
      if (d === 1) return '<b>mañana</b> (' + fmtDay(at) + ')';
      return 'el <b>' + fmtDay(at) + '</b> (dentro de ' + d + ' días)';
    }
    return '<b>' + relDay(at, now) + ' a las ' + fmtTime(at) + '</b> (faltan ' + fmtDuration(at - now) + ')';
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function toLocalInput(ms) {
    var d = new Date(ms), p = R.pad;
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function limitText(m) {
    var parts = [];
    if (m.limit) {
      parts.push('Máx. ' + m.limit.count + ' ' + (m.limit.unit === 'dias' ? 'días con toma' : 'tomas') +
        (m.limit.window === 'natural' ? ' por mes natural' : ' en 30 días'));
    } else parts.push('Sin límite mensual');
    if (m.maxPer24h) parts.push('máx. ' + m.maxPer24h + ' en 24 h');
    if (m.minHours) parts.push(String(m.minHours).replace('.', ',') + ' h entre tomas');
    return parts.join(' · ');
  }

  /* ---------- Cabecera y pestañas ---------- */
  function setHeader(title, sub) {
    document.getElementById('title').textContent = title;
    document.getElementById('subtitle').textContent = sub || '';
  }
  function render() {
    document.querySelectorAll('.tabs button').forEach(function (b) {
      if (b.dataset.tab === ui.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    if (ui.tab === 'hoy') renderHoy();
    else if (ui.tab === 'historial') renderHistorial();
    else renderAjustes();
  }

  /* ---------- HOY ---------- */
  function renderHoy() {
    var now = Date.now();
    setHeader('Hoy', cap(fmtDayLong(now)));
    var meds = activeMeds();
    var h = familyCardsHoy('top') + statusCard(now);
    var dwm = R.daysWithMedication(state.doses, now);
    h += '<div class="card summary"><b>' + dwm + '</b><div>' + (dwm === 1 ? 'día' : 'días') +
         ' con alguna medicación<small>en los últimos 30 días</small></div></div>';

    if (!meds.length) {
      h += '<div class="card empty-state"><p>Todavía no hay medicamentos.</p>' +
           '<button class="btn primary" data-act="add-med">Añadir medicamento</button></div>';
    }
    meds.forEach(function (m) { h += medCard(m, R.computeStatus(m, state.doses, now), now); });

    var lb = state.settings.lastBackup;
    if (!cloud.on && state.doses.length >= 5 && (!lb || now - lb > 30 * R.DAY)) {
      h += '<div class="card"><p class="meta" style="margin-bottom:10px">Los datos solo están en este móvil. ' +
           (lb ? 'La última copia es del ' + fmtDayShort(lb) + '.' : 'Aún no has guardado ninguna copia.') + '</p>' +
           '<button class="btn soft block" data-act="export-json">Guardar copia de seguridad</button></div>';
    }
    h += familyCardsHoy('bottom');
    view.innerHTML = h;
  }

  /* Tarjeta «Estado de hoy»: dolor del día, vómitos y mareo (como en el papel) */
  function statusCard(now, dayMs, withNav) {
    if (dayMs == null) { dayMs = ui.statusDay; withNav = true; }
    var day = dayMs, key = R.dayKey(day), today = R.startOfDay(now);
    var c = R.dayCell(key, state.days, R.indexDoses(state.doses.filter(function (d) { return R.dayKey(d.t) === key; })), R.byId(state.meds));
    var st = c.status || {};
    var d = R.daysBetween(day, now);
    var title = d === 0 ? 'Estado de hoy' : d === 1 ? 'Estado de ayer' : 'Estado del ' + fmtDay(day);
    var labels = [['–', 'Sin dolor'], ['1', 'Leve'], ['X', 'Medio'], ['XX', 'Fuerte']];
    var h = '<article class="card daycard">' +
      '<div class="dc-head"><h2>' + (withNav ? title : 'Estado del día') + '</h2>' + (withNav ? '<div class="dc-nav">' +
      '<button class="icon-btn sm" data-act="st-prev" aria-label="Día anterior">‹</button>' +
      '<button class="icon-btn sm" data-act="st-next" aria-label="Día siguiente"' + (day >= today ? ' disabled' : '') + '>›</button></div>' : '') + '</div>' +
      '<div class="painseg" role="group" aria-label="Dolor">';
    labels.forEach(function (l, i) {
      h += '<button class="p' + i + '" data-act="st-pain" data-day="' + key + '" data-v="' + i + '" aria-pressed="' + (c.pain === i) + '"><b>' + l[0] + '</b><span>' + l[1] + '</span></button>';
    });
    h += '</div><div class="toggles' + (periodOn() ? ' three' : '') + '">' +
      '<button data-act="st-vomit" data-day="' + key + '" aria-pressed="' + c.vomit + '"><b>V</b> Vómitos</button>' +
      '<button data-act="st-dizzy" data-day="' + key + '" aria-pressed="' + c.dizzy + '"><b>M</b> Mareo</button>' +
      (periodOn() ? '<button class="period" data-act="st-period" data-day="' + key + '" aria-pressed="' + c.period + '"><b>R</b> Regla</button>' : '') + '</div>';
    if (periodOn()) {
      var ps = R.periodStatus(state.days, day), info = [];
      if (ps.inPeriod) info.push('Día ' + ps.inPeriod.dayN + ' de la regla');
      if (ps.window) info.push((ps.inPeriod ? 'ventana' : 'Ventana de la regla') + ' hasta el ' + fmtDay(ps.window.until));
      if (withNav && day === today && ps.next && !ps.inPeriod) {
        var dn = R.daysBetween(now, ps.next);
        info.push(ps.late ? 'Regla prevista hacia el ' + fmtDay(ps.next) + ' (sin apuntar)'
          : 'Próxima regla estimada: ~' + fmtDay(ps.next) + (dn <= 7 ? ' (en ' + plural(dn, 'día', 'días') + ')' : ''));
      }
      if (info.length) h += '<p class="meta dc-r">' + info.join(' · ') + '</p>';
    }
    var trip = c.doses.filter(function (x) { return R.isTriptan(med(x.medId)); });
    if (trip.length) {
      h += '<p class="meta dc-r"><b>T</b> ' + trip.map(function (x) { return esc(med(x.medId).name) + ' a las ' + fmtTime(x.t); }).join(', ') + '</p>';
    }
    if (impactOn()) h += impactBlock(key, c.status);
    h += '<div class="dc-foot">' +
      (c.text || c.pain === 0 ? '<span class="cellchip ' + painClass(c) + '">' + (c.text || 'Sin dolor') + '</span>' : '<span class="meta">Sin apuntar</span>') +
      '<span class="meta dc-by">' + (st.by ? 'Apuntado por ' + esc(st.by) + ' · ' + fmtTime(st.at) : '') + '</span>' +
      '<button class="btn ghost small" data-act="st-note" data-day="' + key + '">' + (c.note ? 'Ver nota' : 'Nota') + '</button></div>' +
      (c.note ? '<p class="meta dc-note">' + esc(c.note) + '</p>' : '') + '</article>';
    return h;
  }
  /* Impacto del dolor en el día (para la puntuación MIDAS) */
  function impactBlock(key, st) {
    var im = R.impactOf(st);
    var btn = function (w, v, label, on) {
      return '<button data-act="im" data-w="' + w + '" data-v="' + v + '" data-day="' + key + '" aria-pressed="' + on + '">' + label + '</button>';
    };
    return '<div class="impact" role="group" aria-label="Impacto del dolor de cabeza">' +
      '<p class="im-q">¿Te ha afectado hoy el dolor de cabeza?</p>' +
      '<span class="im-l">Clase o trabajo</span><div class="toggles">' + btn('clase', 'f', 'Falté', im.clase === 'f') + btn('clase', 'h', 'Rendí la mitad o menos', im.clase === 'h') + '</div>' +
      '<span class="im-l">Tareas de casa</span><div class="toggles">' + btn('casa', 'f', 'No pude', im.casa === 'f') + btn('casa', 'h', 'Rendí la mitad o menos', im.casa === 'h') + '</div>' +
      '<span class="im-l">Planes familiares, sociales o de ocio</span><div class="toggles one">' + btn('planes', '1', 'Me los perdí', im.planes) + '</div>' +
      '<div class="toggles one im-none">' + btn('nada', '1', 'Hoy no me ha afectado', im.nada) + '</div></div>';
  }
  function painClass(c) { return c.pain != null ? 'p' + c.pain : (c.vomit && c.dizzy ? 'pvm' : c.vomit ? 'pv' : c.dizzy ? 'pm' : ''); }
  function noteSheet(key) {
    var cur = (state.days[key] || {}).note || '';
    openSheet('<h3>Nota del ' + fmtDay(R.keyToMs(key)) + '</h3>' +
      '<label><span class="lbl">Qué ha pasado ese día</span><input type="text" name="note" maxlength="200" value="' + esc(cur) + '" placeholder="Ej.: con aura, urgencias, no fue a clase"></label>' +
      '<div class="sheet-actions"><button type="button" class="btn primary" data-s="save">Guardar</button>' +
      '<button type="button" class="btn ghost" data-s="cancel">Cancelar</button></div>',
      { save: function () { putDay(key, { note: sheet.querySelector('[name=note]').value.trim() }); closeSheet(); render(); } });
  }

  function medCard(m, st, now) {
    var L = st.limit;
    var pill = { ok: ['ok', 'Disponible'], pocas: ['warn', 'Quedan pocas'], espera: ['warn', 'Espera'],
                 bloqueado: ['bad', 'Límite alcanzado'] }[st.level];
    var stock = '';
    if (L) stock = L.remaining === 0 ? ' stock-zero' : (L.remaining <= Math.max(1, Math.ceil(L.count * 0.2)) ? ' stock-low' : '');
    var h = '<article class="card med lvl-' + st.level + stock + '" style="--c:' + esc(m.color) + '">';
    h += '<div class="med-head"><span class="dot"></span><h2>' + esc(m.name) + '</h2><span class="pill ' + pill[0] + '">' + pill[1] + '</span></div>';

    if (L) {
      var dias = L.unit === 'dias';
      var unitWord = dias ? (L.count === 1 ? 'día' : 'días') : (L.count === 1 ? 'toma' : 'tomas');
      var pc = R.pace(m, state.doses, now);
      h += '<div class="big"><span class="num">' + L.remaining + '</span><span class="of">de ' + L.count + ' ' + unitWord + (dias && pc ? ' de toma' : '') +
           (pc ? (pc.days <= 1 ? ' hasta mañana' : ' para ' + pc.days + ' días')
               : ' disponibles' + (L.window === 'natural' ? ' este mes' : '')) + '</span></div>';
      if (L.count <= 31) {
        h += '<div class="segs" aria-hidden="true">';
        for (var i = 0; i < L.count; i++) h += '<i class="' + (i < L.remaining ? 'on' : '') + '"></i>';
        h += '</div>';
      } else {
        h += '<div class="bar" aria-hidden="true"><i style="width:' + (L.remaining / L.count * 100) + '%"></i></div>';
      }
      if (pc) {
        // Ritmo máximo para que lleguen, y cuándo recupera
        h += '<p class="pace"><b>' + (pc.every > 1 ? '1 cada ' + pc.every + ' días' : pc.perDay + ' al día') + '</b> como máximo</p>';
        if (L.nextRelease) {
          h += '<p class="meta pace-next">' + (L.window === 'natural' ? 'Se reinicia el ' : 'Recupera ' + L.releaseCount + ' el ') +
               fmtDay(L.nextRelease).replace(' de ', ' ') + '</p>';
        }
      } else {
        h += '<p class="meta">' + (dias ? plural(L.used, 'día con toma', 'días con toma') : plural(L.used, 'toma', 'tomas')) +
             (L.window === 'natural' ? ' este mes' : ' en los últimos 30 días') +
             (L.over ? ' · <b>' + L.over + ' por encima del límite</b>' : '') + '</p>';
      }
    } else {
      var start30 = R.startOfDay(R.addDays(now, -(R.WINDOW_DAYS - 1)));
      var n30 = state.doses.filter(function (d) { return d.medId === m.id && d.t >= start30 && d.t <= now; }).length;
      h += '<div class="big"><span class="num">' + n30 + '</span><span class="of">' + (n30 === 1 ? 'toma' : 'tomas') +
           ' en los últimos 30 días</span></div><p class="meta">' + esc(limitText(m)) + '</p>';
    }

    // Tira de días del periodo
    var days = R.periodDays(m.limit, now);
    var counts = R.countsByDay(state.doses, m.id);
    var today = R.startOfDay(now);
    h += '<div class="strip" aria-hidden="true">';
    days.forEach(function (d) {
      var c = counts[d] || 0;
      h += '<i class="' + (c >= 2 ? 'c2' : c === 1 ? 'c1' : '') + (d === today ? ' today' : '') + (d > today ? ' future' : '') + '"></i>';
    });
    h += '</div><div class="strip-labels"><span>' + fmtDayShort(days[0]) + '</span><span>' +
         (days[days.length - 1] === today ? 'hoy' : fmtDayShort(days[days.length - 1])) + '</span></div>';

    // Estado
    if (!st.canTake) {
      var reasons = st.blocks.map(function (b) {
        if (b.type === 'limite') return 'Ha llegado al límite (' + L.count + ' ' + (L.unit === 'dias' ? 'días' : 'tomas') +
          (L.window === 'natural' ? ' este mes' : ' en 30 días') + ').';
        if (b.type === '24h') return 'Máximo ' + plural(m.maxPer24h, 'toma', 'tomas') + ' en 24 h.';
        return 'Deben pasar ' + String(m.minHours).replace('.', ',') + ' h entre tomas.';
      });
      h += '<div class="status ' + (st.level === 'bloqueado' ? 'bad' : 'warn') + '">Según la pauta, la próxima sería ' + whenText(st.nextAt, now) +
           '<small>' + reasons.join(' ') + '</small></div>';
    } else if (L && L.unit === 'dias' && L.todayCounted) {
      h += '<div class="status">Hoy ya cuenta como día de toma: otra toma hoy no gasta un día más.</div>';
    }

    // Acciones
    h += '<div class="actions"><button class="btn ' + (st.canTake ? 'primary' : 'soft') + '" data-act="take" data-id="' + m.id + '">' +
         (st.canTake ? 'Registrar toma' : 'Registrar igualmente') + '</button>' +
         '<button class="btn ghost" data-act="take-other" data-id="' + m.id + '">Otra hora</button></div>';

    if (st.last) {
      h += '<p class="last">Última toma: ' + relDay(st.last.t, now) + ' a las ' + fmtTime(st.last.t) +
           ' · hace ' + fmtDuration(now - st.last.t) + '</p>';
    }
    return h + '</article>';
  }

  /* ---------- Registrar ---------- */
  function quickTake(id) {
    var m = med(id), now = Date.now();
    var st = R.computeStatus(m, state.doses, now);
    if (!st.canTake) {
      confirmSheet('¿Registrar igualmente?',
        'Según la pauta, ' + esc(m.name) + ' no tocaría hasta ' + whenText(st.nextAt, now) +
        '. Si ya la has tomado, regístrala: que la cuenta sea real también sirve para el médico.',
        'Registrar toma', function () { addDose(id, Date.now()); });
      return;
    }
    addDose(id, now);
  }
  function addDose(medId, t, pain, note) {
    var d = { id: uid(), medId: medId, t: t, pain: pain || null, note: note || '', by: who(), at: Date.now() };
    putDose(d);
    render();
    toast(med(medId).name + ' registrada a las ' + fmtTime(t), [
      { label: 'Detalles', fn: function () { doseSheet(d.id); } },
      { label: 'Deshacer', fn: function () { removeDose(d.id); toast('Toma eliminada'); } }
    ]);
  }
  function removeDose(id) { delDose(id); render(); }

  /* ---------- Hojas (diálogos) ---------- */
  var sheetSeq = 0;   // cambia cada vez que se abre una hoja nueva
  function openSheet(html, handlers, onMount) {
    sheetSeq++;
    sheetHandlers = handlers || {};
    sheet.innerHTML = '<div class="sheet">' + html + '</div>';
    if (!sheet.open) sheet.showModal();
    // Que no salte el teclado del móvil al abrir: el foco va a la hoja, no al primer campo
    var root = sheet.querySelector('.sheet');
    root.setAttribute('tabindex', '-1');
    root.focus({ preventScroll: true });
    if (onMount) onMount(root);
  }
  function closeSheet() { if (sheet.open) sheet.close(); }
  sheet.addEventListener('click', function (e) {
    if (e.target === sheet) { closeSheet(); return; }
    var b = e.target.closest('[data-s]');
    if (!b) return;
    var fn = sheetHandlers[b.dataset.s];
    if (fn) fn(b); else if (b.dataset.s === 'cancel') closeSheet();
  });
  sheet.addEventListener('cancel', function () { sheetHandlers = {}; });

  function confirmSheet(title, bodyHtml, okLabel, onOk, danger) {
    openSheet('<h3>' + title + '</h3><p>' + bodyHtml + '</p><div class="sheet-actions">' +
      '<button type="button" class="btn ' + (danger ? 'danger' : 'primary') + '" data-s="ok">' + okLabel + '</button>' +
      '<button type="button" class="btn ghost" data-s="cancel">Cancelar</button></div>',
      { ok: function () { closeSheet(); onOk(); } });
  }

  function doseSheet(doseId, preset) {
    var d = doseId ? state.doses.find(function (x) { return x.id === doseId; }) : null;
    if (doseId && !d) return;
    preset = preset || {};
    var medId = d ? d.medId : (preset.medId || (activeMeds()[0] || {}).id);
    if (!medId) { toast('Primero añade un medicamento en Ajustes'); return; }
    var t = d ? d.t : (preset.t || Date.now());
    var pain = d ? d.pain : null;
    var opts = state.meds.filter(function (m) { return !m.archived || m.id === medId; }).map(function (m) {
      return '<option value="' + m.id + '"' + (m.id === medId ? ' selected' : '') + '>' + esc(m.name) + '</option>';
    }).join('');
    var scale = '';
    for (var i = 1; i <= 10; i++) scale += '<button type="button" data-pain="' + i + '" aria-pressed="' + (pain === i) + '">' + i + '</button>';

    openSheet(
      '<h3>' + (d ? 'Editar toma' : 'Registrar toma') + '</h3>' +
      '<label><span class="lbl">Medicamento</span><select name="med">' + opts + '</select></label>' +
      '<label><span class="lbl">Fecha y hora</span><input type="datetime-local" name="t" value="' + toLocalInput(t) + '" max="' + toLocalInput(Date.now()) + '"></label>' +
      '<fieldset><legend>Intensidad del dolor <span class="muted">(opcional)</span></legend><div class="scale">' + scale + '</div>' +
      '<div class="scale-labels"><span>leve</span><span>insoportable</span></div></fieldset>' +
      '<label><span class="lbl">Nota <span class="muted">(opcional)</span></span><input type="text" name="note" maxlength="140" value="' + esc(d ? d.note : '') + '" placeholder="Ej.: con aura, hizo efecto a la hora"></label>' +
      '<p class="err" hidden></p>' +
      '<div class="sheet-actions"><button type="button" class="btn primary" data-s="save">Guardar</button>' +
      '<button type="button" class="btn ghost" data-s="cancel">Cancelar</button></div>' +
      (d ? '<button type="button" class="btn link" data-s="delete">Eliminar esta toma</button>' : ''),
      {
        save: function () {
          var root = sheet.querySelector('.sheet');
          var tv = new Date(root.querySelector('[name=t]').value).getTime();
          var err = root.querySelector('.err');
          if (isNaN(tv)) { err.textContent = 'Indica la fecha y la hora.'; err.hidden = false; return; }
          if (tv > Date.now() + 60000) { err.textContent = 'La hora no puede ser futura.'; err.hidden = false; return; }
          var sel = root.querySelector('[data-pain][aria-pressed="true"]');
          var p = sel ? +sel.dataset.pain : null;
          var note = root.querySelector('[name=note]').value.trim();
          var mid = root.querySelector('[name=med]').value;
          closeSheet();
          if (d) { putDose(Object.assign({}, d, { medId: mid, t: tv, pain: p, note: note })); render(); toast('Toma actualizada'); }
          else addDose(mid, tv, p, note);
        },
        delete: function () {
          confirmSheet('¿Eliminar esta toma?', esc(med(d.medId) ? med(d.medId).name : '') + ' · ' + relDay(d.t, Date.now()) + ' a las ' + fmtTime(d.t),
            'Eliminar', function () { removeDose(d.id); toast('Toma eliminada'); }, true);
        }
      },
      function (root) {
        root.querySelector('.scale').addEventListener('click', function (e) {
          var b = e.target.closest('[data-pain]'); if (!b) return;
          var was = b.getAttribute('aria-pressed') === 'true';
          root.querySelectorAll('[data-pain]').forEach(function (x) { x.setAttribute('aria-pressed', 'false'); });
          b.setAttribute('aria-pressed', String(!was));
        });
      });
  }

  function medSheet(medId) {
    var m = medId ? med(medId) : null;
    var used = state.meds.map(function (x) { return x.color; });
    var color = m ? m.color : (COLORS.find(function (c) { return used.indexOf(c) === -1; }) || COLORS[0]);
    var lim = m ? m.limit : null;
    var hasDoses = m && state.doses.some(function (d) { return d.medId === m.id; });
    var sw = COLORS.map(function (c) {
      return '<label style="--c:' + c + '"><input type="radio" name="color" value="' + c + '"' + (c === color ? ' checked' : '') +
             ' aria-label="Color ' + c + '"><span></span></label>';
    }).join('');

    openSheet(
      '<h3>' + (m ? 'Editar medicamento' : 'Nuevo medicamento') + '</h3>' +
      '<label><span class="lbl">Nombre</span><input type="text" name="name" maxlength="40" value="' + esc(m ? m.name : '') + '" placeholder="Ej.: Rizatriptán 10 mg"></label>' +
      '<fieldset><legend>Color</legend><div class="swatches">' + sw + '</div></fieldset>' +
      '<label class="check"><input type="checkbox" name="hasLimit"' + (m ? (lim ? ' checked' : '') : '') + '> Tiene un límite al mes</label>' +
      '<div class="limit-fields"' + ((m ? lim : false) ? '' : ' hidden') + '>' +
        '<label><span class="lbl">Máximo</span><input type="number" name="count" min="1" max="99" inputmode="numeric" value="' + (lim ? lim.count : 10) + '"></label>' +
        '<label><span class="lbl">Qué se cuenta</span><select name="unit">' +
          '<option value="tomas"' + (!lim || lim.unit === 'tomas' ? ' selected' : '') + '>Cada toma (cada pastilla cuenta)</option>' +
          '<option value="dias"' + (lim && lim.unit === 'dias' ? ' selected' : '') + '>Días con toma (varias el mismo día = 1)</option></select></label>' +
        '<label><span class="lbl">Periodo</span><select name="window">' +
          '<option value="movil"' + (!lim || lim.window === 'movil' ? ' selected' : '') + '>Últimos 30 días (móvil)</option>' +
          '<option value="natural"' + (lim && lim.window === 'natural' ? ' selected' : '') + '>Mes natural (se reinicia el día 1)</option></select></label>' +
      '</div>' +
      '<div class="grid2">' +
        '<label><span class="lbl">Máx. tomas en 24 h <span class="muted">(opcional)</span></span><input type="number" name="max24" min="1" max="20" inputmode="numeric" value="' + (m && m.maxPer24h ? m.maxPer24h : '') + '"></label>' +
        '<label><span class="lbl">Horas entre tomas <span class="muted">(opcional)</span></span><input type="number" name="minH" min="0.5" max="72" step="0.5" inputmode="decimal" value="' + (m && m.minHours ? m.minHours : '') + '"></label>' +
      '</div>' +
      '<label class="check"><input type="checkbox" name="triptan"' + (m ? (R.isTriptan(m) ? ' checked' : '') : '') + '> Es un triptán (marca la T en el calendario)</label>' +
      '<p class="hint">Pon los límites que le haya indicado su médico o el prospecto. La app solo lleva la cuenta.</p>' +
      '<p class="err" hidden></p>' +
      '<div class="sheet-actions"><button type="button" class="btn primary" data-s="save">Guardar</button>' +
      '<button type="button" class="btn ghost" data-s="cancel">Cancelar</button></div>' +
      (m ? '<button type="button" class="btn link" data-s="remove">' + (hasDoses ? 'Archivar (se conserva el historial)' : 'Eliminar medicamento') + '</button>' : ''),
      {
        save: function () {
          var root = sheet.querySelector('.sheet');
          var err = root.querySelector('.err');
          var name = root.querySelector('[name=name]').value.trim();
          if (!name) { err.textContent = 'Pon un nombre.'; err.hidden = false; return; }
          var hasLimit = root.querySelector('[name=hasLimit]').checked;
          var count = parseInt(root.querySelector('[name=count]').value, 10);
          if (hasLimit && !(count >= 1)) { err.textContent = 'El máximo debe ser 1 o más.'; err.hidden = false; return; }
          var max24 = parseInt(root.querySelector('[name=max24]').value, 10);
          var minH = parseFloat(String(root.querySelector('[name=minH]').value).replace(',', '.'));
          var data = {
            name: name,
            color: (root.querySelector('[name=color]:checked') || {}).value || color,
            limit: hasLimit ? { count: count, unit: root.querySelector('[name=unit]').value, window: root.querySelector('[name=window]').value } : null,
            maxPer24h: max24 > 0 ? max24 : null,
            minHours: minH > 0 ? minH : null,
            triptan: root.querySelector('[name=triptan]').checked
          };
          var maxOrder = state.meds.reduce(function (a, x) { return Math.max(a, x.order || 0); }, -1);
          putMed(m ? Object.assign({}, m, data) : Object.assign({ id: uid(), archived: false, order: maxOrder + 1 }, data));
          closeSheet(); render(); toast('Medicamento guardado');
        },
        remove: function () {
          if (hasDoses) {
            confirmSheet('¿Archivar ' + esc(m.name) + '?', 'Dejará de aparecer en Hoy, pero sus tomas seguirán en el historial. Puedes recuperarlo desde Ajustes.',
              'Archivar', function () { putMed(Object.assign({}, m, { archived: true })); render(); });
          } else {
            confirmSheet('¿Eliminar ' + esc(m.name) + '?', 'No tiene tomas registradas.', 'Eliminar', function () {
              delMed(m.id); render();
            }, true);
          }
        }
      },
      function (root) {
        var cb = root.querySelector('[name=hasLimit]');
        cb.addEventListener('change', function () { root.querySelector('.limit-fields').hidden = !cb.checked; });
        // Si el nombre parece un triptán, marcar la T automáticamente (salvo que se haya tocado la casilla)
        var tp = root.querySelector('[name=triptan]'), touched = !!m;
        tp.addEventListener('change', function () { touched = true; });
        root.querySelector('[name=name]').addEventListener('input', function (e) {
          if (!touched) tp.checked = R.isTriptan({ name: e.target.value });
        });
        if (!m) root.querySelector('[name=name]').focus();
      });
  }

  /* ---------- HISTORIAL ---------- */
  var FILTERS = [['med', 'Medicación'], ['todo', 'Todo'], ['dolor', 'Dolor'], ['vm', 'Vómitos/mareo']];
  var MONTHS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

  function renderHistorial() {
    var now = Date.now();
    var H = ui.hist;
    var f = H.mode === 'mes' ? H.fMes : H.fAnio;
    setHeader('Historial', H.mode === 'mes' ? 'Toca un día para ver o corregir lo apuntado' : 'Toca una casilla para ver ese día');
    var idx = R.indexDoses(state.doses), medsById = R.byId(state.meds);
    var h = '<div class="seg hist-mode">' +
      '<button data-act="h-mode" data-v="mes" aria-pressed="' + (H.mode === 'mes') + '">Mes</button>' +
      '<button data-act="h-mode" data-v="anio" aria-pressed="' + (H.mode === 'anio') + '">Año</button></div>' +
      '<div class="chips" role="group" aria-label="Qué mostrar">' + FILTERS.map(function (x) {
        return '<button class="chip" data-act="h-filter" data-v="' + x[0] + '" aria-pressed="' + (f === x[0]) + '">' + x[1] + '</button>';
      }).join('') + '</div>';
    var one = f === 'med' ? medFilter() : null;
    if (f === 'med') h += medChips(one);
    h += H.mode === 'mes' ? monthView(f, idx, medsById, now, one) : yearView(f, idx, medsById, now, one);
    if (periodOn()) h += periodCard(idx, now);
    if (impactOn()) h += midasCard(now);
    h += dayDetail(idx, now);
    view.innerHTML = h;
  }

  /* Filtro por un medicamento (dentro de «Medicación»): activos y archivados con tomas */
  function medChoices() {
    var used = {}; state.doses.forEach(function (d) { used[d.medId] = true; });
    return histMeds(used);
  }
  function medFilter() {
    return medChoices().filter(function (m) { return m.id === ui.hist.med; })[0] || null;
  }
  function medChips(one) {
    var list = medChoices();
    if (list.length < 2) return '';
    return '<div class="chips sub" role="group" aria-label="Medicamento">' +
      '<button class="chip" data-act="h-med" data-id="" aria-pressed="' + !one + '">Todos</button>' +
      list.map(function (m) {
        return '<button class="chip" data-act="h-med" data-id="' + esc(m.id) + '" aria-pressed="' + (one === m) + '" style="--c:' + esc(m.color) + '">' +
               '<i class="lg-dot"></i><span>' + esc(m.name) + '</span></button>';
      }).join('') + '</div>';
  }
  function dosesOf(c, one) { return one ? c.doses.filter(function (x) { return x.medId === one.id; }) : c.doses; }
  // Texto negro o blanco según lo claro que sea el color del medicamento
  function inkOn(hex) {
    var m = /^#([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return '#fff';
    var L = [0, 2, 4].map(function (i) { var v = parseInt(m[1].substr(i, 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * L[0] + 0.7152 * L[1] + 0.0722 * L[2] > 0.179 ? '#111' : '#fff';
  }
  function medFill(one) { return ' style="--c:' + esc(one.color) + ';--ci:' + inkOn(one.color) + '"'; }

  function dots(list) {
    return list.slice(0, 6).map(function (x) { var mm = med(x.medId); return '<i style="--c:' + esc(mm ? mm.color : '#888') + '"></i>'; }).join('');
  }
  function vmClass(c) { return c.vomit && c.dizzy ? 'pvm' : c.vomit ? 'pv' : c.dizzy ? 'pm' : ''; }
  function vmText(c) { return [c.vomit ? 'V' : '', c.dizzy ? 'M' : ''].filter(Boolean).join(' '); }

  function periodMarks(c, win) {
    if (!periodOn()) return '';
    return (c.period ? ' reg' : '') + (win[c.key] ? ' win' : '');
  }

  function monthView(f, idx, medsById, now, one) {
    var today = R.startOfDay(now);
    var win = periodOn() ? R.windowKeys(R.periodRuns(state.days)) : {};
    var m0 = ui.calMonth, d0 = new Date(m0);
    var y = d0.getFullYear(), mo = d0.getMonth();
    var nDays = new Date(y, mo + 1, 0).getDate();
    var offset = (d0.getDay() + 6) % 7;
    var isCurrent = m0 === R.startOfMonth(now);

    var h = '<div class="card"><div class="cal-head">' +
      '<button class="icon-btn" data-act="cal-prev" aria-label="Mes anterior">‹</button><b>' +
      cap(d0.toLocaleDateString('es-ES', { month: 'long', year: 'numeric' })) + '</b>' +
      '<button class="icon-btn" data-act="cal-next" aria-label="Mes siguiente"' + (isCurrent ? ' disabled' : '') + '>›</button></div>' +
      '<div class="cal">' + ['L', 'M', 'X', 'J', 'V', 'S', 'D'].map(function (w) { return '<span class="wd">' + w + '</span>'; }).join('');
    for (var i = 0; i < offset; i++) h += '<button class="empty" tabindex="-1" aria-hidden="true"></button>';
    for (var dd = 1; dd <= nDays; dd++) {
      var k = new Date(y, mo, dd).getTime();
      var c = R.dayCell(R.keyOf(y, mo, dd), state.days, idx, medsById);
      var cls = (k === today ? 'today ' : '') + (k === ui.selDay ? (f === 'med' && !one ? 'sel ' : 'selt ') : ''), inner = '', sty = '';
      var shown = dosesOf(c, one);
      if (one) { if (shown.length) { cls += 'medday'; sty = medFill(one); if (shown.length > 1) inner = '<span class="sym">×' + shown.length + '</span>'; } }
      else if (f === 'med') inner = '<span class="dots">' + dots(c.doses) + '</span>';
      else if (f === 'todo') { cls += 'tinted ' + painClass(c) + periodMarks(c, win); inner = '<span class="sym">' + esc(c.text) + '</span>'; }
      else if (f === 'dolor') { cls += 'tinted ' + (c.pain != null ? 'p' + c.pain : '') + periodMarks(c, win); }
      else { cls += 'tinted ' + vmClass(c); inner = '<span class="sym">' + vmText(c) + '</span>'; }
      h += '<button data-act="sel-day" data-day="' + k + '" class="' + cls + '"' + sty + (k > today ? ' disabled' : '') +
           ' aria-label="' + fmtDayLong(k) + (c.text && !one ? ', ' + c.text : '') + ', ' + plural(shown.length, 'toma', 'tomas') + (one ? ' de ' + esc(one.name) : '') + '">' +
           dd + inner + '</button>';
    }
    h += '</div>';

    var s = R.monthSummary(y, mo, state.days, idx, state.meds, now);
    var line;
    if (one) {
      var pm = s.perMed[one.id] || { doses: 0, days: 0 }, ov = R.medMonthValue(one, s);
      line = '<b>' + esc(one.name) + '</b>: <span class="' + (ov.over ? 'over' : '') + '">' + plural(pm.doses, 'toma', 'tomas') + ' en ' + plural(pm.days, 'día', 'días') + '</span>' +
             '<br>' + esc(limitText(one));
    } else if (f === 'med') {
      var monthDoses = 0; Object.keys(s.perMed).forEach(function (id) { monthDoses += s.perMed[id].doses; });
      line = plural(monthDoses, 'toma', 'tomas') + ' · ' + plural(s.medDays, 'día con medicación', 'días con medicación') + ' este mes';
      var ids = Object.keys(s.perMed);
      if (ids.length) line += '<br>' + sortMeds(ids.map(med).filter(Boolean)).map(function (mm) {
        var v = R.medMonthValue(mm, s);
        return esc(mm.name) + ': <span class="' + (v.over ? 'over' : '') + '">' + v.value + (v.limit ? '/' + v.limit : '') +
               (v.unit === 'dias' ? ' días' : '') + '</span>';
      }).join(' · ');
    } else if (f === 'vm') {
      line = 'Vómitos: ' + plural(s.vomit, 'día', 'días') + ' · Mareo: ' + plural(s.dizzy, 'día', 'días') + ' este mes';
    } else {
      line = plural(s.painDays, 'día con dolor', 'días con dolor') + ' (1: ' + s.leve + ' · X: ' + s.medio + ' · XX: ' + s.fuerte + ')' +
             ' · ' + plural(s.sinDolor, 'día sin dolor', 'días sin dolor') + (s.sinApuntar ? ' · ' + s.sinApuntar + ' sin apuntar' : '') +
             (periodOn() ? ' · Regla: ' + plural(s.period, 'día', 'días') : '');
    }
    h += '<p class="meta" style="margin-top:12px">' + line + '</p>' + legend(f, s.perMed, one) + '</div>';
    return h;
  }

  function legend(f, used, one) {
    if (one) return '<p class="legend"><span><i class="lg" style="background:' + esc(one.color) + '"></i>Día con toma</span><span>' +
      (ui.hist.mode === 'mes' ? '×2' : '2') + ' = dos tomas ese día</span></p>';
    if (f === 'med') {
      return '<p class="legend">' + histMeds(used).map(function (m) { return '<span><i class="lg-dot" style="--c:' + esc(m.color) + '"></i>' + esc(m.name) + '</span>'; }).join('') + '</p>';
    }
    if (f === 'vm') return '<p class="legend"><span><i class="lg pv"></i>V vómitos</span><span><i class="lg pm"></i>M mareo</span><span><i class="lg pvm"></i>Ambos</span></p>';
    return '<p class="legend"><span><i class="lg p0"></i>Sin dolor</span><span><i class="lg p1"></i>1 leve</span><span><i class="lg p2"></i>X medio</span><span><i class="lg p3"></i>XX fuerte</span>' +
           (f === 'todo' ? '<span>V vómitos · M mareo · T triptán' + (periodOn() ? ' · R regla' : '') + '</span>' : '') +
           (periodOn() ? '<span><i class="lg-reg"></i>Regla</span><span><i class="lg-win"></i>Ventana −2 a +3</span>' : '') + '</p>';
  }

  function yearView(f, idx, medsById, now, one) {
    var H = ui.hist, y = H.year, today = R.startOfDay(now), todayKey = R.dayKey(now);
    var win = periodOn() ? R.windowKeys(R.periodRuns(state.days)) : {};
    var wide = window.innerWidth >= 640;
    var cols = []; for (var m = 0; m < 12; m++) if (wide || (H.half === 0 ? m < 6 : m >= 6)) cols.push(m);
    var h = '<div class="card yr-card"><div class="cal-head">' +
      '<button class="icon-btn" data-act="yr-prev" aria-label="Año anterior">‹</button><b>' + y + '</b>' +
      '<button class="icon-btn" data-act="yr-next" aria-label="Año siguiente"' + (y >= new Date(now).getFullYear() ? ' disabled' : '') + '>›</button></div>';
    if (!wide) {
      h += '<div class="seg" style="margin-bottom:10px"><button data-act="yr-half" data-v="0" aria-pressed="' + (H.half === 0) + '">Ene – Jun</button>' +
           '<button data-act="yr-half" data-v="1" aria-pressed="' + (H.half === 1) + '">Jul – Dic</button></div>';
    }
    h += '<table class="yr"><thead><tr><th class="d"></th>' + cols.map(function (m) { return '<th>' + MONTHS[m] + '</th>'; }).join('') + '</tr></thead><tbody>';
    for (var d = 1; d <= 31; d++) {
      h += '<tr><td class="d">' + d + '</td>';
      cols.forEach(function (m) {
        if (d > new Date(y, m + 1, 0).getDate()) { h += '<td class="na"></td>'; return; }
        var key = R.keyOf(y, m, d), ms = R.keyToMs(key);
        if (key > todayKey) { h += '<td class="fut"></td>'; return; }
        var c = R.dayCell(key, state.days, idx, medsById), cls = '', inner = '', sty = '';
        if (one) { var n = dosesOf(c, one).length; if (n) { cls = 'medday'; sty = medFill(one); if (n > 1) inner = n; } }
        else if (f === 'med') inner = dots(c.doses).replace(/<i /g, '<i class="yd" ');
        else if (f === 'todo') { cls = painClass(c) + periodMarks(c, win); inner = esc(c.text); }
        else if (f === 'dolor') cls = (c.pain != null ? 'p' + c.pain : '') + periodMarks(c, win);
        else { cls = vmClass(c); inner = vmText(c); }
        if ((f === 'todo' || f === 'dolor') && periodOn() && c.period) inner += '<span class="rbar"></span>';
        h += '<td data-act="sel-day" data-day="' + ms + '" class="' + cls + (ms === ui.selDay ? ' sel' : '') + (ms === today ? ' today' : '') + '"' + sty + '>' + inner + '</td>';
      });
      h += '</tr>';
    }
    // Resumen al pie de cada mes
    var sums = {}, used = {};
    cols.forEach(function (m) { sums[m] = R.monthSummary(y, m, state.days, idx, state.meds, now); Object.assign(used, sums[m].perMed); });
    var rows;
    if (one) {
      var byDays = one.limit && one.limit.unit === 'dias';
      rows = [['Tomas', 'doses', !byDays], ['Días', 'days', byDays]].map(function (r) {
        return [r[0], function (s) {
          var v = R.medMonthValue(one, s), n = (s.perMed[one.id] || {})[r[1]] || 0;
          return { t: n + (r[2] && v.limit ? '/' + v.limit : ''), over: r[2] && v.over };
        }];
      });
    } else if (f === 'med') {
      rows = histMeds(used).map(function (mm) {
        return [mm.name.slice(0, 4), function (s) { var v = R.medMonthValue(mm, s); return { t: v.value + (v.limit ? '/' + v.limit : ''), over: v.over }; }];
      });
    } else if (f === 'vm') {
      rows = [['V', function (s) { return { t: s.vomit }; }], ['M', function (s) { return { t: s.dizzy }; }]];
    } else if (f === 'dolor') {
      rows = [['Dolor', function (s) { return { t: s.painDays }; }], ['X', function (s) { return { t: s.medio }; }], ['XX', function (s) { return { t: s.fuerte }; }]];
      if (periodOn()) rows.push(['Regla', function (s) { return { t: s.period }; }]);
    } else {
      rows = [['Dolor', function (s) { return { t: s.painDays }; }], ['XX', function (s) { return { t: s.fuerte }; }], ['T', function (s) { return { t: s.triptanDoses }; }]];
      if (periodOn()) rows.push(['Regla', function (s) { return { t: s.period }; }]);
    }
    rows.forEach(function (rw) {
      h += '<tr class="sum"><td class="d" title="' + esc(rw[0]) + '">' + esc(rw[0]) + '</td>';
      cols.forEach(function (m) {
        var s = sums[m];
        if (!s.elapsed) { h += '<td></td>'; return; }
        var v = rw[1](s); h += '<td class="' + (v.over ? 'over' : '') + '">' + v.t + '</td>';
      });
      h += '</tr>';
    });
    h += '</tbody></table>' + legend(f, used, one) + '</div>';
    return h;
  }

  function pct(n, d) { return d ? Math.round(100 * n / d) + '%' : '—'; }
  function periodCard(idx, now) {
    var from = new Date(now); from.setMonth(from.getMonth() - 5, 1);
    var a = R.periodAnalysis(state.days, idx, state.meds, R.dayKey(from.getTime()), R.dayKey(now), now);
    var h = '<div class="card"><b>Regla y dolor</b> <span class="meta">· últimos 6 meses</span>';
    if (!a.runs.length) {
      return h + '<p class="meta" style="margin-top:6px">Aún no hay reglas apuntadas. Toca <b>R Regla</b> en «Estado de hoy» cada día de regla; ' +
        'con al menos 3 ciclos se puede ver si el dolor aumenta alrededor de la regla.</p></div>';
    }
    h += '<div class="stats2"><div><span class="meta">Días con dolor X o XX<br>en la ventana −2 a +3</span><b>' + pct(a.inside.heavy, a.inside.days) + '</b>' +
         '<span class="meta">' + a.inside.heavy + ' de ' + a.inside.days + '</span></div>' +
         '<div><span class="meta">Días con dolor X o XX<br>en el resto del ciclo</span><b>' + pct(a.outside.heavy, a.outside.days) + '</b>' +
         '<span class="meta">' + a.outside.heavy + ' de ' + a.outside.days + '</span></div></div>' +
         '<p class="meta">' + plural(a.runs.length, 'regla registrada', 'reglas registradas') +
         (a.avgCycle ? ' · ciclo medio de ' + a.avgCycle + ' días' : '') +
         ' · ' + a.cyclesWithHeavy + ' de ' + a.runs.length + ' con dolor X o XX en la ventana' +
         (a.runs.length < 3 ? '. Se necesitan al menos 3 ciclos para valorarlo.' : '.') + '</p></div>';
    return h;
  }

  function fmtDateFull(ms) { return new Date(ms).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' }); }
  var GRADE_PILL = ['', 'ok', 'warn', 'warn', 'bad'];
  function midasCard(now) {
    var m = R.midasAuto(state.days, now);
    var forms = state.midas.slice().sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : (b.at || 0) - (a.at || 0); });
    var h = '<div class="card midas"><b>Impacto (MIDAS)</b> <span class="meta">· del ' + fmtDayShort(m.from) + ' al ' + fmtDayShort(m.to) + ' (90 días)</span>' +
      '<div class="midas-total"><b>' + m.total + '</b><span class="meta">' + (m.total === 1 ? 'punto' : 'puntos') + '</span>' +
      '<span class="pill ' + GRADE_PILL[m.grade.n] + '">' + m.grade.label + '</span></div><div class="midas-rows">';
    R.MIDAS_LABELS.forEach(function (l, i) { h += '<div><span>' + (i + 1) + '. ' + l + '</span><b>' + m.q[i] + '</b></div>'; });
    h += '</div><p class="meta">' + m.logged + ' de ' + m.span + ' días apuntados</p>';
    if (m.partial) h += '<p class="midas-warn">Cálculo parcial: la puntuación real puede ser mayor.</p>';
    h += '<div class="midas-manual"><b>Último cuestionario rellenado a mano</b>';
    if (forms.length) {
      var f = forms[0];
      h += '<p class="meta">' + fmtDateFull(R.keyToMs(f.date)) + ': <b>' + f.total + '</b> ' + (f.total === 1 ? 'punto' : 'puntos') + ' · ' + R.midasGrade(f.total).label +
           '<br>Respuestas 1 a 5: ' + f.a.join(' · ') + ' días</p>';
    } else h += '<p class="meta">Todavía no has rellenado ninguno. Es aparte del cálculo de arriba y no se mezcla con él.</p>';
    h += '</div><button class="btn soft block" data-act="midas-form">Rellenar cuestionario MIDAS</button>';
    if (forms.length) {
      h += '<details class="midas-list"><summary>Cuestionarios guardados (' + forms.length + ')</summary>';
      forms.forEach(function (x) {
        h += '<div class="item"><span class="txt"><b>' + fmtDateFull(R.keyToMs(x.date)) + '</b><span>' + x.total + ' ' + (x.total === 1 ? 'punto' : 'puntos') + ' · ' +
             R.midasGrade(x.total).label + ' · ' + x.a.join(' · ') + (x.by ? ' · ' + esc(x.by) : '') + '</span></span>' +
             '<button class="btn ghost small" data-act="midas-del" data-id="' + esc(x.id) + '">Borrar</button></div>';
      });
      h += '</details>';
    }
    return h + '<p class="hint" style="margin:12px 0 0">Orientativo. La valoración corresponde a tu neurólogo.</p></div>';
  }
  var MIDAS_QS = [
    '¿Cuántos días no pudiste ir a clase o al trabajo por el dolor de cabeza?',
    '¿En cuántos días más rendiste la mitad o menos en clase o en el trabajo? No cuentes los días de la pregunta 1.',
    '¿Cuántos días no pudiste hacer las tareas de casa por el dolor de cabeza?',
    '¿En cuántos días más rendiste la mitad o menos en las tareas de casa? No cuentes los días de la pregunta 3.',
    '¿Cuántos días te perdiste planes familiares, sociales o de ocio por el dolor de cabeza?'
  ];
  function midasSheet() {
    var h = '<h3>Cuestionario MIDAS</h3>' +
      '<p class="meta">Piensa en los <b>últimos 3 meses</b> (90 días) y escribe cuántos días fueron, de 0 a 90. ' +
      'Un día que cuentes en la pregunta 1 no lo repitas en la 2, ni uno de la 3 en la 4 (por eso 1 + 2 y 3 + 4 no pueden pasar de 90).</p>';
    MIDAS_QS.forEach(function (q, i) {
      h += '<label><span class="lbl">' + (i + 1) + '. ' + q + '</span><input type="number" name="q' + i + '" min="0" max="90" step="1" inputmode="numeric" placeholder="0"></label>';
    });
    h += '<p class="meta midas-live" aria-live="polite"></p><p class="err" hidden></p>' +
      '<div class="sheet-actions"><button type="button" class="btn primary" data-s="save">Guardar</button>' +
      '<button type="button" class="btn ghost" data-s="cancel">Cancelar</button></div>';
    var read = function (root) { return [0, 1, 2, 3, 4].map(function (i) { return root.querySelector('[name=q' + i + ']').value; }); };
    openSheet(h, {
      save: function () {
        var root = sheet.querySelector('.sheet'), err = root.querySelector('.err');
        var r = R.midasCheck(read(root));
        if (!r.ok) { err.textContent = r.error; err.hidden = false; root.querySelector('[name=q' + r.field + ']').focus(); return; }
        putMidas({ id: uid(), date: R.dayKey(Date.now()), a: r.a, total: r.total, grade: r.grade.n, by: who(), at: Date.now() });
        closeSheet(); render(); toast('Cuestionario guardado: ' + plural(r.total, 'punto', 'puntos') + ' · ' + r.grade.label);
      }
    }, function (root) {
      var live = root.querySelector('.midas-live'), err = root.querySelector('.err');
      root.addEventListener('input', function () {
        var r = R.midasCheck(read(root));
        live.textContent = r.ok ? 'Total: ' + plural(r.total, 'punto', 'puntos') + ' · ' + r.grade.label : '';
        err.hidden = true;
      });
    });
  }

  function dayDetail(idx, now) {
    var today = R.startOfDay(now);
    var key = R.dayKey(ui.selDay);
    var sel = idx[key] || [];
    var h = '<div class="section-title">' + cap(fmtDayLong(ui.selDay)) + '</div>';
    if (ui.selDay <= today) h += statusCard(now, ui.selDay, false);
    h += '<div class="card">';
    if (!sel.length) h += '<p class="meta" style="margin-bottom:12px">No hay tomas este día.</p>';
    sel.forEach(function (x) {
      var mm = med(x.medId);
      var extra = [];
      if (x.pain) extra.push('Dolor ' + x.pain + '/10');
      if (x.note) extra.push(esc(x.note));
      if (x.by) extra.push('apuntó ' + esc(x.by));
      h += '<button class="dose" data-act="edit-dose" data-id="' + x.id + '"><span class="time">' + fmtTime(x.t) + '</span>' +
           '<span class="dot" style="--c:' + esc(mm ? mm.color : '#888') + '"></span><span class="txt">' + esc(mm ? mm.name : 'Medicamento eliminado') +
           (extra.length ? '<span>' + extra.join(' · ') + '</span>' : '') + '</span><span class="chev">›</span></button>';
    });
    if (ui.selDay <= today) h += '<button class="btn soft block" style="margin-top:8px" data-act="add-on-day">Añadir toma en este día</button>';
    return h + '</div>';
  }

  /* ---------- AJUSTES ---------- */
  function renderAjustes() {
    setHeader('Ajustes', '');
    var h = '';
    h += familySection();

    h += '<div class="section-title">Informe para el neurólogo</div><div class="card stack">' +
      '<div class="item"><span class="txt"><b>' + (state.config.patientName ? esc(state.config.patientName) : 'Sin nombre') + '</b><span>Nombre que sale en el informe</span></span>' +
      '<button class="btn ghost small" data-act="patient">Cambiar</button></div>' +
      '<button class="btn primary block" data-act="pdf">Crear informe PDF</button>' +
      '<button class="btn ghost block" data-act="export-csv">Exportar tomas (CSV)</button></div>';

    h += '<div class="section-title">Registro</div><div class="card stack">' +
      '<div class="item"><span class="txt"><b>Registrar la regla</b><span>' +
      (periodOn() ? 'Activado: botón R en «Estado de hoy», marcas en el historial y página «Migraña y regla» en el informe.'
                  : 'Añade el botón R en «Estado de hoy» y relaciona la regla con el dolor en el historial y en el informe.') +
      '</span></span><button class="btn ' + (periodOn() ? 'ghost' : 'soft') + ' small" data-act="toggle-period">' + (periodOn() ? 'Desactivar' : 'Activar') + '</button></div>' +
      '<div class="item im-opt"><span class="txt"><b>Impacto diario (MIDAS)</b><span>' +
      (impactOn() ? 'Activado: «¿Te ha afectado hoy el dolor de cabeza?» en «Estado de hoy», tarjeta «Impacto (MIDAS)» en el historial y página en el informe.'
                  : 'Apunta si el dolor ha afectado a clase o trabajo, casa y ocio, y calcula la puntuación MIDAS de los últimos 90 días.') +
      '</span></span><button class="btn ' + (impactOn() ? 'ghost' : 'soft') + ' small" data-act="toggle-impact">' + (impactOn() ? 'Desactivar' : 'Activar') + '</button></div></div>';

    h += '<div class="section-title">Medicamentos</div><div class="card stack">';
    var act = activeMeds();
    if (!act.length) h += '<p class="meta">No hay medicamentos activos.</p>';
    act.forEach(function (m, i) {
      h += '<div class="item" style="--c:' + esc(m.color) + '">' +
           (act.length > 1 ? '<span class="ord"><button data-act="med-up" data-id="' + m.id + '" aria-label="Subir ' + esc(m.name) + '"' + (i === 0 ? ' disabled' : '') + '>↑</button>' +
             '<button data-act="med-down" data-id="' + m.id + '" aria-label="Bajar ' + esc(m.name) + '"' + (i === act.length - 1 ? ' disabled' : '') + '>↓</button></span>' : '') +
           '<span class="dot"></span><span class="txt"><b>' + esc(m.name) + (R.isTriptan(m) ? ' · T' : '') + '</b><span>' +
           esc(limitText(m)) + '</span></span><button class="btn ghost small" data-act="edit-med" data-id="' + m.id + '">Editar</button></div>';
    });
    if (act.length > 1) h += '<p class="meta">Con las flechas eliges el orden de las tarjetas en Hoy. Se comparte con la familia.</p>' +
      '<button class="btn ghost block" data-act="med-sort-use">Ordenar por uso (últimos 30 días)</button>';
    h += '<button class="btn soft block" data-act="add-med">+ Añadir medicamento</button></div>';

    var arch = state.meds.filter(function (m) { return m.archived; });
    if (arch.length) {
      h += '<div class="section-title">Archivados</div><div class="card stack">';
      arch.forEach(function (m) {
        h += '<div class="item" style="--c:' + esc(m.color) + '"><span class="dot"></span><span class="txt"><b>' + esc(m.name) + '</b></span>' +
             '<button class="btn ghost small" data-act="unarchive" data-id="' + m.id + '">Recuperar</button></div>';
      });
      h += '</div>';
    }

    var lb = state.settings.lastBackup;
    h += '<div class="section-title">Copia de seguridad</div><div class="card stack">' +
      '<p class="meta">' + (cloud.on ? 'Los datos están guardados en la cuenta de la familia. Una copia en archivo es opcional. '
        : 'Los datos se guardan solo en este móvil. Si se borran los datos del navegador o cambias de teléfono, se pierden. ') +
      'Última copia: <b>' + (lb ? fmtDayShort(lb) : 'nunca') + '</b>.</p>' +
      '<button class="btn soft block" data-act="export-json">Guardar copia de seguridad</button>' +
      '<button class="btn ghost block" data-act="import-json">' + (cloud.on ? 'Añadir datos desde una copia' : 'Restaurar una copia') + '</button></div>';

    h += '<div class="section-title">Apariencia</div><div class="card"><div class="seg">' +
      '<button data-act="theme" data-v="oscuro" aria-pressed="' + (state.settings.theme !== 'claro') + '">Oscuro</button>' +
      '<button data-act="theme" data-v="claro" aria-pressed="' + (state.settings.theme === 'claro') + '">Claro</button></div>' +
      '<p class="hint" style="margin:10px 0 0">El modo oscuro molesta menos a la vista durante una crisis.</p></div>';

    h += '<div class="section-title">Sobre la app</div><div class="card"><p class="meta">Esta app solo lleva la cuenta de lo que se registra. ' +
      'Los límites y la pauta los decide su médico. Versión ' + APP_VERSION + '.</p>' +
      '<p class="meta legal-links"><a href="privacidad.html" target="_blank" rel="noopener">Política de privacidad</a> · <a href="aviso-legal.html" target="_blank" rel="noopener">Aviso legal</a></p>' +
      '<button class="btn link" data-act="wipe">' + (cloud.user ? 'Salir y borrar los datos de este móvil' : 'Borrar todos los datos') + '</button></div>';
    view.innerHTML = h;
  }

  function patientSheet() {
    openSheet('<h3>Nombre para el informe</h3>' +
      '<label><span class="lbl">Nombre y apellidos</span><input type="text" name="pn" maxlength="60" value="' + esc(state.config.patientName) + '"></label>' +
      '<div class="sheet-actions"><button type="button" class="btn primary" data-s="save">Guardar</button>' +
      '<button type="button" class="btn ghost" data-s="cancel">Cancelar</button></div>',
      { save: function () { putConfig({ patientName: sheet.querySelector('[name=pn]').value.trim() }); closeSheet(); render(); } });
  }

  /* ---------- Exportar / importar ---------- */
  function deliverFile(name, mime, text) {
    var blob = new Blob([text], { type: mime });
    var fallback = function () {
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = name;
      document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
      return Promise.resolve(true);
    };
    try {
      var file = new File([blob], name, { type: mime });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        return navigator.share({ files: [file], title: name }).then(function () { return true; }, function (e) {
          return e && e.name === 'AbortError' ? false : fallback();
        });
      }
    } catch (e) {}
    return fallback();
  }
  function stamp() { var d = new Date(), p = R.pad; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); }

  function exportJson() {
    var data = { meds: state.meds, doses: state.doses, days: state.days, config: state.config, midas: state.midas, settings: { theme: state.settings.theme },
                 exportedAt: new Date().toISOString(), app: 'registro-migrana', appVersion: APP_VERSION };
    deliverFile('registro-migrana-' + stamp() + '.json', 'application/json', JSON.stringify(data, null, 1)).then(function (ok) {
      if (ok) { state.settings.lastBackup = Date.now(); save(); render(); toast('Copia guardada'); }
    });
  }
  function exportCsv() {
    var q = function (s) { s = String(s == null ? '' : s); return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    var rows = [['Fecha', 'Hora', 'Medicamento', 'Dolor (1-10)', 'Nota']];
    state.doses.slice().sort(function (a, b) { return a.t - b.t; }).forEach(function (d) {
      var m = med(d.medId);
      rows.push([new Date(d.t).toLocaleDateString('es-ES'), fmtTime(d.t), m ? m.name : '', d.pain || '', d.note || '']);
    });
    var csv = '﻿' + rows.map(function (r) { return r.map(q).join(';'); }).join('\r\n');
    deliverFile('tomas-migrana-' + stamp() + '.csv', 'text/csv', csv);
  }
  var importInput = document.getElementById('importFile');
  importInput.addEventListener('change', function () {
    var f = importInput.files[0]; importInput.value = '';
    if (!f) return;
    f.text().then(function (txt) {
      var s; try { s = JSON.parse(txt); } catch (e) { s = null; }
      if (!isValidState(s)) { toast('Ese archivo no es una copia válida'); return; }
      if (cloud.on && cloud.fam) {
        confirmSheet('¿Añadir los datos de la copia?', 'Se añadirán ' + plural(s.doses.length, 'toma', 'tomas') + ' y ' +
          plural(Object.keys(s.days || {}).length, 'día apuntado', 'días apuntados') +
          (Array.isArray(s.midas) && s.midas.length ? ' y ' + plural(s.midas.length, 'cuestionario MIDAS', 'cuestionarios MIDAS') : '') + ' al registro de la familia. Lo que ya está no se borra.', 'Añadir', function () {
            window.RegSync.uploadAll(cloud.fam.id, { meds: s.meds, doses: s.doses, days: s.days || {}, midas: Array.isArray(s.midas) ? s.midas : [] })
              .then(function () { toast('Datos añadidos'); }, syncError);
          });
        return;
      }
      confirmSheet('¿Restaurar la copia?', 'Se sustituirán los datos actuales (' + plural(state.doses.length, 'toma', 'tomas') +
        ') por los de la copia (' + plural(s.doses.length, 'toma', 'tomas') + ').', 'Restaurar', function () {
          var keep = state.settings;
          state = normalize({ meds: s.meds, doses: s.doses, days: s.days, config: s.config, midas: s.midas, settings: Object.assign({}, keep, { theme: (s.settings || {}).theme || keep.theme }) });
          save(); applyTheme(); render(); toast('Copia restaurada');
        });
    });
  });

  /* ---------- Tema ---------- */
  function applyTheme() {
    var t = state.settings.theme === 'claro' ? 'claro' : 'oscuro';
    document.documentElement.dataset.theme = t;
    document.querySelector('meta[name=theme-color]').setAttribute('content', t === 'claro' ? '#f3f0eb' : '#0f1418');
  }

  /* ---------- Aviso ---------- */
  var toastTimer;
  function toast(msg, actions) {
    var el = document.getElementById('toast');
    actions = actions || [];
    el.innerHTML = '<span>' + esc(msg) + '</span>' + actions.map(function (a, i) { return '<button data-i="' + i + '">' + esc(a.label) + '</button>'; }).join('');
    el.onclick = function (e) {
      var b = e.target.closest('button'); if (!b) return;
      el.classList.remove('show'); actions[+b.dataset.i].fn();
    };
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, actions.length ? 7000 : 3000);
  }

  /* ---------- Eventos ---------- */
  document.querySelector('.tabs').addEventListener('click', function (e) {
    var b = e.target.closest('[data-tab]'); if (!b) return;
    ui.tab = b.dataset.tab;
    if (ui.tab === 'historial') { ui.calMonth = R.startOfMonth(Date.now()); ui.selDay = R.startOfDay(Date.now()); }
    render(); window.scrollTo(0, 0);
  });

  view.addEventListener('click', function (e) {
    var b = e.target.closest('[data-act]'); if (!b) return;
    var id = b.dataset.id;
    switch (b.dataset.act) {
      case 'take': quickTake(id); break;
      case 'take-other': doseSheet(null, { medId: id }); break;
      case 'add-med': medSheet(null); break;
      case 'edit-med': medSheet(id); break;
      case 'med-up': case 'med-down': {
        var list = activeMeds(), i = list.findIndex(function (x) { return x.id === id; }), j = i + (b.dataset.act === 'med-up' ? -1 : 1);
        if (i < 0 || j < 0 || j >= list.length) break;
        var tmp = list[i]; list[i] = list[j]; list[j] = tmp;
        applyOrder(list); render(); break;
      }
      case 'med-sort-use': {
        var now2 = Date.now(), uses = {};
        state.doses.forEach(function (d) { if (now2 - d.t <= 30 * R.DAY && d.t <= now2) uses[d.medId] = (uses[d.medId] || 0) + 1; });
        var cur = activeMeds();
        var sorted = cur.slice().sort(function (x, y) { return (uses[y.id] || 0) - (uses[x.id] || 0) || cur.indexOf(x) - cur.indexOf(y); });
        applyOrder(sorted); render();
        toast('Ordenados por número de tomas en los últimos 30 días');
        break;
      }
      case 'unarchive': putMed(Object.assign({}, med(id), { archived: false })); render(); break;
      case 'edit-dose': doseSheet(id); break;
      case 'sel-day': ui.selDay = +b.dataset.day; ui.calMonth = R.startOfMonth(ui.selDay); render(); break;
      case 'h-mode':
        // Si se está viendo un medicamento concreto, se mantiene al cambiar entre Mes y Año
        if ((ui.hist.mode === 'mes' ? ui.hist.fMes : ui.hist.fAnio) === 'med' && medFilter()) ui.hist.fMes = ui.hist.fAnio = 'med';
        ui.hist.mode = b.dataset.v; if (b.dataset.v === 'anio') ui.hist.year = new Date(ui.selDay).getFullYear(); render(); break;
      case 'h-med': ui.hist.med = id || null; render(); break;
      case 'h-filter': if (ui.hist.mode === 'mes') ui.hist.fMes = b.dataset.v; else ui.hist.fAnio = b.dataset.v; render(); break;
      case 'yr-prev': ui.hist.year--; render(); break;
      case 'yr-next': ui.hist.year++; render(); break;
      case 'yr-half': ui.hist.half = +b.dataset.v; render(); break;
      case 'st-prev': ui.statusDay = R.addDays(ui.statusDay, -1); render(); break;
      case 'st-next': ui.statusDay = Math.min(R.addDays(ui.statusDay, 1), R.startOfDay(Date.now())); render(); break;
      case 'st-pain': {
        var cur = (state.days[b.dataset.day] || {}).pain;
        var v = +b.dataset.v;
        putDay(b.dataset.day, { pain: cur === v ? null : v }); render(); break;
      }
      case 'st-vomit': putDay(b.dataset.day, { vomit: !(state.days[b.dataset.day] || {}).vomit }); render(); break;
      case 'st-dizzy': putDay(b.dataset.day, { dizzy: !(state.days[b.dataset.day] || {}).dizzy }); render(); break;
      case 'st-period': putDay(b.dataset.day, { period: !(state.days[b.dataset.day] || {}).period }); render(); break;
      case 'toggle-period':
        if (periodOn()) {
          confirmSheet('¿Desactivar el registro de la regla?', 'Se ocultará el botón R y las marcas. Lo ya apuntado no se borra y vuelve a verse si lo activas de nuevo.',
            'Desactivar', function () { putConfig({ trackPeriod: false }); render(); });
        } else {
          confirmSheet('¿Activar el registro de la regla?', 'Los días de regla son datos de salud' + (cloud.on ? ' y los verán todos los miembros de la familia' : '') +
            '. Actívalo solo si la persona cuyo registro lleváis está de acuerdo. Sirve para ver si el dolor aumenta en los días de alrededor de la regla ' +
            '(ventana de −2 a +3 días), algo que el neurólogo valora con al menos 3 ciclos registrados.',
            'Activar', function () { putConfig({ trackPeriod: true }); render(); toast('Registro de la regla activado'); });
        }
        break;
      case 'st-note': noteSheet(b.dataset.day); break;
      case 'im': {
        var imKey = b.dataset.day;
        putDay(imKey, R.impactToggle(state.days[imKey], b.dataset.w, b.dataset.v)); render(); break;
      }
      case 'toggle-impact':
        if (impactOn()) {
          confirmSheet('¿Desactivar el impacto diario (MIDAS)?', 'Se ocultarán los botones, la tarjeta del historial y la página del informe. Lo ya apuntado no se borra y vuelve a verse si lo activas de nuevo.',
            'Desactivar', function () { putConfig({ trackImpact: false }); render(); });
        } else {
          confirmSheet('¿Activar el impacto diario (MIDAS)?', 'Apuntar cómo afecta el dolor de cabeza a los estudios, el trabajo, la casa y el ocio es guardar datos de salud' + (cloud.on ? ', que verán todos los miembros de la familia' : '') +
            '. Actívalo solo si la persona cuyo registro lleváis está de acuerdo. Con lo que se apunte cada día, la app calcula de forma orientativa la puntuación MIDAS de los últimos 90 días; la valoración corresponde al neurólogo.',
            'Activar', function () { putConfig({ trackImpact: true }); render(); toast('Impacto diario activado'); });
        }
        break;
      case 'midas-form': midasSheet(); break;
      case 'midas-del': {
        var mf = state.midas.find(function (x) { return x.id === id; }); if (!mf) break;
        confirmSheet('¿Borrar este cuestionario?', 'Cuestionario del ' + fmtDay(R.keyToMs(mf.date)) + ' (' + plural(mf.total, 'punto', 'puntos') + '). No se puede deshacer.',
          'Borrar', function () { delMidas(id); render(); toast('Cuestionario borrado'); }, true);
        break;
      }
      case 'login': loginSheet(); break;
      case 'fam-start': case 'fam-cancel-req': case 'fam-approve': case 'fam-reject': case 'fam-admin': case 'fam-remove':
      case 'fam-code-share': case 'fam-code-change': case 'fam-leave': case 'fam-delete': case 'account-delete':
        famCommand(b.dataset.act, b); break;
      case 'logout': confirmSheet('¿Cerrar sesión?', 'Este móvil dejará de sincronizar hasta que vuelvas a entrar. Lo apuntado sigue guardado en la familia.', 'Cerrar sesión', function () {
          S().signOut(); resetCloudState(); render(); }); break;
      case 'set-name': nameSheet(); break;
      case 'patient': patientSheet(); break;
      case 'pdf': pdfSheet(); break;
      case 'add-on-day': {
        var now = new Date(), d = new Date(ui.selDay);
        d.setHours(now.getHours(), now.getMinutes(), 0, 0);
        doseSheet(null, { t: Math.min(d.getTime(), Date.now()) });
        break;
      }
      case 'cal-prev': { var p = new Date(ui.calMonth); ui.calMonth = new Date(p.getFullYear(), p.getMonth() - 1, 1).getTime(); render(); break; }
      case 'cal-next': { var n = new Date(ui.calMonth); ui.calMonth = new Date(n.getFullYear(), n.getMonth() + 1, 1).getTime(); render(); break; }
      case 'export-json': exportJson(); break;
      case 'export-csv': exportCsv(); break;
      case 'import-json': importInput.click(); break;
      case 'theme': state.settings.theme = b.dataset.v; save(); applyTheme(); render(); break;
      case 'wipe':
        if (cloud.user) {
          confirmSheet('¿Salir y borrar este móvil?', 'Se cerrará la sesión y se borrará la copia guardada en este móvil. Los datos de la familia no se tocan.', 'Salir y borrar', function () {
            S().signOut(); resetCloudState(); localStorage.removeItem(CLOUD_KEY);
            state = normalize(seed()); save(); applyTheme(); render(); toast('Datos de este móvil borrados');
          }, true);
          break;
        }
        confirmSheet('¿Borrar todos los datos?', 'Se eliminarán todos los medicamentos, tomas y días apuntados de este móvil. No se puede deshacer. ' +
          'Si quieres conservarlos, guarda antes una copia.', 'Borrar todo', function () {
            state = normalize(seed()); save(); applyTheme(); render(); toast('Datos borrados');
          }, true);
        break;
    }
  });

  /* ---------- Familia (Firebase) ---------- */
  var CLOUD_KEY = 'regmed.cloudKey';          // «uid:familia» ya sincronizada en este móvil
  var CONSENT_VERSION = '2026-12';
  var CANONICAL = 'https://registro-migrana.firebaseapp.com/';
  var renderTimer = null;
  function scheduleRender() { clearTimeout(renderTimer); renderTimer = setTimeout(render, 60); }
  function S() { return window.RegSync; }
  function isAdmin() { return !!(cloud.fam && cloud.user && (cloud.fam.admins || []).indexOf(cloud.user.uid) !== -1); }
  function myProfile() { return { nombre: who() || '', email: (cloud.user && cloud.user.email) || '' }; }
  function resetCloudState() { cloud.on = false; cloud.fam = null; cloud.pending = null; cloud.requests = []; }

  function initCloud() {
    var api = S();
    if (!api || !api.enabled || cloud.available) return;
    cloud.available = true;
    api.onEvent = function (kind, data) {
      if (kind === 'auth') onAuth(data);
      else if (kind === 'auth-error') { var m = authMessage(data); if (m) toast(m); }
      else if (kind === 'familia') onFamilyDoc(data);
      else if (kind === 'familia-error') lostFamily(true);
      else if (kind === 'solicitudes') { cloud.requests = data.filter(function (r) { return r.estado === 'pendiente'; }); scheduleRender(); }
      else if (kind === 'error') { if (!(data && data.code === 'permission-denied' && cloud.on)) syncError(data); }
      else applyRemote(kind, data);
    };
    api.ready();
    render();
  }
  window.addEventListener('regsync-ready', initCloud);

  function onAuth(user) {
    cloud.user = user;
    resetCloudState();
    cloud.profile = null;
    if (!user) { render(); return; }
    S().getUser().then(function (u) {
      cloud.profile = u || {};
      if (u && u.familia) {
        return S().getFamily(u.familia).catch(function () { return null; }).then(function (f) {
          if (f) return enterFamily(f);
          return S().setUser({ familia: null }).then(function () { render(); familyStartSheet(); });
        });
      }
      if (u && u.pendiente) { watchPending(u.pendiente); render(); return null; }
      render();
      familyStartSheet();
      return null;
    }).catch(function (e) { syncError(e); render(); });
  }

  function enterFamily(f) {
    cloud.fam = f; cloud.pending = null;
    var key = cloud.user.uid + ':' + f.id;
    var first = localStorage.getItem(CLOUD_KEY) !== key;
    return (first ? firstSync(f.id) : Promise.resolve()).then(function () {
      localStorage.setItem(CLOUD_KEY, key);
      state.settings.familia = f.id; save();
      cloud.on = true;
      S().listen(f.id);
      render();
    }, function (e) { syncError(e); render(); });
  }

  function onFamilyDoc(f) {
    if (!cloud.on) return;
    if (!f || (f.miembros || []).indexOf(cloud.user.uid) === -1) { lostFamily(true); return; }
    cloud.fam = f; scheduleRender();
  }

  /** Ya no se pertenece a la familia (expulsión, familia borrada o salida): se vacía este móvil. */
  function lostFamily(notify) {
    if (!cloud.fam) return;
    var name = cloud.fam.nombre;
    S().stop();
    S().setUser({ familia: null }).catch(function () {});
    resetCloudState();
    localStorage.removeItem(CLOUD_KEY);
    var keep = state.settings;
    state = normalize(seed());
    state.settings = Object.assign({}, keep, { familia: null });
    save(); render();
    if (notify) toast('Ya no formas parte de «' + name + '»');
  }

  function normName(n) { return (n || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim(); }

  /** Primera vez que este móvil entra en una familia: subir o unir lo que tenga apuntado. */
  function firstSync(fid) {
    var api = S();
    var localIsOtherFamily = state.settings.familia && state.settings.familia !== fid;
    return api.fetchAll(fid).then(function (remote) {
      if (localIsOtherFamily) return null;                 // lo de este móvil es de otra familia: no se mezcla
      var nDays = Object.keys(state.days).length;
      if (!remote.meds.length && !remote.doses.length) {
        // Familia nueva: se estrena con todo lo que hay en este móvil
        return api.uploadAll(fid, { meds: state.meds, doses: state.doses, days: state.days, config: state.config, midas: state.midas });
      }
      if (!state.doses.length && !nDays && !state.midas.length) return null;
      return askSheet('¿Añadir lo apuntado en este móvil?',
        'Este móvil tiene ' + plural(state.doses.length, 'toma', 'tomas') + ' y ' + plural(nDays, 'día apuntado', 'días apuntados') +
        '. ¿Los añadimos al registro de la familia? Si ya estaban apuntados en otro móvil, saldrían repetidos.',
        'Añadir', 'No, usar solo los de la familia').then(function (ok) {
          return ok ? api.uploadAll(fid, mergeInto(remote, state)) : null;
        });
    });
  }
  function mergeInto(remote, local) {
    var byName = {}, maxOrder = -1;
    remote.meds.forEach(function (m) { byName[normName(m.name)] = m.id; maxOrder = Math.max(maxOrder, m.order || 0); });
    var remoteDoseIds = {}; remote.doses.forEach(function (d) { remoteDoseIds[d.id] = true; });
    var map = {}, meds = [];
    local.meds.forEach(function (m) {
      var rid = byName[normName(m.name)];
      if (rid) map[m.id] = rid;
      else if (local.doses.some(function (d) { return d.medId === m.id; })) {
        map[m.id] = m.id; meds.push(Object.assign({}, m, { order: ++maxOrder }));
      }
    });
    var doses = local.doses.filter(function (d) { return !remoteDoseIds[d.id] && map[d.medId]; })
      .map(function (d) { return Object.assign({}, d, { medId: map[d.medId] }); });
    var remoteDays = {}; remote.days.forEach(function (d) { remoteDays[d.date || d.id] = d; });
    var days = {};
    Object.keys(local.days).forEach(function (k) {
      var r = remoteDays[k], l = local.days[k];
      if (!r || (l.at || 0) > (r.at || 0)) days[k] = l;
    });
    var config = remote.config && remote.config.patientName ? null : local.config;
    var remoteMidas = {}; (remote.midas || []).forEach(function (f) { remoteMidas[f.id] = true; });
    var midas = local.midas.filter(function (f) { return !remoteMidas[f.id]; });
    return { meds: meds, doses: doses, days: days, config: config, midas: midas };
  }

  function applyRemote(kind, data) {
    if (!cloud.on) return;
    if (kind === 'meds') state.meds = data;
    else if (kind === 'doses') state.doses = data;
    else if (kind === 'days') { var o = {}; data.forEach(function (d) { o[d.date || d.id] = d; }); state.days = o; }
    else if (kind === 'config') state.config = Object.assign({ patientName: '' }, data);
    else if (kind === 'midas') state.midas = data.filter(function (f) { return f && Array.isArray(f.a) && f.date; });
    save(); scheduleRender();
  }

  /* Crear familia o pedir entrar (con consentimiento explícito la primera vez) */
  function familyStartSheet() {
    if (!cloud.user || cloud.fam || cloud.pending) return;
    var needConsent = !(cloud.profile && cloud.profile.consentimiento && cloud.profile.consentimiento.version === CONSENT_VERSION);
    openSheet('<h3>Compartir con tu familia</h3>' +
      '<p class="meta">Crea una familia nueva o pide entrar en la de otra persona con su código.</p>' +
      '<label><span class="lbl">Tu nombre (lo verán los demás)</span><input type="text" name="nm" maxlength="30" value="' + esc(who() || '') + '" placeholder="Ej.: Mamá"></label>' +
      (needConsent ? '<div class="consent"><p class="meta">Lo que apuntéis (medicación, dolor, vómitos, mareo, regla, impacto en estudios, trabajo y ocio, y notas) son <b>datos de salud</b>. ' +
        'Se guardan en servidores de Google en la Unión Europea y solo los ven los miembros aprobados de tu familia. ' +
        '<a href="privacidad.html" target="_blank" rel="noopener">Política de privacidad</a> · <a href="aviso-legal.html" target="_blank" rel="noopener">Aviso legal</a></p>' +
        '<label class="check"><input type="checkbox" name="ok"> He leído la política de privacidad y doy mi consentimiento explícito para que se traten estos datos de salud (míos o de la persona a mi cargo) para compartir el registro con mi familia.</label></div>' : '') +
      '<div class="fam-box"><b>Crear una familia nueva</b>' +
      '<label><span class="lbl">Nombre de la familia</span><input type="text" name="fn" maxlength="40" placeholder="Ej.: Familia Pérez"></label>' +
      '<button type="button" class="btn primary block" data-s="create">Crear familia</button></div>' +
      '<div class="fam-box"><b>Unirme a una familia</b>' +
      '<label><span class="lbl">Código que te ha dado el administrador</span><input type="text" name="code" maxlength="8" autocapitalize="characters" autocomplete="off" placeholder="Ej.: K7M2QX"></label>' +
      '<button type="button" class="btn soft block" data-s="join">Pedir entrar</button></div>' +
      '<p class="err" hidden></p>' +
      '<div class="sheet-actions"><button type="button" class="btn ghost" data-s="cancel">Ahora no</button></div>',
      {
        create: function (b) { famAction(b, 'create'); },
        join: function (b) { famAction(b, 'join'); }
      });
  }
  function famAction(b, what) {
    var root = sheet.querySelector('.sheet'), err = root.querySelector('.err');
    var fail = function (m) { err.textContent = m; err.hidden = false; b.disabled = false; };
    var nm = root.querySelector('[name=nm]').value.trim();
    var ok = root.querySelector('[name=ok]');
    if (!nm) return fail('Escribe tu nombre.');
    if (ok && !ok.checked) return fail('Para guardar los datos en la familia hace falta tu consentimiento.');
    var code = (root.querySelector('[name=code]').value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (what === 'join' && code.length < 6) return fail('Escribe el código de 6 caracteres.');
    b.disabled = true; err.hidden = true;
    var api = S();
    var patch = { nombre: nm, email: cloud.user.email || '' };
    if (ok) patch.consentimiento = { version: CONSENT_VERSION, at: Date.now() };
    var prep = (nm !== who() ? api.setName(nm) : Promise.resolve()).then(function () {
      cloud.user.displayName = nm;
      return api.setUser(patch);
    }).then(function () { cloud.profile = Object.assign({}, cloud.profile, patch); });
    if (what === 'create') {
      var fname = root.querySelector('[name=fn]').value.trim() || 'Familia de ' + nm;
      prep.then(function () { return api.createFamily(fname, myProfile()); }).then(function (f) {
        closeSheet(); toast('Familia creada'); return enterFamily(f);
      }).catch(function (e) { console.error(e); fail('No se ha podido crear la familia. Prueba otra vez.'); });
    } else {
      prep.then(function () { return api.findCode(code); }).then(function (fid) {
        if (!fid) return fail('No hay ninguna familia con ese código.');
        return api.requestJoin(fid, myProfile()).then(function () {
          closeSheet(); watchPending(fid); render(); toast('Solicitud enviada: falta que te acepten');
        });
      }).catch(function (e) { console.error(e); fail('No se ha podido enviar la solicitud. Prueba otra vez.'); });
    }
  }

  function watchPending(fid) {
    cloud.pending = fid;
    S().watchRequest(fid, function (req) {
      if (cloud.pending !== fid) return;
      if (req && req.estado === 'pendiente') { render(); return; }
      var accepted = !!(req && req.estado === 'aprobada');
      S().finishRequest(fid, accepted).then(function () {
        cloud.pending = null;
        if (!accepted) { render(); toast('Tu solicitud no ha sido aceptada'); return null; }
        return S().getFamily(fid).then(function (f) {
          if (!f) { render(); return null; }
          toast('Ya estás en «' + f.nombre + '»');
          return enterFamily(f);
        });
      }).catch(function (e) { syncError(e); render(); });
    });
  }

  function familyCardsHoy(pos) {
    var h = '';
    if (pos === 'top' && /github\.io$/.test(location.hostname)) {
      h += '<div class="card moved"><b>La app tiene nueva dirección</b><p class="meta">Ahora está en <b>registro-migrana.firebaseapp.com</b>. ' +
        'Si tienes datos apuntados aquí, primero entra con Google en Ajustes y crea tu familia (o únete a la tuya) para subirlos; después abre la nueva dirección e instálala. ' +
        'Si aquí no puedes entrar, guarda una copia de seguridad en Ajustes y restáurala en la nueva.</p>' +
        '<a class="btn soft block" href="' + CANONICAL + '">Abrir la nueva dirección</a></div>';
    }
    if (!cloud.available) return h;
    if (pos === 'bottom') {
      if (!cloud.user) {
        h += '<div class="card"><p class="meta" style="margin-bottom:10px">¿Compartir el registro con tu familia? Es opcional: sin cuenta, los datos se quedan solo en este móvil.</p>' +
           '<button class="btn soft block" data-act="login">Entrar con Google</button></div>';
      } else if (!cloud.fam && !cloud.pending) {
        h += '<div class="card"><p class="meta" style="margin-bottom:10px">Crea tu familia o únete a una con su código para compartir el registro.</p>' +
             '<button class="btn soft block" data-act="fam-start">Crear o unirme a una familia</button></div>';
      }
      return h;
    }
    if (cloud.pending) {
      h += '<div class="card"><p class="meta" style="margin-bottom:10px">Has pedido entrar en una familia. Falta que un administrador te acepte.</p>' +
           '<button class="btn ghost block" data-act="fam-cancel-req">Cancelar la solicitud</button></div>';
    } else if (isAdmin() && cloud.requests.length) {
      h += '<div class="card"><b>' + plural(cloud.requests.length, 'persona quiere', 'personas quieren') + ' entrar en la familia</b>' + requestsList() + '</div>';
    }
    return h;
  }
  function requestsList() {
    return cloud.requests.map(function (r) {
      return '<div class="item req"><span class="txt"><b>' + esc(r.nombre || 'Sin nombre') + '</b><span>' + esc(r.email || '') + '</span></span>' +
        '<button class="btn primary small" data-act="fam-approve" data-uid="' + esc(r.id) + '">Aceptar</button>' +
        '<button class="btn ghost small" data-act="fam-reject" data-uid="' + esc(r.id) + '">Rechazar</button></div>';
    }).join('');
  }

  function familySection() {
    if (!cloud.available) return '';
    var h = '<div class="section-title">Familia</div><div class="card stack">';
    if (!cloud.user) {
      h += '<p class="meta">Entra con tu cuenta de Google para compartir el registro con tu familia. Sin cuenta, los datos se quedan solo en este móvil.</p>' +
           '<button class="btn primary block" data-act="login">Entrar con Google</button>';
    } else if (cloud.pending) {
      h += '<p class="meta">Conectado como <b>' + esc(who()) + '</b>. Esperando a que te acepten en la familia.</p>' +
           '<button class="btn ghost block" data-act="fam-cancel-req">Cancelar la solicitud</button>' +
           '<button class="btn ghost block" data-act="logout">Cerrar sesión</button>';
    } else if (!cloud.fam) {
      h += '<p class="meta">Conectado como <b>' + esc(who() || cloud.user.email) + '</b> (' + esc(cloud.user.email) + '). Todavía no estás en ninguna familia.</p>' +
           '<button class="btn primary block" data-act="fam-start">Crear o unirme a una familia</button>' +
           '<button class="btn ghost block" data-act="logout">Cerrar sesión</button>';
    } else {
      var f = cloud.fam, admin = isAdmin(), me = cloud.user.uid;
      h += '<div class="item"><span class="txt"><b>' + esc(f.nombre) + '</b><span>' + (admin ? 'Eres administrador' : 'Eres miembro') +
           ' · conectado como ' + esc(who() || cloud.user.email) + '</span></span></div>';
      if (admin) {
        h += '<div class="code-box"><span class="meta">Código para pedir entrar</span><b class="code">' + esc(f.codigo) + '</b>' +
             '<div class="row"><button class="btn soft small" data-act="fam-code-share">Compartir código</button>' +
             '<button class="btn ghost small" data-act="fam-code-change">Cambiar código</button></div></div>';
        if (cloud.requests.length) h += '<p class="meta"><b>Solicitudes pendientes</b></p>' + requestsList();
      }
      h += '<p class="meta"><b>Miembros</b></p>';
      (f.miembros || []).forEach(function (uid) {
        var p = (f.perfiles || {})[uid] || {}, isA = (f.admins || []).indexOf(uid) !== -1;
        h += '<div class="item member"><span class="txt"><b>' + esc(p.nombre || 'Sin nombre') + (uid === me ? ' (tú)' : '') + '</b><span>' +
             (isA ? 'Administrador' : 'Miembro') + (admin && p.email ? ' · ' + esc(p.email) : '') + '</span></span>' +
             (admin && uid !== me ? '<button class="btn ghost small" data-act="fam-admin" data-uid="' + esc(uid) + '" data-v="' + (isA ? 0 : 1) + '">' + (isA ? 'Quitar admin' : 'Hacer admin') + '</button>' +
               '<button class="btn ghost small" data-act="fam-remove" data-uid="' + esc(uid) + '">Quitar</button>' : '') + '</div>';
      });
      h += '<div class="row"><button class="btn soft" data-act="set-name">Cambiar mi nombre</button>' +
           '<button class="btn ghost" data-act="logout">Cerrar sesión</button></div>' +
           '<button class="btn ghost block" data-act="fam-leave">Salir de la familia</button>' +
           (admin ? '<button class="btn link" data-act="fam-delete">Eliminar la familia y todos sus datos</button>' : '');
    }
    if (cloud.user) h += '<button class="btn link" data-act="account-delete">Eliminar mi cuenta</button>';
    return h + '</div>';
  }

  function famCommand(act, b) {
    var api = S(), f = cloud.fam, uid = b && b.dataset.uid;
    var done = function (msg) { return function () { if (msg) toast(msg); render(); }; };
    switch (act) {
      case 'fam-start': familyStartSheet(); break;
      case 'fam-cancel-req': {
        var fid = cloud.pending;
        confirmSheet('¿Cancelar la solicitud?', 'Podrás volver a pedir entrar cuando quieras.', 'Cancelar solicitud', function () {
          cloud.pending = null; api.finishRequest(fid, false).then(done('Solicitud cancelada'), syncError);
        });
        break;
      }
      case 'fam-approve': {
        var r = cloud.requests.find(function (x) { return x.id === uid; }) || {};
        api.approve(f.id, uid, { nombre: r.nombre || '', email: r.email || '' }).then(done((r.nombre || 'La persona') + ' ya está en la familia'), syncError);
        break;
      }
      case 'fam-reject': api.reject(f.id, uid).then(done('Solicitud rechazada'), syncError); break;
      case 'fam-admin': api.setAdmin(f.id, uid, b.dataset.v === '1').then(done(), syncError); break;
      case 'fam-remove': {
        var p = (f.perfiles || {})[uid] || {};
        confirmSheet('¿Quitar a ' + esc(p.nombre || 'esta persona') + '?', 'Dejará de ver y apuntar el registro de la familia. Lo que haya apuntado se conserva.', 'Quitar', function () {
          api.removeMember(f.id, uid).then(done('Quitado de la familia'), syncError);
        }, true);
        break;
      }
      case 'fam-code-share': {
        var text = 'Para entrar en «' + f.nombre + '» en la app Registro de migraña: abre ' + CANONICAL + ', entra con Google y pide entrar con el código ' + f.codigo;
        if (navigator.share) navigator.share({ title: 'Código de la familia', text: text }).catch(function () {});
        else if (navigator.clipboard) navigator.clipboard.writeText(text).then(function () { toast('Copiado: pégalo en un mensaje'); });
        break;
      }
      case 'fam-code-change':
        confirmSheet('¿Cambiar el código?', 'El código actual dejará de servir. Las personas que ya están en la familia no se ven afectadas.', 'Cambiar código', function () {
          api.changeCode(f.id, f.codigo).then(done('Código cambiado'), syncError);
        });
        break;
      case 'fam-leave': {
        var admins = f.admins || [], members = f.miembros || [];
        if (members.length === 1) { toast('Eres la única persona de la familia: si quieres, elimínala'); break; }
        if (isAdmin() && admins.length === 1) { toast('Antes de salir, haz administrador a otra persona'); break; }
        confirmSheet('¿Salir de «' + esc(f.nombre) + '»?', 'Dejarás de ver el registro y se borrará la copia de este móvil. Los datos de la familia no se tocan.', 'Salir', function () {
          api.leaveFamily(f.id).then(function () { lostFamily(false); toast('Has salido de la familia'); }, syncError);
        }, true);
        break;
      }
      case 'fam-delete':
        confirmSheet('¿Eliminar «' + esc(f.nombre) + '»?', 'Se borrarán para siempre todos los medicamentos, tomas, días apuntados y notas de la familia, y nadie podrá volver a verlos. ' +
          'Si quieres conservarlos, guarda antes una copia de seguridad.', 'Eliminar todo', function () {
            api.deleteFamily(f.id, f.codigo).then(function () { lostFamily(false); toast('Familia eliminada'); }, syncError);
          }, true);
        break;
      case 'account-delete':
        confirmSheet('¿Eliminar tu cuenta?', 'Se borrará tu perfil y tu acceso. ' +
          (f ? ((f.miembros || []).length === 1 ? 'Como eres la única persona de la familia, también se borrarán todos sus datos.' : 'Saldrás de la familia; sus datos se conservan para los demás.') : ''),
          'Eliminar mi cuenta', function () {
            if (f && isAdmin() && (f.admins || []).length === 1 && (f.miembros || []).length > 1) { toast('Antes, haz administrador a otra persona'); return; }
            var step = !f ? Promise.resolve() : (f.miembros || []).length === 1 ? api.deleteFamily(f.id, f.codigo) : api.leaveFamily(f.id);
            step.then(function () { return api.deleteAccount(); }).then(function () {
              lostFamily(false); cloud.user = null; localStorage.removeItem(CLOUD_KEY); render(); toast('Cuenta eliminada');
            }, function (e) {
              if (e && e.code === 'auth/requires-recent-login') toast('Por seguridad, cierra sesión, vuelve a entrar y repite');
              else syncError(e);
              render();
            });
          }, true);
        break;
    }
  }

  function askSheet(title, body, okLabel, noLabel) {
    return new Promise(function (resolve) {
      var done = false;
      var finish = function (v) { if (!done) { done = true; closeSheet(); resolve(v); } };
      openSheet('<h3>' + title + '</h3><p>' + body + '</p><div class="sheet-actions">' +
        '<button type="button" class="btn primary" data-s="yes">' + okLabel + '</button>' +
        '<button type="button" class="btn ghost" data-s="no">' + noLabel + '</button></div>',
        { yes: function () { finish(true); }, no: function () { finish(false); } });
      var mine = sheetSeq;
      sheet.addEventListener('close', function () { if (sheetSeq === mine) finish(false); }, { once: true });
    });
  }

  function authMessage(e) {
    var c = e && e.code || '';
    if (/popup-closed|cancelled-popup/.test(c)) return '';
    if (/unauthorized-domain/.test(c)) return 'Esta dirección no está autorizada en Firebase (Authentication → Configuración → Dominios autorizados).';
    if (/operation-not-allowed/.test(c)) return 'Este método de acceso no está activado en Firebase.';
    if (/network/.test(c)) return 'No hay conexión. Prueba otra vez con internet.';
    if (/too-many/.test(c)) return 'Demasiados intentos. Espera unos minutos.';
    if (/invalid-credential|wrong-password|user-not-found|invalid-email/.test(c)) return 'Email o contraseña incorrectos.';
    return 'No se ha podido entrar (' + (c || 'error') + ').';
  }

  function loginSheet() {
    if (!window.RegSync || !window.RegSync.enabled) return;
    openSheet('<h3>Entrar en la familia</h3><p class="meta">Entra con tu cuenta de Google. Solo hay que hacerlo una vez en cada móvil.</p>' +
      '<button type="button" class="btn primary block google" data-s="google">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M23 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.2a5.3 5.3 0 0 1-2.3 3.5v2.9h3.7c2.2-2 3.4-5 3.4-8.5z"/><path fill="#34A853" d="M12 23.5c3.1 0 5.7-1 7.6-2.8l-3.7-2.9c-1 .7-2.3 1.1-3.9 1.1-3 0-5.5-2-6.4-4.7H1.8v3c1.9 3.8 5.8 6.3 10.2 6.3z"/><path fill="#FBBC05" d="M5.6 14.2a6.9 6.9 0 0 1 0-4.4v-3H1.8a11.5 11.5 0 0 0 0 10.4l3.8-3z"/><path fill="#EA4335" d="M12 4.6c1.7 0 3.2.6 4.4 1.7l3.3-3.3A11.5 11.5 0 0 0 1.8 6.8l3.8 3C6.5 6.6 9 4.6 12 4.6z"/></svg>' +
      'Entrar con Google</button>' +
      '<p class="err" hidden></p>' +
      '<details class="alt-login"><summary>Entrar con email y contraseña</summary>' +
      '<label><span class="lbl">Email</span><input type="email" name="email" autocomplete="username" inputmode="email" autocapitalize="none"></label>' +
      '<label><span class="lbl">Contraseña</span><input type="password" name="pass" autocomplete="current-password"></label>' +
      '<button type="button" class="btn soft block" data-s="go">Entrar con email</button></details>' +
      '<p class="hint">Al entrar, tu nombre y tu email de Google se usan para identificarte ante tu familia. ' +
      '<a href="privacidad.html" target="_blank" rel="noopener">Política de privacidad</a></p>' +
      '<div class="sheet-actions"><button type="button" class="btn ghost" data-s="cancel">Cancelar</button></div>',
      {
        google: function (b) {
          var err = sheet.querySelector('.err');
          var mine = sheetSeq;
          b.disabled = true;
          window.RegSync.signInGoogle().then(function () {
            if (sheetSeq === mine) closeSheet();
          }, function (e) {
            var msg = authMessage(e);
            if (msg) { err.textContent = msg; err.hidden = false; }
            b.disabled = false;
          });
        },
        go: function (b) {
          var root = sheet.querySelector('.sheet'), err = root.querySelector('.err');
          var email = root.querySelector('[name=email]').value.trim(), pass = root.querySelector('[name=pass]').value;
          if (!email || !pass) { err.textContent = 'Escribe el email y la contraseña.'; err.hidden = false; return; }
          b.disabled = true; b.textContent = 'Entrando…';
          var mine = sheetSeq;
          // Al entrar puede abrirse otra hoja (subir datos, nombre): solo se cierra si sigue siendo la de entrar
          window.RegSync.signIn(email, pass).then(function () { if (sheetSeq === mine) closeSheet(); toast('Conectado'); }, function (e) {
            err.textContent = authMessage(e) || 'No se ha podido entrar.'; err.hidden = false;
            b.disabled = false; b.textContent = 'Entrar con email';
          });
        }
      });
  }

  function nameSheet() {
    openSheet('<h3>¿Cómo te llamamos?</h3><p class="meta">Se verá junto a lo que apuntes, para que los demás sepan quién lo hizo.</p>' +
      '<label><span class="lbl">Tu nombre</span><input type="text" name="nm" maxlength="30" value="' + esc(cloud.user && cloud.user.displayName || '') + '" placeholder="Ej.: Mamá"></label>' +
      '<p class="err" hidden></p>' +
      '<div class="sheet-actions"><button type="button" class="btn primary" data-s="save">Guardar</button>' +
      '<button type="button" class="btn ghost" data-s="cancel">Ahora no</button></div>',
      {
        save: function () {
          var n = sheet.querySelector('[name=nm]').value.trim();
          if (!n) { var e = sheet.querySelector('.err'); e.textContent = 'Escribe un nombre.'; e.hidden = false; return; }
          S().setName(n, cloud.fam && cloud.fam.id).then(function () { cloud.user.displayName = n; closeSheet(); render(); toast('Nombre guardado'); }, syncError);
        }
      });
  }

  /* ---------- Informe PDF ---------- */
  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      if (document.querySelector('script[data-src="' + src + '"]')) return resolve();
      var sc = document.createElement('script');
      sc.src = src; sc.dataset.src = src; sc.onload = function () { resolve(); }; sc.onerror = reject;
      document.head.appendChild(sc);
    });
  }
  function pdfSheet() {
    var now = new Date(), y = now.getFullYear();
    var years = {}; state.doses.forEach(function (d) { years[new Date(d.t).getFullYear()] = true; });
    Object.keys(state.days).forEach(function (k) { years[+k.slice(0, 4)] = true; });
    years[y] = true;
    var opts = Object.keys(years).map(Number).sort(function (a, b) { return b - a; }).map(function (yy) {
      return '<option value="y:' + yy + '">Año ' + yy + '</option>';
    }).join('') + '<option value="r:3">Últimos 3 meses</option><option value="r:6">Últimos 6 meses</option><option value="r:12">Últimos 12 meses</option>';
    var pages = [['papel', 'Calendario (como el papel)'], ['med', 'Calendario de medicación'], ['dolor', 'Solo dolor'], ['vm', 'Vómitos y mareo']];
    if (periodOn()) pages.push(['regla', 'Migraña y regla']);
    if (impactOn()) pages.push(['midas', 'Impacto en la vida diaria (MIDAS)']);
    pages.push(['resumen', 'Resumen por meses y notas']);
    openSheet('<h3>Informe para el neurólogo</h3>' +
      '<label><span class="lbl">Nombre de la paciente</span><input type="text" name="pn" maxlength="60" value="' + esc(state.config.patientName) + '"></label>' +
      '<label><span class="lbl">Periodo</span><select name="period">' + opts + '</select></label>' +
      '<fieldset><legend>Páginas</legend>' + pages.map(function (p) {
        return '<label class="check"><input type="checkbox" name="pg" value="' + p[0] + '" checked> ' + p[1] + '</label>';
      }).join('') + '</fieldset>' +
      '<p class="err" hidden></p>' +
      '<div class="sheet-actions"><button type="button" class="btn primary" data-s="go">Crear PDF</button>' +
      '<button type="button" class="btn ghost" data-s="cancel">Cancelar</button></div>',
      {
        go: function (b) {
          var root = sheet.querySelector('.sheet'), err = root.querySelector('.err');
          var sel = {}; root.querySelectorAll('[name=pg]:checked').forEach(function (x) { sel[x.value] = true; });
          if (!Object.keys(sel).length) { err.textContent = 'Marca al menos una página.'; err.hidden = false; return; }
          var pn = root.querySelector('[name=pn]').value.trim();
          if (pn !== state.config.patientName) putConfig({ patientName: pn });
          var p = root.querySelector('[name=period]').value.split(':');
          var months = p[0] === 'y' ? R.monthsRange(+p[1], 11, 12) : R.monthsRange(now.getFullYear(), now.getMonth(), +p[1]);
          b.disabled = true; b.textContent = 'Creando…';
          loadScript('vendor/jspdf.umd.min.js').then(function () { return loadScript('pdf.js'); }).then(function () {
            var blob = window.RegPDF.build({ state: state, months: months, pages: sel, patientName: pn, now: Date.now(),
              periodLabel: p[0] === 'y' ? 'Año ' + p[1] : 'Últimos ' + p[1] + ' meses', trackPeriod: periodOn(), trackImpact: impactOn() });
            closeSheet();
            return deliverFile('informe-migrana-' + stamp() + '.pdf', 'application/pdf', blob);
          }).catch(function (e) {
            console.error(e); err.textContent = 'No se ha podido crear el PDF.'; err.hidden = false;
            b.disabled = false; b.textContent = 'Crear PDF';
          });
        }
      });
  }

  // Refrescar cuentas atrás
  setInterval(function () { if (ui.tab === 'hoy' && !sheet.open) renderHoy(); }, 30000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden && !sheet.open) render(); });

  applyTheme();
  render();
  initCloud();

  // Pedir al navegador que no borre los datos por falta de espacio
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
  // Funcionamiento sin conexión
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    // Cuando se publica una versión nueva, se aplica al momento (se recarga una vez)
    var hadController = !!navigator.serviceWorker.controller, reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (hadController && !reloading && !sheet.open) { reloading = true; location.reload(); }
    });
    navigator.serviceWorker.register('sw.js').catch(function () {});
  }
})();
