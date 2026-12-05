// Tests for the simulation engine (public/js/sim-engine.js). Run: npm test
const { test } = require('node:test');
const assert = require('node:assert');
const S = require('../public/js/sim-engine');

test('mess twin: same seed gives the same result', () => {
  const a = S.runMess({ seed: 42 });
  const b = S.runMess({ seed: 42 });
  assert.deepStrictEqual(a.trad, b.trad);
  assert.deepStrictEqual(a.ww, b.ww);
  assert.notDeepStrictEqual(S.runMess({ seed: 43 }).ww, a.ww);
});

test('mess twin: every plate is accounted for', () => {
  const r = S.runMess({ days: 14 });
  for (const d of r.days) for (const m of d.meals) for (const k of ['trad', 'ww']) {
    const s = m[k];
    assert.strictEqual(s.served + s.short, m.actual, 'everyone who came was fed');
    assert.ok(s.served <= s.prepared);
    assert.ok(s.leftoverKg >= 0 && s.wasteKg >= s.leftoverKg);
  }
  assert.strictEqual(r.days.length, 14);
  assert.strictEqual(r.days[5].type, 'weekend');
});

test('mess twin: WasteWise wastes less than the traditional kitchen with default settings', () => {
  const r = S.runMess();
  assert.ok(r.ww.wasteKg < r.trad.wasteKg);
  assert.ok(r.saved.wastePct > 20 && r.saved.wastePct < 80, `reduction ${r.saved.wastePct}% should be realistic`);
  assert.ok(r.saved.costRs > 0 && r.saved.co2eKg > 0 && r.ww.biogasM3 > 0);
  assert.strictEqual(r.trad.biogasM3, 0, 'traditional mess sends waste to landfill');
});

test('mess twin: more students on the app means less waste and fewer shortages', () => {
  const low = S.runMess({ adoption: 0.2 });
  const high = S.runMess({ adoption: 0.95 });
  assert.ok(high.ww.wasteKg < low.ww.wasteKg);
  assert.ok(high.ww.platesShort < low.ww.platesShort);
});

test('mess twin: holidays reduce attendance', () => {
  const r = S.runMess({ holidays: [3] });
  assert.strictEqual(r.days[2].type, 'holiday');
  assert.ok(r.days[2].actual < r.days[1].actual * 0.7);
});

test('mess twin: CSV export is labelled as simulated', () => {
  const csv = S.messCsv(S.runMess({ days: 7 }));
  assert.match(csv, /^# SIMULATED DATA/);
  assert.strictEqual(csv.trim().split('\n').length, 2 + 7 * 4);
});

test('gate queue: face scan beats paper coupons and every student gets in', () => {
  const q = S.runQueue();
  for (const k of ['face', 'coupon']) {
    assert.strictEqual(q[k].people.length, q.params.arrivals);
    assert.ok(q[k].people.every((p) => p.start >= p.arr && p.end > p.start));
  }
  assert.ok(q.face.avgWaitSec < q.coupon.avgWaitSec);
  assert.ok(q.face.maxQueue < q.coupon.maxQueue);
});

test('gate queue: opening more gates shortens the wait', () => {
  const one = S.runQueue({ lanes: 1 });
  const three = S.runQueue({ lanes: 3 });
  assert.ok(three.coupon.avgWaitSec < one.coupon.avgWaitSec);
  assert.match(S.queueCsv(one), /^# SIMULATED DATA/);
});
