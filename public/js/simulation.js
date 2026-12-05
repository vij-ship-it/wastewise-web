// Simulation lab page: wires the sliders to WWSim and draws the charts and the gate animation.
(function () {
  const C = WW.chartColors;
  const TRAD = '#dc2626';          // traditional kitchen / paper coupons
  const WWC = C.actual;            // WasteWise green
  const dark = () => document.documentElement.getAttribute('data-bs-theme') === 'dark';
  const ATE = () => (dark() ? '#e2e8f0' : '#0f172a');
  const $ = (id) => document.getElementById(id);
  const fmt = (n, d = 0) => Number(n).toLocaleString('en-IN', { maximumFractionDigits: d, minimumFractionDigits: d });
  const rs = (n) => '₹' + fmt(n);

  // Chart.js: paint the canvas background so saved PNGs aren't transparent
  Chart.register({
    id: 'bgFill',
    beforeDraw(chart) {
      const ctx = chart.ctx;
      ctx.save();
      ctx.globalCompositeOperation = 'destination-over';
      ctx.fillStyle = getComputedStyle(document.body).getPropertyValue('--bs-body-bg') || '#fff';
      ctx.fillRect(0, 0, chart.width, chart.height);
      ctx.restore();
    },
  });
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  Chart.defaults.maintainAspectRatio = false;

  // ---------- slider helpers ----------
  function renderSliders(boxId, defs, onChange) {
    const box = $(boxId);
    box.innerHTML = defs.map((d) => `
      <div class="mb-3">
        <div class="d-flex justify-content-between small"><label class="fw-semibold" for="s_${d.key}">${d.label}</label><span class="sim-val" id="v_${d.key}"></span></div>
        <input type="range" class="form-range" id="s_${d.key}" min="${d.min}" max="${d.max}" step="${d.step || 1}" value="${d.value}">
        ${d.hint ? `<div class="form-text mt-0">${d.hint}</div>` : ''}
      </div>`).join('');
    const read = () => {
      const out = {};
      defs.forEach((d) => {
        const raw = Number($('s_' + d.key).value);
        $('v_' + d.key).textContent = d.show ? d.show(raw) : raw;
        out[d.key] = d.scale ? raw / d.scale : raw;
      });
      return out;
    };
    defs.forEach((d) => $('s_' + d.key).addEventListener('input', () => onChange(read())));
    return {
      read,
      reset() { defs.forEach((d) => { $('s_' + d.key).value = d.value; }); onChange(read()); },
    };
  }

  function download(name, text, type = 'text/csv') {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  function savePng(chart, name) {
    const a = document.createElement('a');
    a.href = chart.toBase64Image('image/png', 1);
    a.download = name;
    a.click();
  }
  const kpi = (label, big, sub, cls = '') => `<div class="col-sm-6 col-xxl-4"><div class="card p-3 h-100 ${cls}"><div class="stat-label">${label}</div><div class="stat">${big}</div><div class="small-muted">${sub}</div></div></div>`;

  // =====================================================================
  // 1. MESS DIGITAL TWIN
  // =====================================================================
  const D = WWSim.DEFAULTS;
  const pct = (x) => x + '%';
  const messDefs = [
    { key: 'students', label: 'Students in the hostel', min: 100, max: 2000, step: 50, value: D.students },
    { key: 'days', label: 'Days to simulate', min: 7, max: 60, value: D.days },
    { key: 'adoption', label: 'Students using WasteWise', min: 0, max: 100, value: D.adoption * 100, scale: 100, show: pct },
    { key: 'noShow', label: 'Booked but did not come', min: 0, max: 30, value: D.noShow * 100, scale: 100, show: pct },
    { key: 'weekendDrop', label: 'Weekend attendance drop', min: 0, max: 60, value: D.weekendDrop * 100, scale: 100, show: pct },
    { key: 'traditionalMargin', label: 'Traditional kitchen safety margin', min: 0, max: 30, value: D.traditionalMargin * 100, scale: 100, show: pct, hint: 'Extra food cooked "just in case".' },
    { key: 'portionScale', label: 'Portion size', min: 70, max: 130, value: 100, scale: 100, show: pct },
    { key: 'costPerPlate', label: 'Cost per plate', min: 20, max: 100, value: D.costPerPlate, show: (v) => '₹' + v },
  ];

  let mess = null, charts = {}, replayTimer = null, shownDays = null;

  function holidaysList() {
    return $('holidays').value.split(/[^0-9]+/).map(Number).filter((n) => n >= 1);
  }

  function runMess(values) {
    stopReplay();
    mess = WWSim.runMess(Object.assign({}, values, { holidays: holidaysList(), seed: Number($('seed').value) || 1 }));
    shownDays = mess.days.length;
    drawMess();
  }

  function drawMess() {
    const r = mess, days = r.days.slice(0, shownDays);
    // KPIs always describe the full run; the day card follows the replay
    const sdg = r.saved.wastePct >= 50
      ? `<span class="badge text-bg-success">Meets SDG 12.3: halve food waste</span>`
      : `<span class="badge text-bg-warning">${fmt(r.saved.wastePct / 50 * 100)}% of the way to SDG 12.3's "halve"</span>`;
    $('messKpis').innerHTML =
      kpi('Food waste cut', `<span class="text-ww">${fmt(r.saved.wastePct, 1)}%</span>`, `${fmt(r.trad.wasteKg)} kg → ${fmt(r.ww.wasteKg)} kg in ${r.params.days} days<div class="mt-1">${sdg}</div>`, 'kpi-hero') +
      kpi('Money saved', rs(r.saved.costRs), `${rs(r.trad.costRs)} wasted traditionally vs ${rs(r.ww.costRs)} with WasteWise`) +
      kpi('CO₂e avoided', `${fmt(r.saved.co2eKg / 1000, 1)} t`, `${fmt(r.saved.co2ePct, 1)}% lower climate footprint (SDG 13)`) +
      kpi('Biogas from leftovers', `${fmt(r.ww.biogasM3, 1)} m³`, `≈ ${fmt(r.ww.lpgKg, 1)} kg of LPG replaced (SDG 7)`) +
      kpi('Waste per plate', `${r.trad.gPerPlate} g → ${r.ww.gPerPlate} g`, `Across ${fmt(r.plates)} plates served`) +
      kpi('Plates short', `${fmt(r.trad.platesShort)} vs ${fmt(r.ww.platesShort)}`, 'Traditional vs WasteWise: times the kitchen had to cook extra');

    // day card
    const d = days[days.length - 1];
    const tag = { weekday: 'text-bg-light border', weekend: 'text-bg-info', holiday: 'text-bg-warning' }[d.type];
    $('dayCard').innerHTML = `<div class="d-flex flex-wrap align-items-center gap-3">
      <div><div class="stat-label">Day ${d.day} of ${r.days.length}</div><div class="fw-bold fs-5">${d.weekday} <span class="badge ${tag}">${d.type}</span></div></div>
      <div><div class="stat-label">Students ate</div><div class="fw-bold fs-5">${fmt(d.actual)}</div><div class="small-muted">${fmt(d.booked)} booked</div></div>
      <div class="day-vs"><div class="stat-label" style="color:${TRAD}">Traditional kitchen</div><div>cooked <b>${fmt(d.trad.prepared)}</b> plates → <b>${fmt(d.trad.wasteKg)} kg</b> wasted</div></div>
      <div class="day-vs"><div class="stat-label text-ww">WasteWise kitchen</div><div>cooked <b>${fmt(d.ww.prepared)}</b> plates → <b>${fmt(d.ww.wasteKg)} kg</b> wasted</div></div>
    </div>`;

    const labels = days.map((x) => `D${x.day}`);
    const shade = days.map((x) => (x.type === 'weekday' ? 'transparent' : x.type === 'weekend' ? 'rgba(14,165,233,.10)' : 'rgba(234,179,8,.18)'));
    let cumT = 0, cumW = 0;
    const cum = days.map((x) => { cumT += x.trad.wasteKg; cumW += x.ww.wasteKg; return [Math.round(cumT), Math.round(cumW)]; });
    const weeks = r.weekly.filter((w) => (w.week - 1) * 7 < shownDays);

    const data = {
      cWaste: { labels, datasets: [
        { label: 'Traditional kitchen', data: days.map((x) => x.trad.wasteKg), backgroundColor: TRAD, borderRadius: 3 },
        { label: 'WasteWise', data: days.map((x) => x.ww.wasteKg), backgroundColor: WWC, borderRadius: 3 }] },
      cPlates: { labels, datasets: [
        { label: 'Traditional: plates cooked', data: days.map((x) => x.trad.prepared), borderColor: TRAD, borderDash: [6, 4], pointRadius: 0, tension: 0.2 },
        { label: 'WasteWise: plates cooked', data: days.map((x) => x.ww.prepared), borderColor: WWC, borderWidth: 2.5, pointRadius: 0, tension: 0.2 },
        { label: 'Students who ate', data: days.map((x) => x.actual), borderColor: ATE(), backgroundColor: dark() ? 'rgba(226,232,240,.08)' : 'rgba(15,23,42,.06)', fill: true, pointRadius: 0, tension: 0.2 }] },
      cCum: { labels, datasets: [
        { label: 'Traditional kitchen', data: cum.map((c) => c[0]), borderColor: TRAD, backgroundColor: 'rgba(220,38,38,.10)', fill: true, pointRadius: 0 },
        { label: 'WasteWise', data: cum.map((c) => c[1]), borderColor: WWC, backgroundColor: 'rgba(27,122,78,.15)', fill: true, pointRadius: 0 }] },
      cErr: { labels: weeks.map((w) => 'Week ' + w.week), datasets: [
        { label: 'Traditional kitchen', data: weeks.map((w) => w.tradErrorPct), backgroundColor: TRAD, borderRadius: 4 },
        { label: 'WasteWise', data: weeks.map((w) => w.wwErrorPct), backgroundColor: WWC, borderRadius: 4 }] },
    };
    const yTitle = { cWaste: 'kg wasted', cPlates: 'plates per day', cCum: 'kg wasted (total)', cErr: '% error' };
    Object.keys(data).forEach((id) => {
      if (charts[id]) {
        charts[id].data = data[id];
        charts[id].$shade = shade;
        charts[id].update('none');
        return;
      }
      charts[id] = new Chart($(id), {
        type: id === 'cWaste' || id === 'cErr' ? 'bar' : 'line',
        data: data[id],
        options: {
          animation: false,
          interaction: { mode: 'index', intersect: false },
          plugins: { legend: { position: 'bottom', labels: { boxWidth: 12 } } },
          scales: { y: { beginAtZero: true, title: { display: true, text: yTitle[id] } }, x: { ticks: { maxRotation: 0, autoSkipPadding: 8 } } },
        },
        plugins: id === 'cErr' ? [] : [{
          id: 'dayShade',
          beforeDatasetsDraw(chart) {
            const s = chart.$shade || [];
            const { ctx, chartArea, scales: { x } } = chart;
            const w = (chartArea.right - chartArea.left) / Math.max(1, s.length);
            ctx.save();
            s.forEach((c, i) => { if (c !== 'transparent') { ctx.fillStyle = c; ctx.fillRect(x.getPixelForValue(i) - w / 2, chartArea.top, w, chartArea.bottom - chartArea.top); } });
            ctx.restore();
          },
        }],
      });
      charts[id].$shade = shade;
      charts[id].update('none');
    });
  }

  function stopReplay() {
    if (replayTimer) clearInterval(replayTimer);
    replayTimer = null;
    $('replayBtn').textContent = '▶ Replay day by day';
  }
  $('replayBtn').addEventListener('click', () => {
    if (replayTimer) { stopReplay(); shownDays = mess.days.length; drawMess(); return; }
    shownDays = 1;
    drawMess();
    $('replayBtn').textContent = '■ Stop replay';
    replayTimer = setInterval(() => {
      shownDays++;
      drawMess();
      if (shownDays >= mess.days.length) stopReplay();
    }, 450);
  });

  const messUI = renderSliders('messControls', messDefs, runMess);
  $('holidays').addEventListener('change', () => runMess(messUI.read()));
  $('seed').addEventListener('change', () => runMess(messUI.read()));
  $('resetMess').addEventListener('click', () => { $('holidays').value = D.holidays.join(', '); $('seed').value = D.seed; messUI.reset(); });
  $('dlMessCsv').addEventListener('click', () => download('wastewise-mess-simulation.csv', WWSim.messCsv(mess)));
  $('dlMessPng').addEventListener('click', () => {
    const names = { cWaste: 'daily-waste', cPlates: 'plates-vs-ate', cCum: 'cumulative-waste', cErr: 'forecast-error' };
    Object.keys(names).forEach((id, i) => setTimeout(() => savePng(charts[id], `wastewise-sim-${names[id]}.png`), i * 300));
  });
  runMess(messUI.read());

  // =====================================================================
  // 2. ENTRY GATE QUEUE
  // =====================================================================
  const Q = WWSim.QUEUE_DEFAULTS;
  const queueDefs = [
    { key: 'arrivals', label: 'Students arriving for lunch', min: 100, max: 1200, step: 20, value: Q.arrivals },
    { key: 'spreadMin', label: 'How bunched up the rush is', min: 3, max: 20, value: Q.spreadMin, show: (v) => `±${v} min`, hint: 'Smaller = more students at the same time.' },
    { key: 'lanes', label: 'Gates open', min: 1, max: 4, value: Q.lanes },
    { key: 'faceSec', label: 'Face scan time', min: 10, max: 60, step: 5, value: Q.faceSec * 10, scale: 10, show: (v) => (v / 10).toFixed(1) + ' s' },
    { key: 'faceFailPct', label: 'Face scans that fail', min: 0, max: 15, value: Q.faceFailPct, show: pct, hint: 'Failed scans take a 15 s manual check.' },
    { key: 'couponSec', label: 'Paper coupon / register time', min: 3, max: 15, value: Q.couponSec, show: (v) => v + ' s' },
  ];
  const START_MIN = 12 * 60 + 30; // lunch opens 12:30
  const clock = (sec) => { const m = START_MIN + Math.floor(sec / 60); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
  const mmss = (s) => (s >= 60 ? `${Math.floor(s / 60)} min ${String(Math.round(s % 60)).padStart(2, '0')} s` : `${Math.round(s)} s`);

  let queue = null, qChart = null, qT = 0, qPlaying = false, qLast = 0, qEnd = 1;

  function runQueue(values) {
    queue = WWSim.runQueue(values);
    const f = queue.face, c = queue.coupon;
    qEnd = Math.max(...f.people.map((p) => p.end), ...c.people.map((p) => p.end), queue.params.windowMin * 60);
    const row = (label, fv, cv, better) => `<tr><td>${label}</td><td class="text-end" style="color:${TRAD}">${cv}</td><td class="text-end text-ww fw-bold">${fv}</td><td class="small-muted">${better}</td></tr>`;
    const savedSec = c.avgWaitSec - f.avgWaitSec;
    const over1 = (res) => res.people.filter((p) => p.wait > 60).length;
    $('queueKpis').innerHTML =
      kpi('Average wait, face scan', `<span class="text-ww">${mmss(f.avgWaitSec)}</span>`, `vs <b style="color:${TRAD}">${mmss(c.avgWaitSec)}</b> with paper coupons`, 'kpi-hero') +
      kpi('Longest line', `${f.maxQueue} vs ${c.maxQueue}`, 'students waiting at the worst moment (face scan vs coupons)') +
      kpi('Gate capacity', `${fmt(f.capacityPerMin, 1)}/min`, `vs ${fmt(c.capacityPerMin, 1)}/min with coupons. Peak demand ≈ ${fmt(queue.arrivalsPerMinPeak, 1)}/min`) +
      `<div class="col-12"><div class="card p-3"><div class="table-responsive"><table class="table table-sm mb-0 small"><thead><tr><th></th><th class="text-end">Paper coupons</th><th class="text-end">Face scan</th><th></th></tr></thead><tbody>
        ${row('Average wait', mmss(f.avgWaitSec), mmss(c.avgWaitSec), savedSec > 0 ? `${mmss(savedSec)} saved per student` : '')}
        ${row('95% of students wait less than', mmss(f.p95WaitSec), mmss(c.p95WaitSec), '')}
        ${row('Longest single wait', mmss(f.maxWaitSec), mmss(c.maxWaitSec), '')}
        ${row('Students who waited over 1 minute', fmt(over1(f)), fmt(over1(c)), `out of ${fmt(queue.params.arrivals)}`)}
      </tbody></table></div></div></div>`;

    const labels = f.timeline.map((p) => clock(p.t));
    const ds = [
      { label: 'Paper coupons', data: c.timeline.map((p) => p.q), borderColor: TRAD, backgroundColor: 'rgba(220,38,38,.10)', fill: true, pointRadius: 0, tension: 0.25 },
      { label: 'Face scan (WasteWise)', data: f.timeline.map((p) => p.q), borderColor: WWC, backgroundColor: 'rgba(27,122,78,.18)', fill: true, pointRadius: 0, tension: 0.25 },
    ];
    if (qChart) { qChart.data.labels = labels; qChart.data.datasets = ds; qChart.update('none'); }
    else {
      qChart = new Chart($('cQueue'), {
        type: 'line', data: { labels, datasets: ds },
        options: { animation: false, interaction: { mode: 'index', intersect: false }, plugins: { legend: { position: 'bottom', labels: { boxWidth: 12 } } },
          scales: { y: { beginAtZero: true, title: { display: true, text: 'students in line' } }, x: { ticks: { maxRotation: 0, autoSkipPadding: 12 } } } },
        plugins: [{ id: 'nowLine', afterDatasetsDraw(chart) {
          const { ctx, chartArea, scales: { x } } = chart;
          const px = chartArea.left + (chartArea.right - chartArea.left) * Math.min(1, qT / ((labels.length - 1) * 30 || 1));
          if (qT <= 0) return;
          ctx.save(); ctx.strokeStyle = '#64748b'; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(px, chartArea.top); ctx.lineTo(px, chartArea.bottom); ctx.stroke(); ctx.restore();
        } }],
      });
    }
    qT = Math.min(qT, qEnd);
    drawGate();
  }

  // ---------- gate animation ----------
  const cv = $('qCanvas');
  function drawGate() {
    const dpr = window.devicePixelRatio || 1;
    const W = cv.clientWidth, H = 300;
    if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    cv.style.height = H + 'px';
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const css = getComputedStyle(document.body);
    const fg = css.getPropertyValue('--bs-body-color').trim() || '#111';
    const muted = css.getPropertyValue('--bs-secondary-color').trim() || '#666';
    ctx.clearRect(0, 0, W, H);
    const lanes = queue.params.lanes;
    const panel = (res, y0, title, color) => {
      const h = 135;
      let waiting = 0, served = 0, arrived = 0;
      const busy = Array(lanes).fill(false);
      res.people.forEach((p) => {
        if (p.arr <= qT) arrived++;
        if (p.arr <= qT && p.start > qT) waiting++;
        if (p.start <= qT && p.end > qT) busy[p.lane] = true;
        if (p.end <= qT) served++;
      });
      ctx.fillStyle = fg; ctx.font = '600 14px system-ui, sans-serif'; ctx.textAlign = 'left';
      ctx.fillText(title, 8, y0 + 16);
      ctx.fillStyle = muted; ctx.font = '12px system-ui, sans-serif';
      ctx.fillText(`${waiting} waiting · ${served} inside the mess`, 8, y0 + 33);
      // gates on the right
      const gateX = W - 150, gateW = 54, gateH = Math.min(26, (h - 50) / lanes - 4);
      for (let i = 0; i < lanes; i++) {
        const gy = y0 + 44 + i * (gateH + 4);
        ctx.fillStyle = busy[i] ? color : 'rgba(148,163,184,.35)';
        ctx.beginPath(); ctx.roundRect(gateX, gy, gateW, gateH, 6); ctx.fill();
        ctx.fillStyle = busy[i] ? '#fff' : muted; ctx.font = '600 11px system-ui, sans-serif'; ctx.textAlign = 'center';
        ctx.fillText(`Gate ${i + 1}`, gateX + gateW / 2, gy + gateH / 2 + 4);
      }
      // the line: dots flowing towards the gates, wrapping into rows
      const r = 4.5, gap = 11, perRow = Math.max(5, Math.floor((gateX - 30) / gap)), maxRows = Math.floor((h - 50) / gap);
      const shown = Math.min(waiting, perRow * maxRows);
      ctx.fillStyle = color;
      for (let k = 0; k < shown; k++) {
        const row = Math.floor(k / perRow), col = k % perRow;
        ctx.beginPath(); ctx.arc(gateX - 16 - col * gap, y0 + 50 + row * gap, r, 0, Math.PI * 2); ctx.fill();
      }
      if (waiting > shown) { ctx.fillStyle = fg; ctx.textAlign = 'left'; ctx.font = '600 12px system-ui, sans-serif'; ctx.fillText(`+${waiting - shown} more`, 8, y0 + h - 4); }
      // mess counter
      ctx.textAlign = 'center'; ctx.fillStyle = fg; ctx.font = '700 22px system-ui, sans-serif';
      ctx.fillText(String(served), W - 45, y0 + 70);
      ctx.fillStyle = muted; ctx.font = '11px system-ui, sans-serif'; ctx.fillText('eating', W - 45, y0 + 86);
      return arrived;
    };
    panel(queue.coupon, 4, 'Paper coupons / register', TRAD);
    ctx.strokeStyle = 'rgba(148,163,184,.4)'; ctx.beginPath(); ctx.moveTo(0, 150); ctx.lineTo(W, 150); ctx.stroke();
    panel(queue.face, 156, 'WasteWise face scan', WWC);
    $('qClock').textContent = `Lunch rush · ${clock(qT)}`;
    $('qScrub').value = Math.round(qT / qEnd * 100);
    if (qChart) qChart.draw();
  }
  function tick(ts) {
    if (!qPlaying) return;
    const dt = qLast ? (ts - qLast) / 1000 : 0;
    qLast = ts;
    qT = Math.min(qEnd, qT + dt * Number($('qSpeed').value));
    drawGate();
    if (qT >= qEnd) { qPlaying = false; $('qPlay').textContent = '↺ Replay'; return; }
    requestAnimationFrame(tick);
  }
  $('qPlay').addEventListener('click', () => {
    if (qPlaying) { qPlaying = false; $('qPlay').textContent = '▶ Play'; return; }
    if (qT >= qEnd) qT = 0;
    qPlaying = true; qLast = 0; $('qPlay').textContent = '❚❚ Pause';
    requestAnimationFrame(tick);
  });
  $('qScrub').addEventListener('input', (e) => { qT = Number(e.target.value) / 100 * qEnd; drawGate(); });
  window.addEventListener('resize', () => queue && drawGate());
  document.querySelector('[data-bs-target="#tabQueue"]').addEventListener('shown.bs.tab', () => { drawGate(); qChart && qChart.resize(); });

  const queueUI = renderSliders('queueControls', queueDefs, runQueue);
  $('resetQueue').addEventListener('click', () => queueUI.reset());
  $('dlQueueCsv').addEventListener('click', () => download('wastewise-gate-queue-simulation.csv', WWSim.queueCsv(queue)));
  $('dlQueuePng').addEventListener('click', () => savePng(qChart, 'wastewise-sim-gate-queue.png'));
  qT = 0;
  runQueue(queueUI.read());

  // =====================================================================
  // 3. ASSUMPTIONS TABLE
  // =====================================================================
  const A = [
    ['Share of students at each meal (weekday)', 'Breakfast 65%, Lunch 85%, Snacks 50%, Dinner 85%', 'Typical hostel pattern; replace with the mess register once data is logged'],
    ['Food per plate', 'Breakfast 0.30 kg, Lunch 0.45 kg, Snacks 0.15 kg, Dinner 0.45 kg', 'Typical Indian mess portions (assumption)'],
    ['Plate waste (food left on the plate)', `${D.plateWaste * 100}% of each plate`, 'Assumption; same for both kitchens so it does not favour WasteWise'],
    ['Weekend attendance drop', `${D.weekendDrop * 100}%`, 'Assumption; the report notes turnout falls on weekends, holidays and breaks'],
    ['Holiday attendance drop', `${D.holidayDrop * 100}%`, 'Assumption'],
    ['Traditional kitchen', `Usual turnout + ${D.traditionalMargin * 100}% margin, ${D.traditionalWeekendCut * 100}% less on weekends`, 'Models a kitchen that plans from experience, with no booking data'],
    ['WasteWise kitchen buffer', `${D.safetyBuffer * 100}% on top of the forecast`, 'Design choice to avoid running short'],
    ['Students who book but do not come', `${D.noShow * 100}%`, 'Assumption; learned from face-scan data as the simulation runs'],
    ['App users who forget to book', `${D.forgetToBook * 100}%`, 'Assumption; they are let in through manual check-in'],
    ['Cost per plate', `₹${D.costPerPlate}`, 'Ingredients + fuel + labour, typical hostel mess (assumption)'],
    ['CO₂e of producing food', `${D.embodiedCo2ePerKg} kg per kg`, 'FAO (2013) Food Wastage Footprint: about 3.3 Gt CO₂e for 1.3 Gt of food wasted'],
    ['CO₂e of food waste in landfill', `${D.landfillCo2ePerKg} kg per kg`, 'Same factor as the app’s Settings page (approximate methane emissions)'],
    ['Biogas yield', `${D.biogasM3PerKg} m³ per kg`, 'Same factor as the app’s Settings page (typical for food waste digesters)'],
    ['LPG replaced by biogas', `${D.lpgKgPerM3} kg LPG per m³`, 'Energy-content comparison, same as the public dashboard'],
    ['Face scan time', `${Q.faceSec} s per student, ${Q.faceFailPct}% fail → 15 s manual check`, 'Typical for face-recognition entry terminals (assumption)'],
    ['Paper coupon / register time', `${Q.couponSec} s per student`, 'Assumption: hand over coupon or sign register, staff checks'],
    ['Lunch rush', `${Q.arrivals} students, peak ${Q.peakMin} min after opening, spread ±${Q.spreadMin} min`, 'Assumption'],
    ['Global context', '1.05 billion tonnes wasted in 2022, 28% in food service', 'UNEP Food Waste Index Report 2024'],
  ];
  $('assumeRows').innerHTML = A.map((a) => `<tr><td>${a[0]}</td><td>${a[1]}</td><td class="small-muted">${a[2]}</td></tr>`).join('');
})();
