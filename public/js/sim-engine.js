// WasteWise simulation engine.
// Pure functions, no DOM: runs in the browser (window.WWSim) and in Node (require) for tests.
// Every number here is SIMULATED from the assumptions below, not measured mess data.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WWSim = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------- seeded random numbers (same seed => same result every run) ----------
  function rng(seed) {
    let a = (seed >>> 0) || 1;
    const next = () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const normal = () => {
      let u = 0, v = 0;
      while (u === 0) u = next();
      while (v === 0) v = next();
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    };
    // binomial: exact for small n, normal approximation for large n
    const binomial = (n, p) => {
      n = Math.max(0, Math.round(n));
      p = Math.min(1, Math.max(0, p));
      if (n === 0 || p === 0) return 0;
      if (p === 1) return n;
      if (n < 40) { let k = 0; for (let i = 0; i < n; i++) if (next() < p) k++; return k; }
      const k = Math.round(n * p + Math.sqrt(n * p * (1 - p)) * normal());
      return Math.min(n, Math.max(0, k));
    };
    return { next, normal, binomial };
  }

  const MEALS = [
    { key: 'breakfast', label: 'Breakfast', base: 0.65, kg: 0.30 },
    { key: 'lunch', label: 'Lunch', base: 0.85, kg: 0.45 },
    { key: 'snacks', label: 'Snacks', base: 0.50, kg: 0.15 },
    { key: 'dinner', label: 'Dinner', base: 0.85, kg: 0.45 },
  ];
  const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  const DEFAULTS = {
    seed: 2025,
    students: 500,            // hostel strength
    days: 30,                 // length of the run; day 1 is a Monday
    adoption: 0.85,           // share of students who use WasteWise to book
    noShow: 0.08,             // share of bookings where the student does not turn up
    forgetToBook: 0.03,       // share of app users who eat without booking (walk-in)
    weekendDrop: 0.35,        // attendance drop on Saturday and Sunday
    holidayDrop: 0.60,        // attendance drop on holiday / break days
    holidays: [10, 24],       // day numbers that are holidays
    traditionalMargin: 0.10,  // traditional kitchen cooks the usual weekday turnout of each meal + this margin
    traditionalWeekendCut: 0.15, // ...and from experience cooks this much less on weekends (it has no data for holidays)
    safetyBuffer: 0.05,       // WasteWise kitchen adds this extra on top of its forecast
    portionScale: 1,          // multiplies the kg per plate of every meal
    plateWaste: 0.12,         // share of each served plate left uneaten (same in both scenarios)
    costPerPlate: 40,         // ₹ per plate: ingredients + fuel + labour
    toBiogas: 1,              // share of WasteWise food waste sent to the biogas digester
    // conversion factors (same defaults as the app's Settings page)
    embodiedCo2ePerKg: 2.5,   // kg CO2e emitted to produce 1 kg of food (FAO 2013: 3.3 Gt CO2e / 1.3 Gt wasted)
    landfillCo2ePerKg: 1.9,   // kg CO2e from 1 kg of food waste in landfill (methane)
    biogasM3PerKg: 0.1,       // m³ biogas per kg food waste digested
    lpgKgPerM3: 0.43,         // kg LPG replaced per m³ of biogas
  };

  const r1 = (x) => Math.round(x * 10) / 10;
  const r2 = (x) => Math.round(x * 100) / 100;

  // ---------- 1. Mess digital twin ----------
  function runMess(opts) {
    const o = Object.assign({}, DEFAULTS, opts || {});
    const R = rng(o.seed);
    const N = Math.round(o.students);
    const Na = Math.round(N * o.adoption);   // app users
    const Nn = N - Na;                       // students not on the app
    const holidays = new Set((o.holidays || []).map(Number));

    // what the WasteWise kitchen has learned so far (starts from a rough guess, improves every meal)
    const learnedNoShow = MEALS.map(() => 0.10);
    const learnedRatio = MEALS.map((m) => ({ weekday: 0.8, weekend: 0.6, holiday: 0.4 }));
    const ALPHA = 0.3;

    const days = [];
    for (let d = 1; d <= o.days; d++) {
      const dow = (d - 1) % 7;
      const type = holidays.has(d) ? 'holiday' : dow >= 5 ? 'weekend' : 'weekday';
      const factor = type === 'holiday' ? 1 - o.holidayDrop : type === 'weekend' ? 1 - o.weekendDrop : 1;
      const day = { day: d, weekday: WEEKDAYS[dow], type, meals: [] };

      MEALS.forEach((m, i) => {
        const kg = m.kg * o.portionScale;
        const p = Math.min(0.99, Math.max(0.01, m.base * factor * (1 + 0.04 * R.normal())));
        // who actually eats
        const adoptersEat = R.binomial(Na, p);
        const othersEat = R.binomial(Nn, p);
        const actual = adoptersEat + othersEat;
        // bookings made the evening before
        const bookedAndEat = R.binomial(adoptersEat, 1 - o.forgetToBook);
        const q = p < 1 ? Math.min(1, (o.noShow * p) / ((1 - o.noShow) * (1 - p))) : 0;
        const bookedNoShow = R.binomial(Na - adoptersEat, q);
        const booked = bookedAndEat + bookedNoShow;

        // traditional kitchen: usual turnout + a margin, a fixed cut on weekends, no booking data
        const tradPrepared = Math.round(N * m.base * (1 + o.traditionalMargin) * (type === 'weekend' ? 1 - o.traditionalWeekendCut : 1));
        // WasteWise kitchen: bookings minus expected no-shows, plus a forecast for non-users, plus a small buffer
        const forecast = booked * (1 - learnedNoShow[i]) + Nn * learnedRatio[i][type] + Na * o.forgetToBook * p;
        const wwPrepared = Math.round(forecast * (1 + o.safetyBuffer));

        const scenario = (prepared) => {
          const served = Math.min(prepared, actual);
          const short = Math.max(0, actual - prepared); // cooked in a hurry / served from reserve
          const leftoverKg = (prepared - served) * kg;
          const plateKg = actual * kg * o.plateWaste;
          return { prepared, served, short, leftoverKg, plateKg, wasteKg: leftoverKg + plateKg };
        };
        const trad = scenario(tradPrepared);
        const ww = scenario(wwPrepared);

        day.meals.push({ meal: m.key, label: m.label, actual, booked, noShows: bookedNoShow, walkIns: actual - bookedAndEat, trad, ww,
          forecastErrorPct: actual ? Math.abs(wwPrepared - actual) / actual * 100 : 0 });

        // the face scanner tells the kitchen who really came: update what it has learned
        if (booked > 0) learnedNoShow[i] = (1 - ALPHA) * learnedNoShow[i] + ALPHA * (bookedNoShow / booked);
        if (Nn > 0) learnedRatio[i][type] = (1 - ALPHA) * learnedRatio[i][type] + ALPHA * (othersEat / Nn);
      });

      const sum = (sel) => day.meals.reduce((s, x) => s + sel(x), 0);
      day.actual = sum((x) => x.actual);
      day.booked = sum((x) => x.booked);
      day.trad = { prepared: sum((x) => x.trad.prepared), wasteKg: r1(sum((x) => x.trad.wasteKg)), leftoverKg: r1(sum((x) => x.trad.leftoverKg)), short: sum((x) => x.trad.short) };
      day.ww = { prepared: sum((x) => x.ww.prepared), wasteKg: r1(sum((x) => x.ww.wasteKg)), leftoverKg: r1(sum((x) => x.ww.leftoverKg)), short: sum((x) => x.ww.short) };
      day.forecastErrorPct = r1(day.actual ? Math.abs(day.ww.prepared - day.actual) / day.actual * 100 : 0);
      day.tradErrorPct = r1(day.actual ? Math.abs(day.trad.prepared - day.actual) / day.actual * 100 : 0);
      days.push(day);
    }

    // ---------- totals ----------
    const tot = (sel) => days.reduce((s, d) => s + sel(d), 0);
    const plates = tot((d) => d.actual);
    const plateKgAvg = MEALS.reduce((s, m) => s + m.kg, 0) / MEALS.length * o.portionScale;
    const summarize = (key, biogasShare) => {
      const wasteKg = tot((d) => d[key].wasteKg);
      const leftoverKg = tot((d) => d[key].leftoverKg);
      const toDigester = wasteKg * biogasShare;
      const landfillKg = wasteKg - toDigester;
      const biogasM3 = toDigester * o.biogasM3PerKg;
      return {
        wasteKg: r1(wasteKg),
        leftoverKg: r1(leftoverKg),
        gPerPlate: plates ? Math.round(wasteKg * 1000 / plates) : 0,
        costRs: Math.round(wasteKg / plateKgAvg * o.costPerPlate),
        co2eKg: Math.round(wasteKg * o.embodiedCo2ePerKg + landfillKg * o.landfillCo2ePerKg),
        biogasM3: r1(biogasM3),
        lpgKg: r1(biogasM3 * o.lpgKgPerM3),
        platesShort: tot((d) => d[key].short),
        prepared: tot((d) => d[key].prepared),
      };
    };
    const trad = summarize('trad', 0);           // traditional mess: everything goes to landfill
    const ww = summarize('ww', o.toBiogas);
    const pct = (a, b) => (a ? r1((a - b) / a * 100) : 0);

    // forecast error week by week (shows the kitchen learning)
    const weekly = [];
    for (let w = 0; w * 7 < days.length; w++) {
      const slice = days.slice(w * 7, w * 7 + 7);
      weekly.push({ week: w + 1, wwErrorPct: r1(slice.reduce((s, d) => s + d.forecastErrorPct, 0) / slice.length), tradErrorPct: r1(slice.reduce((s, d) => s + d.tradErrorPct, 0) / slice.length) });
    }

    return {
      params: o,
      days,
      weekly,
      plates,
      trad,
      ww,
      saved: {
        wasteKg: r1(trad.wasteKg - ww.wasteKg),
        wastePct: pct(trad.wasteKg, ww.wasteKg),
        costRs: trad.costRs - ww.costRs,
        co2eKg: trad.co2eKg - ww.co2eKg,
        co2ePct: pct(trad.co2eKg, ww.co2eKg),
      },
      meetsSdg123: pct(trad.wasteKg, ww.wasteKg) >= 50,
    };
  }

  // ---------- 2. Entry gate queue ----------
  const QUEUE_DEFAULTS = {
    seed: 7,
    arrivals: 420,       // students arriving for the meal
    windowMin: 60,       // length of the meal window in minutes
    peakMin: 15,         // minute of the rush peak
    spreadMin: 8,        // how spread out arrivals are (minutes)
    lanes: 2,            // gates / scanners working in parallel
    faceSec: 2.5,        // average face-scan time per student (s)
    faceFailPct: 3,      // % of scans that fail and fall back to manual check
    fallbackSec: 15,     // time for a manual check after a failed scan (s)
    couponSec: 8,        // average time to collect and check a paper coupon / register (s)
  };

  function runQueue(opts) {
    const o = Object.assign({}, QUEUE_DEFAULTS, opts || {});
    const R = rng(o.seed);
    const W = o.windowMin * 60;
    // arrival times: a rush around the peak, clipped to the meal window
    const arrivals = [];
    for (let i = 0; i < o.arrivals; i++) {
      let t;
      do { t = (o.peakMin + o.spreadMin * R.normal()) * 60; } while (t < 0 || t > W);
      arrivals.push(t);
    }
    arrivals.sort((a, b) => a - b);
    // random factors shared by both methods so the comparison is fair
    const svcRand = arrivals.map(() => R.next());
    const failRand = arrivals.map(() => R.next());

    const service = (mean, u) => mean * (0.6 + 0.4 * -Math.log(Math.max(1e-9, 1 - u))); // average = mean

    function simulate(method) {
      const free = Array(Math.max(1, Math.round(o.lanes))).fill(0);
      const people = arrivals.map((arr, i) => {
        let s;
        if (method === 'face') {
          s = service(o.faceSec, svcRand[i]);
          if (failRand[i] * 100 < o.faceFailPct) s += o.fallbackSec;
        } else s = service(o.couponSec, svcRand[i]);
        let lane = 0;
        for (let k = 1; k < free.length; k++) if (free[k] < free[lane]) lane = k;
        const start = Math.max(arr, free[lane]);
        const end = start + s;
        free[lane] = end;
        return { arr, start, end, lane, wait: start - arr };
      });
      const waits = people.map((p) => p.wait).sort((a, b) => a - b);
      const lastEnd = Math.max(...people.map((p) => p.end));
      // queue length sampled every 30 s
      const step = 30, timeline = [];
      let maxQ = 0;
      for (let t = 0; t <= Math.max(W, lastEnd) + step; t += step) {
        const q = people.reduce((n, p) => n + (p.arr <= t && p.start > t ? 1 : 0), 0);
        maxQ = Math.max(maxQ, q);
        timeline.push({ t, q });
      }
      const avg = waits.reduce((s, w) => s + w, 0) / (waits.length || 1);
      return {
        method,
        people,
        timeline,
        avgWaitSec: Math.round(avg),
        p95WaitSec: Math.round(waits[Math.floor(waits.length * 0.95)] || 0),
        maxWaitSec: Math.round(waits[waits.length - 1] || 0),
        maxQueue: maxQ,
        clearMin: r1(lastEnd / 60),
        perMinute: r1(o.arrivals / Math.max(1, lastEnd / 60)),
        capacityPerMin: r1(60 * free.length / (method === 'face' ? o.faceSec + o.faceFailPct / 100 * o.fallbackSec : o.couponSec)),
      };
    }

    const face = simulate('face');
    const coupon = simulate('coupon');
    return { params: o, face, coupon, arrivalsPerMinPeak: r1(o.arrivals / (o.spreadMin * Math.sqrt(2 * Math.PI))) };
  }

  // ---------- CSV helpers ----------
  function messCsv(res) {
    const head = ['day', 'weekday', 'day_type', 'meal', 'students_ate', 'bookings', 'no_shows', 'walk_ins',
      'traditional_prepared', 'traditional_waste_kg', 'wastewise_prepared', 'wastewise_waste_kg', 'wastewise_short_plates'];
    const rows = [head.join(',')];
    res.days.forEach((d) => d.meals.forEach((m) => rows.push([d.day, d.weekday, d.type, m.meal, m.actual, m.booked, m.noShows, m.walkIns,
      m.trad.prepared, r2(m.trad.wasteKg), m.ww.prepared, r2(m.ww.wasteKg), m.ww.short].join(','))));
    return '# SIMULATED DATA - WasteWise mess digital twin (not measured)\n' + rows.join('\n') + '\n';
  }
  function queueCsv(res) {
    const rows = ['# SIMULATED DATA - WasteWise entry gate queue (not measured)', 'metric,face_scan,paper_coupon'];
    [['avg_wait_sec', 'avgWaitSec'], ['p95_wait_sec', 'p95WaitSec'], ['max_wait_sec', 'maxWaitSec'], ['max_queue_length', 'maxQueue'],
      ['minutes_to_clear', 'clearMin'], ['students_per_min', 'perMinute'], ['capacity_per_min', 'capacityPerMin']]
      .forEach(([n, k]) => rows.push(`${n},${res.face[k]},${res.coupon[k]}`));
    rows.push('', 'minute,queue_face,queue_coupon');
    const n = Math.max(res.face.timeline.length, res.coupon.timeline.length);
    for (let i = 0; i < n; i++) {
      const f = res.face.timeline[i], c = res.coupon.timeline[i];
      rows.push(`${r1(((f || c).t) / 60)},${f ? f.q : 0},${c ? c.q : 0}`);
    }
    return rows.join('\n') + '\n';
  }

  return { MEALS, DEFAULTS, QUEUE_DEFAULTS, runMess, runQueue, messCsv, queueCsv, rng };
});
