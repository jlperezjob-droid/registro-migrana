/*
 * Informe PDF para el neurólogo (A4 horizontal), generado en el móvil con jsPDF.
 * Páginas: calendario como el papel, medicación, solo dolor, vómitos y mareo, regla, impacto (MIDAS), resumen mensual y notas.
 */
(function () {
  'use strict';
  var R = window.RegMed;
  var MONTHS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
  var MONTHS_LONG = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
  var PAIN_FILL = ['#EAF3DE', '#FAEEDA', '#F5C4B3', '#F09595'];
  var PAIN_INK = ['#27500A', '#633806', '#712B13', '#501313'];
  var VM = { v: ['#F0997B', '#4A1B0C'], m: ['#CECBF6', '#26215C'], vm: ['#D85A30', '#FFFFFF'] };
  var GRID = '#C9C6BE', INK = '#1F2428', MUTED = '#6B7177', RED = '#B42318';
  var PW = 297, PH = 210, M = 10;

  function rgb(hex) { var n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
  function fill(doc, hex) { var c = rgb(hex); doc.setFillColor(c[0], c[1], c[2]); }
  function draw(doc, hex) { var c = rgb(hex); doc.setDrawColor(c[0], c[1], c[2]); }
  function ink(doc, hex) { var c = rgb(hex); doc.setTextColor(c[0], c[1], c[2]); }
  function p2(n) { return (n < 10 ? '0' : '') + n; }
  function fmtDate(ms) { var d = new Date(ms); return p2(d.getDate()) + '/' + p2(d.getMonth() + 1) + '/' + d.getFullYear(); }

  function build(o) {
    var JsPDF = window.jspdf.jsPDF;
    var doc = new JsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    var st = o.state, now = o.now, months = o.months;
    var idx = R.indexDoses(st.doses), medsById = R.byId(st.meds);
    var multiYear = months[0].y !== months[months.length - 1].y;
    var sums = months.map(function (mm) { return R.monthSummary(mm.y, mm.m, st.days, idx, st.meds, now); });
    var todayKey = R.dayKey(now);
    // Medicamentos que salen en el informe: activos y cualquiera con tomas en el periodo
    var used = {};
    sums.forEach(function (s) { Object.keys(s.perMed).forEach(function (id) { used[id] = true; }); });
    var meds = st.meds.filter(function (m) { return !m.archived || used[m.id]; })
      .sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
    var rangeText = MONTHS[months[0].m] + ' ' + months[0].y + ' – ' + MONTHS[months[months.length - 1].m] + ' ' + months[months.length - 1].y;
    var periodText = /^Año/.test(o.periodLabel || '') ? o.periodLabel : (o.periodLabel ? o.periodLabel + ' (' + rangeText + ')' : rangeText);
    var pageNo = 0;
    var REG = '#D63A3A', WIN = '#C2417A';
    var winKeys = o.trackPeriod ? R.windowKeys(R.periodRuns(st.days)) : {};
    function periodMarks(c, out) {
      if (!o.trackPeriod) return out;
      out = out || {};
      if (c.period) out.reg = true;
      if (winKeys[c.key]) out.win = true;
      return out;
    }

    function header(title, subtitle) {
      if (pageNo++) doc.addPage('a4', 'landscape');
      doc.setFont('helvetica', 'bold'); doc.setFontSize(14); ink(doc, INK);
      doc.text('Registro de migraña' + (o.patientName ? ' — ' + o.patientName : ''), M, M + 5);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9); ink(doc, MUTED);
      doc.text(periodText, PW - M, M + 2, { align: 'right' });
      doc.text('Generado el ' + fmtDate(now), PW - M, M + 6.5, { align: 'right' });
      doc.setFont('helvetica', 'bold'); doc.setFontSize(11); ink(doc, INK);
      doc.text(title, M, M + 13);
      if (subtitle) { doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); ink(doc, MUTED); doc.text(subtitle, M, M + 17.5); }
    }

    /** Cuadrícula de 31 filas por mes, con filas de resumen al pie. */
    function grid(cellFn, sumRows) {
      var top = M + 21, labelW = 12;
      var legendH = 9;
      var avail = PH - M - top - legendH;
      var headH = 5.5, sumH = 4.6;
      var rowH = Math.min(4.6, (avail - headH - sumRows.length * sumH) / 31);
      var colW = Math.min(40, (PW - 2 * M - labelW) / months.length);
      var x0 = M + ((PW - 2 * M) - (labelW + colW * months.length)) / 2;
      doc.setLineWidth(0.15); draw(doc, GRID);
      // Cabecera de meses
      doc.setFont('helvetica', 'bold'); doc.setFontSize(8); ink(doc, INK);
      months.forEach(function (mm, i) {
        var x = x0 + labelW + i * colW;
        doc.rect(x, top, colW, headH);
        doc.text(MONTHS[mm.m] + (multiYear ? ' ' + String(mm.y).slice(2) : ''), x + colW / 2, top + headH / 2, { align: 'center', baseline: 'middle' });
      });
      // Días
      for (var d = 1; d <= 31; d++) {
        var y = top + headH + (d - 1) * rowH;
        doc.setFont('helvetica', 'normal'); doc.setFontSize(7); ink(doc, MUTED);
        doc.text(String(d), x0 + labelW - 1.5, y + rowH / 2, { align: 'right', baseline: 'middle' });
        months.forEach(function (mm, i) {
          var x = x0 + labelW + i * colW;
          var nd = new Date(mm.y, mm.m + 1, 0).getDate();
          if (d > nd) { fill(doc, '#EEEDE9'); doc.rect(x, y, colW, rowH, 'FD'); return; }
          var key = R.keyOf(mm.y, mm.m, d);
          if (key > todayKey) { doc.rect(x, y, colW, rowH); return; }
          var c = R.dayCell(key, st.days, idx, medsById);
          var out = cellFn(c) || {};
          if (out.fill) { fill(doc, out.fill); doc.rect(x, y, colW, rowH, 'FD'); } else doc.rect(x, y, colW, rowH);
          if (out.text) {
            doc.setFont('helvetica', 'bold'); doc.setFontSize(Math.min(7.5, rowH * 1.9)); ink(doc, out.ink || INK);
            doc.text(out.text, x + colW / 2, y + rowH / 2 + 0.1, { align: 'center', baseline: 'middle' });
          }
          if (out.reg) { fill(doc, REG); doc.rect(x + 0.8, y + rowH - 1.05, colW - 1.6, 0.75, 'F'); }
          if (out.win) {
            draw(doc, WIN); doc.setLineWidth(0.35); doc.setLineDashPattern([0.7, 0.5], 0);
            doc.rect(x + 0.35, y + 0.35, colW - 0.7, rowH - 0.7);
            doc.setLineDashPattern([], 0); doc.setLineWidth(0.15); draw(doc, GRID);
          }
          if (out.dots && out.dots.length) {
            var r = Math.min(0.85, rowH * 0.2), gap = r * 2.5, n = Math.min(out.dots.length, Math.floor((colW - 1) / gap));
            var sx = x + colW / 2 - (n - 1) * gap / 2;
            for (var k = 0; k < n; k++) { fill(doc, out.dots[k]); doc.circle(sx + k * gap, y + rowH / 2, r, 'F'); }
          }
        });
      }
      // Resumen al pie
      var ys = top + headH + 31 * rowH;
      sumRows.forEach(function (row, j) {
        var y = ys + j * sumH;
        fill(doc, '#F6F4F0'); doc.rect(x0, y, labelW, sumH, 'FD');
        doc.setFont('helvetica', 'bold'); doc.setFontSize(6.5); ink(doc, INK);
        doc.text(row.label, x0 + 1, y + sumH / 2, { baseline: 'middle', maxWidth: labelW - 1.5 });
        months.forEach(function (mm, i) {
          var x = x0 + labelW + i * colW;
          fill(doc, '#F6F4F0'); doc.rect(x, y, colW, sumH, 'FD');
          if (!sums[i].elapsed) return;
          var v = row.value(sums[i]);
          doc.setFont('helvetica', v.over ? 'bold' : 'normal'); doc.setFontSize(7.5); ink(doc, v.over ? RED : INK);
          doc.text(String(v.t), x + colW / 2, y + sumH / 2, { align: 'center', baseline: 'middle' });
        });
      });
      return { x0: x0, bottom: ys + sumRows.length * sumH };
    }

    function legend(items, y) {
      var x = M;
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8);
      items.forEach(function (it) {
        if (it.fill) { fill(doc, it.fill); draw(doc, GRID); doc.rect(x, y - 2.6, 6, 3.6, 'FD'); }
        if (it.dot) { fill(doc, it.dot); doc.circle(x + 1.5, y - 0.8, 1.1, 'F'); }
        if (it.bar) { fill(doc, it.bar); doc.rect(x, y - 1.3, 6, 0.9, 'F'); }
        if (it.dash) {
          draw(doc, it.dash); doc.setLineWidth(0.35); doc.setLineDashPattern([0.7, 0.5], 0);
          doc.rect(x, y - 2.6, 6, 3.6); doc.setLineDashPattern([], 0); doc.setLineWidth(0.15); draw(doc, GRID);
        }
        if (it.sym) { doc.setFont('helvetica', 'bold'); ink(doc, it.ink || INK); doc.text(it.sym, x + 3, y, { align: 'center' }); }
        doc.setFont('helvetica', 'normal'); ink(doc, INK);
        var tx = x + (it.fill || it.bar || it.dash ? 7.5 : it.dot ? 4 : 0);
        doc.text(it.label, tx, y);
        x = tx + doc.getTextWidth(it.label) + 6;
      });
    }
    var painLegend = [
      { fill: PAIN_FILL[0], label: 'Sin dolor' }, { fill: PAIN_FILL[1], sym: '1', ink: PAIN_INK[1], label: 'Leve' },
      { fill: PAIN_FILL[2], sym: 'X', ink: PAIN_INK[2], label: 'Medio' }, { fill: PAIN_FILL[3], sym: 'XX', ink: PAIN_INK[3], label: 'Fuerte' },
      { fill: '#FFFFFF', label: 'Sin apuntar' }
    ];
    function cnt(k) { return function (s) { return { t: s[k] }; }; }
    var periodLegend = o.trackPeriod ? [{ bar: REG, label: 'Regla' }, { dash: WIN, label: 'Ventana -2 a +3' }] : [];
    var periodRow = o.trackPeriod ? [{ label: 'Regla', value: cnt('period') }] : [];

    if (o.pages.papel) {
      header('Calendario: dolor, vómitos, mareo' + (o.trackPeriod ? ', triptanes y regla' : ' y triptanes'),
        'Cada casilla es un día. 1 leve · X medio · XX fuerte · V vómitos · M mareo · T triptán (según las tomas registradas)' + (o.trackPeriod ? ' · R regla.' : '.'));
      var g1 = grid(function (c) {
        return periodMarks(c, { fill: c.pain != null ? PAIN_FILL[c.pain] : null, text: c.text, ink: c.pain != null ? PAIN_INK[c.pain] : INK });
      }, [{ label: 'Dolor', value: cnt('painDays') }, { label: 'XX', value: cnt('fuerte') }, { label: 'T tomas', value: cnt('triptanDoses') }].concat(periodRow));
      legend(painLegend.concat(periodLegend), g1.bottom + 6);
    }

    if (o.pages.med) {
      header('Calendario de medicación', 'Un punto por cada toma registrada. Al pie: tomas (o días, según cómo cuenta su límite) en el mes natural.');
      var g2 = grid(function (c) {
        return { dots: c.doses.map(function (x) { var mm = medsById[x.medId]; return mm ? mm.color : '#888888'; }) };
      }, meds.map(function (mm) {
        return { label: mm.name.slice(0, 7), value: function (s) { var v = R.medMonthValue(mm, s); return { t: v.value + (v.limit ? '/' + v.limit : ''), over: v.over }; } };
      }).concat([{ label: 'D. med', value: cnt('medDays') }]));
      legend(meds.map(function (mm) {
        var lim = mm.limit ? ' (máx. ' + mm.limit.count + ' ' + (mm.limit.unit === 'dias' ? 'días' : 'tomas') + ')' : '';
        return { dot: mm.color, label: mm.name + lim };
      }), g2.bottom + 6);
    }

    if (o.pages.dolor) {
      header('Solo dolor', 'Intensidad del dolor de cada día, para ver de un vistazo los periodos buenos y malos' +
        (o.trackPeriod ? ', con los días de regla y la ventana de -2 a +3.' : '.'));
      var g3 = grid(function (c) { return periodMarks(c, { fill: c.pain != null ? PAIN_FILL[c.pain] : null }); },
        [{ label: 'Dolor', value: cnt('painDays') }, { label: 'X', value: cnt('medio') }, { label: 'XX', value: cnt('fuerte') }, { label: 'Sin ap.', value: cnt('sinApuntar') }].concat(periodRow));
      legend(painLegend.concat(periodLegend), g3.bottom + 6);
    }

    if (o.pages.vm) {
      header('Vómitos y mareo', 'Días con vómitos (V), mareo (M) o ambos.');
      var g4 = grid(function (c) {
        var k = c.vomit && c.dizzy ? 'vm' : c.vomit ? 'v' : c.dizzy ? 'm' : null;
        return k ? { fill: VM[k][0], ink: VM[k][1], text: k === 'vm' ? 'V M' : k.toUpperCase() } : null;
      }, [{ label: 'V días', value: cnt('vomit') }, { label: 'M días', value: cnt('dizzy') }]);
      legend([{ fill: VM.v[0], sym: 'V', ink: VM.v[1], label: 'Vómitos' }, { fill: VM.m[0], sym: 'M', ink: VM.m[1], label: 'Mareo' },
              { fill: VM.vm[0], sym: 'VM', ink: VM.vm[1], label: 'Ambos' }], g4.bottom + 6);
    }

    if (o.pages.regla && o.trackPeriod) {
      header('Migraña y regla', 'Ventana perimenstrual: día 1 ± 2 (días -2 a +3). El día 1 es el primero de la regla y el anterior es el -1; no hay día 0.');
      var last = months[months.length - 1];
      var a = R.periodAnalysis(st.days, idx, st.meds, R.keyOf(months[0].y, months[0].m, 1),
        R.keyOf(last.y, last.m, new Date(last.y, last.m + 1, 0).getDate()), now);
      var yy = M + 26;
      var line = function (txt, bold, size, color) {
        doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size || 9); ink(doc, color || INK);
        var w = doc.splitTextToSize(txt, 140); doc.text(w, M, yy); yy += w.length * ((size || 9) * 0.45) + 1.2;
      };
      var pc = function (n, d) { return d ? Math.round(100 * n / d) + '%' : '—'; };
      if (!a.runs.length) {
        line('No hay reglas registradas en este periodo.', false, 10, MUTED);
      } else {
        line('Reglas registradas en el periodo: ' + a.runs.length + (a.runs.length < 3 ? ' (para valorar la relación se recomiendan al menos 3 ciclos seguidos)' : ''), true, 10);
        line((a.avgCycle ? 'Ciclo medio: ' + a.avgCycle + ' días · ' : '') + 'Duración media de la regla: ' + String(a.avgPeriod).replace('.', ',') + ' días');
        yy += 2;
        line('Días con dolor medio o fuerte (X o XX), contando solo los días con el dolor apuntado', true);
        line('En la ventana -2 a +3: ' + a.inside.heavy + ' de ' + a.inside.days + ' días (' + pc(a.inside.heavy, a.inside.days) + ')');
        line('En el resto del ciclo: ' + a.outside.heavy + ' de ' + a.outside.days + ' días (' + pc(a.outside.heavy, a.outside.days) + ')');
        line('Con cualquier dolor: ventana ' + pc(a.inside.pain, a.inside.days) + ' · resto ' + pc(a.outside.pain, a.outside.days));
        line('Ciclos con dolor X o XX dentro de la ventana: ' + a.cyclesWithHeavy + ' de ' + a.runs.length);
        yy += 1;
        line('Cuando el dolor es muy frecuente, tener dolor en la ventana en 2 de cada 3 ciclos puede darse por casualidad; ' +
             'comparar la ventana con el resto del ciclo ayuda a valorar si la regla influye.', false, 8, MUTED);
        yy += 3;
        // Tabla de ciclos
        var tc = [{ h: 'Inicio de la regla', w: 30 }, { h: 'Días de regla', w: 22 }, { h: 'Duración del ciclo', w: 28 },
                  { h: 'Días de la ventana con X/XX', w: 30 }, { h: 'Tomas de triptán en la ventana', w: 30 }];
        var tx = M, th = 9, tr = 5.4;
        doc.setLineWidth(0.15); draw(doc, GRID);
        tc.forEach(function (c) {
          fill(doc, '#F6F4F0'); doc.rect(tx, yy, c.w, th, 'FD');
          doc.setFont('helvetica', 'bold'); doc.setFontSize(7); ink(doc, INK);
          var ls = doc.splitTextToSize(c.h, c.w - 2).slice(0, 2);
          doc.text(ls, tx + c.w / 2, yy + th / 2 - (ls.length - 1) * 1.4, { align: 'center', baseline: 'middle' });
          tx += c.w;
        });
        yy += th;
        a.cycles.slice(0, 13).forEach(function (c) {
          var vals = [fmtDate(c.start), c.periodDays, c.cycleLength ? c.cycleLength + ' días' : '—',
                      c.windowHeavy + ' de ' + c.windowRecorded + (c.windowRecorded < 5 ? ' apuntados' : ''), c.windowTriptan];
          tx = M;
          tc.forEach(function (col, j) {
            doc.rect(tx, yy, col.w, tr);
            doc.setFont('helvetica', 'normal'); doc.setFontSize(8); ink(doc, INK);
            doc.text(String(vals[j]), tx + col.w / 2, yy + tr / 2, { align: 'center', baseline: 'middle' });
            tx += col.w;
          });
          yy += tr;
        });
        // Gráfica: dolor X/XX según el día del ciclo
        var gx = 168, gy = M + 30, gw = PW - M - gx, gh = 80;
        doc.setFont('helvetica', 'bold'); doc.setFontSize(9); ink(doc, INK);
        doc.text('Días con dolor X o XX según el día del ciclo', gx, gy - 8);
        doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); ink(doc, MUTED);
        doc.text('% de los ciclos con el dolor apuntado ese día · rosa: ventana -2 a +3', gx, gy - 4);
        draw(doc, GRID); doc.setLineWidth(0.15);
        [0, 50, 100].forEach(function (v) {
          var ly = gy + gh - gh * v / 100;
          doc.line(gx + 8, ly, gx + gw, ly);
          doc.setFontSize(7); ink(doc, MUTED); doc.text(v + '%', gx + 6.5, ly, { align: 'right', baseline: 'middle' });
        });
        var n = a.profile.length, slot = (gw - 10) / n;
        a.profile.forEach(function (pp, i) {
          var v = pp.days ? pp.heavy / pp.days : 0, bh = gh * v, bx = gx + 10 + i * slot + slot * 0.15;
          fill(doc, pp.k >= -2 && pp.k <= 3 ? WIN : '#B4B2A9');
          if (bh > 0) doc.rect(bx, gy + gh - bh, slot * 0.7, bh, 'F');
          doc.setFontSize(6.5); ink(doc, MUTED);
          doc.text(String(pp.k), bx + slot * 0.35, gy + gh + 3.5, { align: 'center' });
          if (pp.days) doc.text(Math.round(100 * v) + '%', bx + slot * 0.35, gy + gh - bh - 1.2, { align: 'center' });
        });
        doc.setFontSize(7.5); ink(doc, MUTED);
        doc.text('Día del ciclo (1 = primer día de la regla)', gx + 10 + (gw - 10) / 2, gy + gh + 8, { align: 'center' });
      }
    }

    if (o.pages.midas && o.trackImpact) {
      header('Impacto en la vida diaria (MIDAS)', 'Días de los últimos 3 meses en que el dolor de cabeza afectó a clase o trabajo, a las tareas de casa y al ocio.');
      var mLast = months[months.length - 1];
      var repEnd = new Date(mLast.y, mLast.m + 1, 0).getTime();      // fecha final del informe
      var mAuto = R.midasAuto(st.days, Math.min(repEnd, now));      // sin pasar de hoy: los días futuros no se pueden apuntar
      var mForm = (st.midas || []).filter(function (f) { return f && f.date <= R.dayKey(repEnd) && f.a && f.a.length === 5; })
        .sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : (b.at || 0) - (a.at || 0); })[0] || null;
      var pw = (PW - 2 * M - 10) / 2, xl = M, xr = M + pw + 10, top0 = M + 24, rw = 24;
      var mText = function (x, y, txt, bold, size, color, w) {
        doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size || 9); ink(doc, color || INK);
        var ls = doc.splitTextToSize(txt, w || pw); doc.text(ls, x, y);
        return y + ls.length * ((size || 9) * 0.42) + 1.6;
      };
      // Tabla de 5 apartados + total + grado; devuelve la y donde acaba
      var mTable = function (x, y, vals, total, grade) {
        doc.setLineWidth(0.15); draw(doc, GRID);
        fill(doc, '#F6F4F0'); doc.rect(x, y, pw - rw, 6.5, 'FD'); doc.rect(x + pw - rw, y, rw, 6.5, 'FD');
        doc.setFont('helvetica', 'bold'); doc.setFontSize(8); ink(doc, INK);
        doc.text('Apartado', x + 2, y + 3.3, { baseline: 'middle' });
        doc.text('Días', x + pw - rw / 2, y + 3.3, { align: 'center', baseline: 'middle' });
        y += 6.5;
        R.MIDAS_LABELS.forEach(function (lab, i) {
          var ls = doc.splitTextToSize((i + 1) + '. ' + lab, pw - rw - 4), h = Math.max(7, ls.length * 3.8 + 3);
          doc.rect(x, y, pw - rw, h); doc.rect(x + pw - rw, y, rw, h);
          doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); ink(doc, INK);
          doc.text(ls, x + 2, y + h / 2 - (ls.length - 1) * 1.9, { baseline: 'middle' });
          doc.setFont('helvetica', 'bold'); doc.setFontSize(10);
          doc.text(String(vals[i]), x + pw - rw / 2, y + h / 2, { align: 'center', baseline: 'middle' });
          y += h;
        });
        // Total y grado: etiqueta corta a la izquierda y el valor en una celda ancha
        [['Total', total + (total === 1 ? ' punto' : ' puntos')], ['Grado', grade.label]].forEach(function (r) {
          fill(doc, '#F6F4F0'); doc.rect(x, y, 30, 7.5, 'FD'); doc.rect(x + 30, y, pw - 30, 7.5, 'FD');
          doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5); ink(doc, INK);
          doc.text(r[0], x + 2, y + 3.8, { baseline: 'middle' });
          ink(doc, r[0] === 'Grado' && grade.n === 4 ? RED : INK);
          doc.text(r[1], x + 32, y + 3.8, { baseline: 'middle' });
          y += 7.5;
        });
        return y + 3;
      };
      // Izquierda: cálculo con el registro diario
      var yl = mText(xl, top0, 'Cálculo del registro diario', true, 11);
      yl = mText(xl, yl, 'Periodo: ' + fmtDate(mAuto.from) + ' – ' + fmtDate(mAuto.to) + ' (' + mAuto.span + ' días naturales, incluido el último)', false, 8.5, MUTED);
      yl = mTable(xl, yl + 1, mAuto.q, mAuto.total, mAuto.grade);
      yl = mText(xl, yl + 1, 'Días apuntados: ' + mAuto.logged + ' de ' + mAuto.span, true, 9.5);
      yl = mText(xl, yl, 'Días con dolor en el periodo: ' + mAuto.painDays, false, 9);
      if (mAuto.partial) {
        yl = mText(xl, yl + 1, 'Cálculo parcial: la puntuación real puede ser mayor.', true, 9.5, RED);
        yl = mText(xl, yl, 'Un día sin apuntar no se cuenta como un día sin impacto: solo suman los días en que se marcó el impacto.', false, 8, MUTED);
      }
      // Derecha: último cuestionario rellenado a mano (aparte, nunca mezclado con el cálculo)
      var yr = mText(xr, top0, 'Cuestionario rellenado a mano', true, 11);
      if (mForm) {
        yr = mText(xr, yr, 'Respondido a mano el ' + fmtDate(R.keyToMs(mForm.date)), false, 8.5, MUTED);
        yr = mTable(xr, yr + 1, mForm.a, mForm.total, R.midasGrade(mForm.total));
        yr = mText(xr, yr + 1, 'Respuestas sobre los 3 meses anteriores a esa fecha. No se mezcla con el cálculo del registro diario.', false, 8, MUTED);
      } else {
        yr = mText(xr, yr + 1, 'No hay ningún cuestionario rellenado a mano con fecha igual o anterior al final del informe.', false, 9, MUTED);
      }
      var yb = Math.max(yl, yr) + 6;
      yb = mText(M, yb, 'Grados: 0-5 mínima o ninguna · 6-10 leve · 11-20 moderada · 21 o más grave.', false, 8.5, MUTED, PW - 2 * M);
      mText(M, yb, 'Orientativo. La valoración corresponde al neurólogo.', true, 8.5, MUTED, PW - 2 * M);
    }

    if (o.pages.resumen) {
      header('Resumen por meses', 'Días del mes natural. En rojo, los meses que superan el límite de un medicamento.');
      var cols = [{ h: 'Mes', w: 29, key: '_mes' }, { h: 'Días con dolor', w: 17, key: 'painDays' }, { h: 'Leve (1)', w: 13, key: 'leve' },
                  { h: 'Medio (X)', w: 13, key: 'medio' }, { h: 'Fuerte (XX)', w: 14, key: 'fuerte' }, { h: 'Sin dolor', w: 13, key: 'sinDolor' },
                  { h: 'Sin apuntar', w: 14, key: 'sinApuntar' }, { h: 'Vómitos (V)', w: 15, key: 'vomit' }, { h: 'Mareo (M)', w: 14, key: 'dizzy' }];
      if (o.trackPeriod) cols.push({ h: 'Regla (R)', w: 13, key: 'period' });
      meds.forEach(function (mm) {
        cols.push({ h: mm.name + (mm.limit ? ' (' + (mm.limit.unit === 'dias' ? 'días' : 'tomas') + ', máx. ' + mm.limit.count + ')' : ' (tomas)'), w: 0, med: mm });
      });
      cols.push({ h: 'Días con medicación', w: 18, key: 'medDays' });
      var fixed = cols.reduce(function (a, c) { return a + c.w; }, 0);
      var medW = meds.length ? Math.max(16, (PW - 2 * M - fixed) / meds.length) : 0;
      cols.forEach(function (c) { if (c.med) c.w = medW; });
      var tw = cols.reduce(function (a, c) { return a + c.w; }, 0);
      var scale = Math.min(1, (PW - 2 * M) / tw);
      cols.forEach(function (c) { c.w *= scale; });
      var y = M + 22, hh = 11, rh = 6;
      doc.setLineWidth(0.15); draw(doc, GRID);
      var x = M;
      cols.forEach(function (c) {
        fill(doc, '#F6F4F0'); doc.rect(x, y, c.w, hh, 'FD');
        doc.setFont('helvetica', 'bold'); doc.setFontSize(7); ink(doc, INK);
        var lines = doc.splitTextToSize(c.h, c.w - 2).slice(0, 3);
        doc.text(lines, x + c.w / 2, y + hh / 2 - (lines.length - 1) * 1.4, { align: 'center', baseline: 'middle' });
        x += c.w;
      });
      y += hh;
      var tot = {}, totMed = {};
      sums.forEach(function (s, i) {
        var mm = months[i];
        x = M;
        cols.forEach(function (c, j) {
          var v, over = false;
          if (c.key === '_mes') v = MONTHS_LONG[mm.m] + ' ' + mm.y;
          else if (c.med) {
            var mv = R.medMonthValue(c.med, s); totMed[c.med.id] = (totMed[c.med.id] || 0) + mv.value;
            v = mv.value + (mv.limit ? '/' + mv.limit : ''); over = mv.over;
          } else { v = s[c.key]; tot[c.key] = (tot[c.key] || 0) + s[c.key]; }
          if (!s.elapsed && j > 0) v = '';
          doc.rect(x, y, c.w, rh);
          doc.setFont('helvetica', j === 0 || over ? 'bold' : 'normal'); doc.setFontSize(8); ink(doc, over ? RED : INK);
          doc.text(String(v), j === 0 ? x + 1.5 : x + c.w / 2, y + rh / 2, { align: j === 0 ? 'left' : 'center', baseline: 'middle' });
          x += c.w;
        });
        y += rh;
      });
      // Totales
      x = M;
      cols.forEach(function (c, j) {
        var v = c.key === '_mes' ? 'Total' : c.med ? totMed[c.med.id] || 0 : tot[c.key] || 0;
        fill(doc, '#F6F4F0'); doc.rect(x, y, c.w, rh, 'FD');
        doc.setFont('helvetica', 'bold'); doc.setFontSize(8); ink(doc, INK);
        doc.text(String(v), j === 0 ? x + 1.5 : x + c.w / 2, y + rh / 2, { align: j === 0 ? 'left' : 'center', baseline: 'middle' });
        x += c.w;
      });
      y += rh + 8;

      // Pauta registrada en la app
      doc.setFont('helvetica', 'bold'); doc.setFontSize(10); ink(doc, INK);
      doc.text('Medicación y límites configurados en la app', M, y); y += 5;
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5);
      meds.forEach(function (mm) {
        var parts = [];
        if (mm.limit) parts.push('máx. ' + mm.limit.count + ' ' + (mm.limit.unit === 'dias' ? 'días con toma' : 'tomas') + (mm.limit.window === 'natural' ? ' por mes natural' : ' en 30 días'));
        if (mm.maxPer24h) parts.push('máx. ' + mm.maxPer24h + ' en 24 h');
        if (mm.minHours) parts.push(String(mm.minHours).replace('.', ',') + ' h entre tomas');
        if (R.isTriptan(mm)) parts.push('triptán (T)');
        fill(doc, mm.color); doc.circle(M + 1.2, y - 1, 1.1, 'F');
        ink(doc, INK); doc.text(mm.name + (parts.length ? ': ' + parts.join(' · ') : ''), M + 4, y);
        y += 4.6;
      });
      y += 4;

      // Notas del periodo
      var startKey = R.keyOf(months[0].y, months[0].m, 1);
      var last = months[months.length - 1];
      var endKey = R.keyOf(last.y, last.m, new Date(last.y, last.m + 1, 0).getDate());
      var notes = [];
      Object.keys(st.days).forEach(function (k) {
        var dd = st.days[k];
        if (k >= startKey && k <= endKey && dd.note) notes.push({ key: k, text: dd.note, by: dd.by });
      });
      st.doses.forEach(function (x) {
        var k = R.dayKey(x.t);
        if (k >= startKey && k <= endKey && x.note) {
          var mm = medsById[x.medId];
          notes.push({ key: k, text: (mm ? mm.name + ': ' : '') + x.note, by: x.by });
        }
      });
      notes.sort(function (a, b) { return a.key < b.key ? -1 : a.key > b.key ? 1 : 0; });
      doc.setFont('helvetica', 'bold'); doc.setFontSize(10); ink(doc, INK);
      doc.text('Notas', M, y); y += 5;
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5);
      if (!notes.length) { ink(doc, MUTED); doc.text('No hay notas en este periodo.', M, y); }
      notes.forEach(function (n) {
        var line = fmtDate(R.keyToMs(n.key)) + '  ' + n.text + (n.by ? '  (' + n.by + ')' : '');
        var wrapped = doc.splitTextToSize(line, PW - 2 * M);
        if (y + wrapped.length * 4 > PH - M - 6) { header('Notas (continuación)'); y = M + 22; doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); }
        ink(doc, INK); doc.text(wrapped, M, y); y += wrapped.length * 4;
      });
    }

    // Pie en todas las páginas
    var n = doc.getNumberOfPages();
    for (var i = 1; i <= n; i++) {
      doc.setPage(i);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); ink(doc, MUTED);
      doc.text('Datos registrados por la paciente y su familia con la app Registro de migraña. No sustituyen la valoración médica.', M, PH - 5);
      doc.text('Página ' + i + ' de ' + n, PW - M, PH - 5, { align: 'right' });
    }
    return doc.output('blob');
  }

  window.RegPDF = { build: build };
})();
