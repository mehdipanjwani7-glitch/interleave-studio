import test from 'node:test';
import assert from 'node:assert/strict';
import { explore, compare, replay, makeReplay, verifyReplay, scheduleCount, ModelError, stableJSON } from '../src/engine.mjs';
import { scenarios, checkout, search, logout, counter } from '../src/scenarios.mjs';

test('multinomial schedule counts include only orders preserving each actor', () => {
  assert.equal(scheduleCount([2, 2]), 6n);
  assert.equal(scheduleCount([2, 2, 2]), 90n);
  assert.equal(scheduleCount([0, 3]), 1n);
  assert.equal(scheduleCount([1, 1, 1, 1]), 24n);
});

for (const scenario of scenarios) {
  test(`${scenario.id}: a real counterexample and a clean exhaustive fixed model`, () => {
    const result = compare(scenario);
    assert.equal(result.before.verdict, 'failure');
    assert.ok(result.before.failed > 0);
    assert.equal(result.after.verdict, 'pass');
    assert.equal(result.after.failed, 0);
    assert.equal(result.after.exhaustive, true);
    assert.equal(result.before.checked, result.after.checked);
    assert.deepEqual(result.sameSchedule.before.schedule, result.sameSchedule.after.schedule);
    assert.equal(result.sameSchedule.before.verdict, 'failure');
    assert.equal(result.sameSchedule.after.verdict, 'pass');
    assert.equal(result.verifiedFix, true);
  });
}

test('checkout exposes overselling and accepts exactly one order after the fix', () => {
  const order = ['ada', 'lin', 'ada', 'lin'];
  assert.equal(replay(checkout, order).final.orders.length, 2);
  assert.equal(replay(checkout, order, { variant: 'fixed' }).final.orders.length, 1);
  const report = explore(checkout);
  assert.equal(report.checked, 6);
  assert.equal(report.failed, 4);
  assert.equal(report.passed, 2);
});

test('stale response and logout counterexamples preserve the exact operation order', () => {
  assert.equal(replay(search, ['new', 'old']).final.displayed, 'co');
  assert.equal(replay(search, ['new', 'old'], { variant: 'fixed' }).final.displayed, 'coffee');
  assert.equal(replay(logout, ['logout', 'auth']).final.signedIn, true);
  assert.equal(replay(logout, ['logout', 'auth'], { variant: 'fixed' }).final.signedIn, false);
});

test('one explored clean schedule cannot become a proof of safety', () => {
  const report = explore(checkout, { variant: 'fixed', maxSchedules: 1 });
  assert.equal(report.checked, 1);
  assert.equal(report.exhaustive, false);
  assert.equal(report.verdict, 'inconclusive');
  assert.match(report.limit, /Stopped/);
  assert.equal(compare(checkout, { maxSchedules: 1 }).verifiedFix, false);
});

test('a counterexample is useful even when the rest of the space was not explored', () => {
  const report = explore(search, { maxSchedules: 2 });
  assert.equal(report.verdict, 'failure');
  assert.equal(report.exhaustive, true);
});

test('a step budget does not quietly skip work and return green', () => {
  const report = explore(checkout, { maxSteps: 2 });
  assert.equal(report.checked, 0);
  assert.equal(report.verdict, 'inconclusive');
  assert.equal(report.exhaustive, false);
});

test('bad limits and invalid schedules fail explicitly', () => {
  for (const value of [0, -1, 1.5, NaN, Infinity, '10']) assert.throws(() => explore(checkout, { maxSchedules: value }), ModelError);
  assert.throws(() => replay(checkout, ['unknown']), /Unknown actor/);
  assert.throws(() => replay(checkout, ['ada']), /incomplete/);
  assert.throws(() => replay(checkout, ['ada', 'ada', 'ada', 'lin']), /Too many/);
  assert.equal(replay(checkout, ['ada'], { allowPrefix: true }).verdict, 'partial');
});

test('replays verify states, not only the label on the artifact', () => {
  const trace = explore(checkout).witness;
  const record = makeReplay(checkout, trace);
  assert.deepEqual(verifyReplay(checkout, record), trace);
  const tampered = structuredClone(record);
  tampered.expected.final.stock = 123;
  assert.throws(() => verifyReplay(checkout, tampered), /did not reproduce/);
  const stale = structuredClone(record);
  stale.fingerprint = 'old';
  assert.throws(() => verifyReplay(checkout, stale), /model changed/);
  assert.throws(() => verifyReplay(search, record), /supported replay/);
});

test('fresh state is created for every replay', () => {
  const a = replay(counter, ['A', 'B', 'A', 'B']);
  a.final.count = 99;
  assert.equal(replay(counter, ['A', 'B', 'A', 'B']).final.count, 1);
});

test('exceptions and async steps cannot produce a verified fixed model', () => {
  const broken = { ...checkout, create(variant) {
    const model = checkout.create(variant);
    if (variant === 'fixed') model.actors[0].steps[0].run = () => { throw new Error('broken setup'); };
    return model;
  } };
  const result = compare(broken);
  assert.equal(result.after.verdict, 'inconclusive');
  assert.equal(result.verifiedFix, false);
  assert.match(result.after.errors[0].message, /broken setup/);
  const asyncStep = { ...checkout, create(v) { const m = checkout.create(v); m.actors[0].steps[0].run = () => Promise.resolve(); return m; } };
  assert.match(explore(asyncStep).errors[0].message, /returned a promise/);
});

test('invariants must be explicit boolean assertions', () => {
  assert.throws(() => explore({ ...checkout, invariants: [] }), /at least one/);
  const noReturn = { ...checkout, invariants: [{ name: 'empty', when: 'complete', check() {} }] };
  assert.equal(explore(noReturn).verdict, 'inconclusive');
  const promise = { ...checkout, invariants: [{ name: 'async', when: 'complete', check: () => Promise.resolve(true) }] };
  assert.equal(explore(promise).verdict, 'inconclusive');
});

test('incompatible checkpoint shapes cannot be called the same schedule', () => {
  const changed = { ...checkout, create(v) { const m = checkout.create(v); if (v === 'fixed') m.actors[0].steps.pop(); return m; } };
  assert.throws(() => compare(changed), /identical actor/);
});

test('non-JSON state is rejected instead of being silently altered in exported traces', () => {
  for (const invalid of [NaN, undefined, new Date(), { value: () => 1 }]) {
    assert.throws(() => explore({ ...checkout, create(v) { const m = checkout.create(v); m.state.bad = invalid; return m; } }), ModelError);
  }
});

test('stable JSON ignores object property insertion order', () => {
  assert.equal(stableJSON({ b: 1, a: [2] }), stableJSON({ a: [2], b: 1 }));
});

test('impure assertions and reused state remain inconclusive', () => {
  const impure = { ...counter, invariants: [{name:'mutates', when:'complete', check(s) { s.count++; return true; }}] };
  assert.equal(explore(impure).verdict, 'inconclusive');
  assert.match(explore(impure).errors[0].message, /modified/);
  const state = { count: 0 };
  const reused = { ...counter, create(v) { const m = counter.create(v); m.state = state; return m; } };
  assert.equal(explore(reused).verdict, 'inconclusive');
});

test('different initial states cannot be compared and zero executions never verify a fix', () => {
  const changed = { ...counter, create(v) { const m = counter.create(v); if(v === 'fixed') m.state.count = 2; return m; } };
  assert.throws(() => compare(changed), /same initial state/);
  assert.equal(compare(counter, { maxSteps: 1 }).verifiedFix, false);
});
