<p align="center"><img src="media/hero.svg" alt="Interleave Studio: one ticket, two checkouts. Replay the failing order against a fix." width="960"></p>

# Interleave Studio

**Find the execution order that breaks your code. Replay it against the fix.**

[**Open the live playground →**](https://mehdipanjwani7-glitch.github.io/interleave-studio/) · [Example offline report](https://mehdipanjwani7-glitch.github.io/interleave-studio/examples/checkout-report.html) · [Model API](#write-your-own-model) · [Limitations](#what-the-result-means)

A dependency-free JavaScript concurrency explorer with an interactive before/after timeline, a CLI, reproducible JSON traces, and standalone HTML reports. Make a race condition happen on purpose instead of hoping a timer reproduces it.

Two buyers see the last ticket. Both check out. The buggy model accepts two orders in **4 of its 6 possible execution orders**. The fixed model accepts at most one in all 6. The playground executes the step functions to calculate those results; the timeline shows the actual recorded states.

![The real playground comparing an overselling schedule before and after the fix](media/playground.jpg)

## Try it in 30 seconds

1. [Open the playground](https://mehdipanjwani7-glitch.github.io/interleave-studio/).
2. Click **Replay failure**. Watch both buyers receive the same ticket before the fix, while only one succeeds after it.
3. Choose a different execution order. Serial execution succeeds even before the fix: the order is the bug.
4. Export a replay or an offline report. No sign-in, API key, upload, or AI service.

Five executable examples cover inventory overselling, stale search responses, authentication after logout, lost increments, and out-of-order autosaves.

## Quick start

Requires **Node.js 22 or later**. There are no runtime packages to install.

```sh
git clone https://github.com/mehdipanjwani7-glitch/interleave-studio.git
cd interleave-studio
node bin/interleave.mjs demo checkout --compare
```

```text
Before: FAILURE · 4 failing / 6 checked · 6 possible
After: PASS · 0 failing / 6 checked · 6 possible
FIX HOLDS across all modeled schedules.
```

Keep the evidence:

```sh
node bin/interleave.mjs demo checkout --compare \
  --replay trace.json --html report.html --json result.json
node bin/interleave.mjs replay trace.json
```

Open `report.html` directly in your browser. It contains the recorded before/after states and a checkpoint slider, with no network dependencies. Existing output files are protected; use `--force` to replace them.

Run the playground locally:

```sh
npm run build
npm start
# http://127.0.0.1:4177
```

The package is not currently published on npm. Use the clone, a [release archive](https://github.com/mehdipanjwani7-glitch/interleave-studio/releases), or `npm link` from the clone.

## Write your own model

Create a **trusted local** `.mjs` file with a default export. A checkpoint is synchronous and atomic. Split an async operation into separate checkpoints at places where other work can interleave. State and actor-local variables must be JSON data.

```js
// counter.mjs
export default {
  id: 'my-counter',
  title: 'Two workers increment once',
  version: 1,
  create(variant) {
    return {
      state: { count: 0 },
      actors: ['A', 'B'].map(id => ({
        id,
        steps: [
          { id: 'read', run(state, local) { local.seen = state.count; } },
          { id: 'write', run(state, local) {
            state.count = variant === 'fixed' ? state.count + 1 : local.seen + 1;
          } },
        ],
      })),
    };
  },
  invariants: [{
    name: 'Both increments survive',
    when: 'complete',
    check: state => state.count === 2,
  }],
};
```

```sh
node bin/interleave.mjs check counter.mjs --compare --replay trace.json
node bin/interleave.mjs replay trace.json --model counter.mjs
```

[`examples/custom-counter.mjs`](examples/custom-counter.mjs) is a ready-to-run model. Optional actor/step `label` fields make reports easier to read. Optional invariant `message` describes a failure. Use `when: 'always'` to evaluate an invariant initially and after every checkpoint, or `'complete'` to check only the final state. Checks must be pure and return an explicit boolean. Exceptions and returned promises are errors, never passes.

`create()` must return fresh, deterministic state on every call. Keep functions deterministic: no clocks, random numbers, network requests, shared mutable closures, or environment-dependent behavior. Explicitly represent relevant inputs in the model. Both variants must begin in the same state and expose identical actors/checkpoints; put their behavioral difference inside the step functions.

### JavaScript API

```js
import { compare, explore, replay, makeReplay, verifyReplay } from './src/engine.mjs';
import model from './counter.mjs';

const result = compare(model, { maxSchedules: 10000, maxSteps: 32 });
const trace = replay(model, ['A', 'B', 'A', 'B']);
const artifact = makeReplay(model, trace);
verifyReplay(model, artifact); // Re-executes and checks recorded states + verdict.
```

`explore(model, { variant: 'fixed' })` checks one implementation. `modelOrders()` generates actor-id schedules and `scheduleCount()` returns their exact count as a BigInt. See [`src/engine.mjs`](src/engine.mjs) for the complete small API.

## What the result means

- **Failure:** an actual executed schedule violated a supplied invariant.
- **Pass:** every legal schedule in this finite checkpoint model was executed and all evaluated invariants held.
- **Inconclusive:** a budget, exception, invalid assertion, or incomplete search prevents a pass.
- **Verified model fix:** the buggy model fails, the fixed model passes exhaustively, and the same counterexample order succeeds after the fix.

The default search budget is 10,000 schedules and 32 checkpoints; maximum configurable limits are 100,000 schedules and 256 checkpoints. Models permit 1–16 actors, each with 1–64 checkpoints. State must be finite, acyclic plain JSON data. Interleaving spaces grow combinatorially: two 10-step actors already have 184,756 orders. A budget-limited clean run stays **inconclusive**.

**This checks your model and assertions. It does not automatically instrument your application, schedule real Promises, model the JavaScript memory model, test distributed systems, or prove production code correct.** Missing boundaries, actors, inputs, and invariants remain outside the result. Fairness, liveness, unbounded loops, network delivery, and weak memory require other approaches or explicit finite modeling.

A replay's fingerprint detects model changes; it is not a cryptographic signature. Replay verification also regenerates and compares recorded states and verdict. Browser import supports the five bundled models; custom JavaScript stays in your trusted local CLI. Reports and replay JSON may contain any sensitive data you put in model state: review them before sharing.

### CLI exit codes

| Code | Meaning |
| --- | --- |
| `0` | Exhaustive model pass, verified model fix, or an exactly matched replay |
| `1` | An observed invariant failure |
| `2` | Inconclusive, missing baseline failure, invalid model, or CLI error |

Matching a replay with a recorded failure returns 0 because reproduction succeeded; its printed verdict still says `failure`.

## When to use this (and related tools)

Use Interleave Studio to explain a specific race in a review, compare a finite fix, teach execution ordering, or attach reproducible evidence to a bug report. Use [fast-check's scheduler](https://fast-check.dev/docs/advanced/race-conditions/) when you want property-based tests that schedule real JavaScript asynchronous operations; it complements this explicit-model workbench. [Threadline](https://threadline-be-fast.vercel.app/) and [Concurrency Lab](https://geekychris.github.io/tools/concurrency-lab/) offer other visual concurrency learning tools. This project adds a shared browser/CLI model engine, paired implementation replay, and exportable state evidence.

## Development

```sh
npm test
npm run check
npm pack --dry-run
```

`web/` and `src/` are source; `docs/` is generated with `npm run build` for GitHub Pages. Commit generated changes with their source. Tests cover counterexamples, budgets, invalid models, replay tampering, assertion purity, CLI behavior, and report escaping. See [CONTRIBUTING.md](CONTRIBUTING.md) for focused ways to help.

## License

MIT © Muhammad Mehdi. No telemetry, third-party scripts, hosted model, or runtime dependencies.
