#!/usr/bin/env node
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { explore, compare, makeReplay, verifyReplay, ModelError } from '../src/engine.mjs';
import { getScenario, scenarios } from '../src/scenarios.mjs';
import { renderReport } from '../src/report.mjs';

const help = `Interleave Studio 0.1.0 — find the order that breaks your code.

  interleave list
  interleave demo checkout --compare [--html report.html] [--json result.json]
  interleave check ./scenario.mjs [--variant buggy|fixed] [--compare]
  interleave replay ./replay.json [--model ./scenario.mjs]

Options:
  --max-schedules N   Search budget (default 10000; clean bounded runs are inconclusive)
  --max-steps N       Maximum modeled steps (default 32)
  --replay FILE       Export the observed counterexample as replay JSON
  --html FILE         Write a standalone offline HTML report
  --json FILE         Write machine-readable exploration/comparison results
  --force             Replace an existing output file

Exit codes: 0 = exhaustive model pass / verified model fix / matched replay;
1 = observed invariant failure; 2 = inconclusive, missing baseline failure, or error.
Custom model modules execute trusted local JavaScript; they are not sandboxed.
`;

function options(args) {
  const result = {}, values = new Set(['--max-schedules', '--max-steps', '--html', '--json', '--replay', '--model', '--variant']);
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (key === '--compare' || key === '--force') { result[key.slice(2)] = true; continue; }
    if (!values.has(key)) throw new ModelError(`Unknown option: ${key}. Use --help.`);
    if (args[i + 1] === undefined || args[i + 1].startsWith('--')) throw new ModelError(`${key} needs a value.`);
    if (Object.hasOwn(result, key.slice(2))) throw new ModelError(`Duplicate option: ${key}.`);
    result[key.slice(2)] = args[++i];
  }
  const paths = ['json', 'html', 'replay'].filter(k => result[k]).map(k => resolve(result[k]));
  if (new Set(paths).size !== paths.length) throw new ModelError('Output paths must be different.');
  if (result.variant && !['buggy', 'fixed'].includes(result.variant)) throw new ModelError('--variant must be buggy or fixed.');
  if (result.compare && result.variant) throw new ModelError('Use --compare or --variant, not both.');
  return result;
}

async function model(file) {
  const imported = await import(pathToFileURL(resolve(file)).href);
  if (!imported.default) throw new ModelError('Your model module must have a default scenario export.');
  return imported.default;
}

async function output(file, contents, force) {
  await mkdir(dirname(resolve(file)), { recursive: true });
  await writeFile(file, contents, { flag: force ? 'w' : 'wx' });
  console.log(`  wrote ${file}`);
}

async function main() {
  const [command, target, ...args] = process.argv.slice(2);
  if (!command || ['--help', '-h', 'help'].includes(command)) { console.log(help); return 0; }
  if (command === '--version') { console.log('0.1.0'); return 0; }
  if (command === 'list') { for (const s of scenarios) console.log(`${s.id.padEnd(12)} ${s.title}`); return 0; }
  if (!['demo', 'check', 'replay'].includes(command) || !target || target.startsWith('--')) throw new ModelError('Choose demo, check, or replay and supply its target. Use --help.');
  const flags = options(args);
  let scenario, result;
  if (command !== 'replay' && flags.model) throw new ModelError('--model is only supported by replay.');
  if (command === 'replay') {
    if (Object.keys(flags).some(key => key !== 'model')) throw new ModelError('replay supports only --model.');
    if ((await stat(target)).size > 5_000_000) throw new ModelError('Replay file exceeds the 5 MB limit.');
    const record = JSON.parse(await readFile(target, 'utf8'));
    scenario = flags.model ? await model(flags.model) : getScenario(record.scenarioId);
    const trace = verifyReplay(scenario, record);
    console.log(`MATCHED REPLAY · ${scenario.title || scenario.id}\n  ${trace.events.length} checkpoints; recorded verdict: ${trace.verdict}`);
    return 0;
  }
  scenario = command === 'demo' ? getScenario(target) : await model(target);
  const budget = {};
  if (flags['max-schedules']) budget.maxSchedules = Number(flags['max-schedules']);
  if (flags['max-steps']) budget.maxSteps = Number(flags['max-steps']);
  result = flags.compare ? compare(scenario, budget) : explore(scenario, { ...budget, variant: flags.variant || 'buggy' });
  console.log(`\nINTERLEAVE · ${scenario.title || scenario.id}`);
  const print = (r, label) => {
    console.log(`  ${label}: ${r.verdict.toUpperCase()} · ${r.failed} failing / ${r.checked} checked · ${r.totalSchedules} possible`);
    if (!r.exhaustive) console.log(`  Search incomplete: ${r.limit || r.errors[0]?.message || 'not all invariant evaluations completed'}`);
  };
  if (flags.compare) { print(result.before, 'Before'); print(result.after, 'After'); console.log(`  ${result.verifiedFix ? 'FIX HOLDS across all modeled schedules.' : 'FIX NOT VERIFIED.'}`); }
  else print(result, result.variant);
  const failing = result.before?.witness || result.witness;
  if (failing) console.log(`  Counterexample: ${failing.schedule.join(' → ')}\n  ${failing.failure.message}`);
  console.log('  Scope: supplied checkpoint model and invariants, not uninstrumented production code.');
  const exports = [flags.json, flags.html, flags.replay].filter(Boolean);
  if (!flags.force) for (const file of exports) {
    try { await stat(file); } catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    throw new ModelError(`Output already exists: ${file}. Use --force to replace it.`);
  }
  if (flags.replay && !(failing || result.after?.example || result.example)) throw new ModelError('No completed execution is available to export.');
  if (flags.json) await output(flags.json, JSON.stringify(result, null, 2) + '\n', flags.force);
  if (flags.html) await output(flags.html, renderReport(scenario, result), flags.force);
  if (flags.replay) {
    const trace = failing || result.after?.example || result.example;
    if (!trace) throw new ModelError('No completed execution is available to export.');
    await output(flags.replay, JSON.stringify(makeReplay(scenario, trace), null, 2) + '\n', flags.force);
  }
  if (flags.compare) return result.verifiedFix ? 0 : result.after.verdict === 'failure' ? 1 : 2;
  return result.verdict === 'pass' ? 0 : result.verdict === 'failure' ? 1 : 2;
}

try { process.exitCode = await main(); }
catch (error) { console.error(`interleave: ${error.message}`); process.exitCode = 2; }
