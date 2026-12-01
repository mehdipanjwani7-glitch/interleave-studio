/** A finite, synchronous checkpoint model checker. No timers, AI, or randomness. */
export class ModelError extends Error {
  constructor(message) { super(message); this.name = 'ModelError'; }
}

function integer(value, name, max) {
  if (!Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new ModelError(`${name} must be an integer from 1 to ${max}.`);
  }
  return value;
}

function jsonValue(value, seen = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number' && Number.isFinite(value)) return;
  if (typeof value !== 'object' || seen.has(value)) throw new ModelError('State must be finite, acyclic JSON data.');
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype) {
    throw new ModelError('State may contain only plain objects, arrays, and JSON primitives.');
  }
  seen.add(value);
  for (const item of Object.values(value)) jsonValue(item, seen);
  if (Array.isArray(value) && Object.keys(value).length !== value.length) throw new ModelError('Sparse arrays are not supported.');
  seen.delete(value);
}

function snapshot(value) { jsonValue(value); return structuredClone(value); }
export function stableJSON(value) {
  if (Array.isArray(value)) return `[${value.map(stableJSON).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableJSON(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function instantiate(scenario, variant) {
  if (!scenario || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(scenario.id || '') || typeof scenario.create !== 'function') {
    throw new ModelError('A scenario needs a slug id and a synchronous create(variant) function.');
  }
  if (!Array.isArray(scenario.invariants) || !scenario.invariants.length) throw new ModelError('Define at least one invariant.');
  for (const inv of scenario.invariants) {
    if (!inv.name || typeof inv.check !== 'function' || !['always', 'complete'].includes(inv.when)) {
      throw new ModelError('Each invariant needs a name, when: "always" or "complete", and a check function.');
    }
  }
  const model = scenario.create(variant);
  if (!model || !Array.isArray(model.actors) || !model.actors.length || model.actors.length > 16) {
    throw new ModelError('A model needs 1–16 actors.');
  }
  snapshot(model.state);
  const ids = new Set();
  for (const actor of model.actors) {
    if (!/^[a-zA-Z0-9_-]{1,40}$/.test(actor.id || '') || ids.has(actor.id)) throw new ModelError('Actor ids must be unique simple strings.');
    ids.add(actor.id);
    if (!Array.isArray(actor.steps) || !actor.steps.length || actor.steps.length > 64) throw new ModelError('Each actor needs 1–64 steps.');
    const stepIds = new Set();
    for (const step of actor.steps) {
      if (typeof step.run !== 'function' || typeof step.id !== 'string' || !step.id || stepIds.has(step.id)) throw new ModelError('Steps need unique ids and synchronous run(state, local) functions.');
      stepIds.add(step.id);
    }
  }
  return model;
}

function shape(model) { return model.actors.map(a => ({ id: a.id, steps: a.steps.map(s => s.id) })); }

/** A change detector, not a cryptographic signature or security boundary. */
export function fingerprint(scenario, variant = 'buggy') {
  const model = instantiate(scenario, variant);
  const text = stableJSON({ id: scenario.id, version: scenario.version || 1, variant,
    initial: model.state, shape: shape(model), create: String(scenario.create),
    operations: model.actors.map(a => a.steps.map(s => String(s.run))),
    checks: scenario.invariants.map(i => [i.name, i.when, String(i.check)]) });
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function scheduleCount(counts) {
  let count = 1n, used = 0n;
  for (const n of counts) {
    if (!Number.isSafeInteger(n) || n < 0) throw new ModelError('Step counts must be nonnegative integers.');
    for (let i = 1n; i <= BigInt(n); i++) count = count * (used + i) / i;
    used += BigInt(n);
  }
  return count;
}

function* schedules(actors, remaining, prefix = []) {
  if (remaining.every(n => n === 0)) { yield [...prefix]; return; }
  for (let i = 0; i < actors.length; i++) {
    if (!remaining[i]) continue;
    remaining[i]--; prefix.push(actors[i].id);
    yield* schedules(actors, remaining, prefix);
    prefix.pop(); remaining[i]++;
  }
}

export function* modelOrders(scenario, { variant = 'buggy', limit = 100 } = {}) {
  integer(limit, 'limit', 100000);
  const model = instantiate(scenario, variant);
  const counts = model.actors.map(a => a.steps.length);
  if (counts.reduce((a, b) => a + b, 0) > 256) throw new ModelError('Order enumeration is limited to 256 checkpoints.');
  let seen = 0;
  for (const order of schedules(model.actors, counts)) {
    if (seen++ >= limit) return;
    yield order;
  }
}

/** Replay an explicit order. Steps execute actual supplied functions, atomically. */
export function replay(scenario, schedule, { variant = 'buggy', allowPrefix = false } = {}) {
  const model = instantiate(scenario, variant);
  if (!Array.isArray(schedule) || schedule.length > 1024) throw new ModelError('Schedule must be an array of at most 1024 actor ids.');
  const actors = new Map(model.actors.map(a => [a.id, { ...a, cursor: 0, local: {} }]));
  const expected = new Map(model.actors.map(a => [a.id, 0]));
  for (const id of schedule) {
    if (!expected.has(id)) throw new ModelError(`Unknown actor in schedule: ${String(id)}.`);
    expected.set(id, expected.get(id) + 1);
    if (expected.get(id) > actors.get(id).steps.length) throw new ModelError(`Too many steps for ${id}.`);
  }
  if (!allowPrefix && model.actors.some(a => expected.get(a.id) !== a.steps.length)) throw new ModelError('Schedule is incomplete.');
  let evaluations = 0, firstFailure = null;
  const check = (complete, index) => scenario.invariants.filter(i => i.when === 'always' || complete).map(inv => {
    const before = stableJSON(snapshot(model.state));
    const pass = inv.check(model.state);
    if (typeof pass !== 'boolean') throw new ModelError(`Invariant "${inv.name}" must return a boolean, not a promise or an implicit value.`);
    if (stableJSON(snapshot(model.state)) !== before) throw new ModelError(`Invariant "${inv.name}" modified the state. Checks must be pure.`);
    evaluations++;
    if (!pass && firstFailure === null) firstFailure = { index, invariant: inv.name, message: inv.message || inv.name };
    return { name: inv.name, pass };
  });
  const initialChecks = check(false, 0);
  const initial = snapshot(model.state);
  const events = [];
  for (const id of schedule) {
    const actor = actors.get(id), step = actor.steps[actor.cursor];
    const result = step.run(model.state, actor.local);
    if (result && typeof result.then === 'function') throw new ModelError(`Step "${step.id}" returned a promise. Model async boundaries as separate synchronous checkpoints.`);
    actor.cursor++;
    const complete = [...actors.values()].every(a => a.cursor === a.steps.length);
    const checks = check(complete, events.length + 1);
    events.push({ index: events.length + 1, actor: id, actorLabel: actor.label || id,
      step: step.id, label: step.label || step.id, state: snapshot(model.state), checks });
  }
  const complete = [...actors.values()].every(a => a.cursor === a.steps.length);
  return { schemaVersion: 1, scenarioId: scenario.id, variant, schedule: [...schedule], initial, initialChecks,
    events, final: snapshot(model.state), complete, evaluations, failure: firstFailure,
    verdict: firstFailure ? 'failure' : complete && evaluations ? 'pass' : 'partial' };
}

/** Exhaustively enumerate within explicit limits. Bounded clean runs are inconclusive. */
export function explore(scenario, options = {}) {
  const variant = options.variant || 'buggy';
  const maxSchedules = integer(options.maxSchedules ?? 10000, 'maxSchedules', 100000);
  const maxSteps = integer(options.maxSteps ?? 32, 'maxSteps', 256);
  const model = instantiate(scenario, variant), counts = model.actors.map(a => a.steps.length);
  const expectedInitial = stableJSON(snapshot(model.state));
  const total = scheduleCount(counts), steps = counts.reduce((a, b) => a + b, 0);
  const summary = { schemaVersion: 1, scenarioId: scenario.id, title: scenario.title || scenario.id, variant,
    fingerprint: fingerprint(scenario, variant), totalSchedules: String(total), checked: 0, passed: 0, failed: 0,
    evaluations: 0, exhaustive: false, verdict: 'inconclusive', limit: null, errors: [], witness: null, example: null };
  if (steps > maxSteps) { summary.limit = `Model has ${steps} steps; maxSteps is ${maxSteps}.`; return summary; }
  for (const order of schedules(model.actors, [...counts])) {
    if (summary.checked >= maxSchedules) { summary.limit = `Stopped at ${maxSchedules} schedules.`; break; }
    try {
      const trace = replay(scenario, order, { variant });
      if (stableJSON(trace.initial) !== expectedInitial) throw new ModelError('create() did not provide the same fresh initial state for every schedule.');
      if (!summary.example) summary.example = trace;
      summary.checked++;
      summary.evaluations += trace.evaluations;
      if (trace.verdict === 'failure') {
        summary.failed++;
        if (!summary.witness || trace.failure.index < summary.witness.failure.index) summary.witness = trace;
      } else if (trace.verdict === 'pass') summary.passed++;
    } catch (error) {
      summary.errors.push({ schedule: order, message: error.message });
      break;
    }
  }
  summary.exhaustive = BigInt(summary.checked) === total && !summary.errors.length;
  summary.verdict = summary.witness ? 'failure' : summary.exhaustive && summary.evaluations && summary.passed === summary.checked ? 'pass' : 'inconclusive';
  return summary;
}

/** Both variants must expose the same actors and checkpoints for a fair comparison. */
export function compare(scenario, options = {}) {
  const beforeModel = instantiate(scenario, 'buggy'), afterModel = instantiate(scenario, 'fixed');
  if (stableJSON(shape(beforeModel)) !== stableJSON(shape(afterModel))) throw new ModelError('Comparison requires identical actor ids and checkpoint ids/order in both variants.');
  if (stableJSON(beforeModel.state) !== stableJSON(afterModel.state)) throw new ModelError('Comparison requires the same initial state in both variants.');
  const before = explore(scenario, { ...options, variant: 'buggy' });
  const after = explore(scenario, { ...options, variant: 'fixed' });
  const order = before.witness?.schedule || before.example?.schedule;
  let sameSchedule = null, comparisonError = null;
  if (order) {
    try { sameSchedule = { before: replay(scenario, order, { variant: 'buggy' }), after: replay(scenario, order, { variant: 'fixed' }) }; }
    catch (error) { comparisonError = error.message; }
  }
  return { schemaVersion: 1, scenarioId: scenario.id, before, after,
    sameSchedule, comparisonError,
    verifiedFix: Boolean(before.verdict === 'failure' && after.verdict === 'pass' && after.exhaustive && sameSchedule?.before.verdict === 'failure' && sameSchedule?.after.verdict === 'pass') };
}

export function makeReplay(scenario, trace) {
  if (trace.scenarioId !== scenario.id) throw new ModelError('Trace belongs to a different scenario.');
  return { kind: 'interleave-replay', schemaVersion: 1, scenarioId: scenario.id,
    fingerprint: fingerprint(scenario, trace.variant), variant: trace.variant, schedule: trace.schedule,
    expected: { initial: trace.initial, events: trace.events, final: trace.final, failure: trace.failure, verdict: trace.verdict } };
}

export function verifyReplay(scenario, record) {
  if (record?.kind !== 'interleave-replay' || record.schemaVersion !== 1 || record.scenarioId !== scenario.id || !['buggy', 'fixed'].includes(record.variant)) throw new ModelError('Not a supported replay for this scenario.');
  if (record.fingerprint !== fingerprint(scenario, record.variant)) throw new ModelError('The model changed since this replay was exported.');
  const trace = replay(scenario, record.schedule, { variant: record.variant });
  const actual = { initial: trace.initial, events: trace.events, final: trace.final, failure: trace.failure, verdict: trace.verdict };
  if (stableJSON(actual) !== stableJSON(record.expected)) throw new ModelError('Replay did not reproduce the recorded states and verdict.');
  return trace;
}
