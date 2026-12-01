import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compare } from '../src/engine.mjs';
import { checkout } from '../src/scenarios.mjs';
import { renderReport } from '../src/report.mjs';
const cli = fileURLToPath(new URL('../bin/interleave.mjs', import.meta.url));
const run = (...args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });

test('CLI exposes failures, complete fixes, and incomplete searches as distinct exit codes', () => {
  assert.equal(run('demo','checkout').status, 1);
  assert.equal(run('demo','checkout','--compare').status, 0);
  assert.equal(run('demo','checkout','--variant','fixed','--max-schedules','1').status, 2);
  assert.equal(run('demo','checkout','--compare','--max-steps','1').status, 2);
  assert.equal(run('demo','checkout','--surprise').status, 2);
  const custom = fileURLToPath(new URL('../examples/custom-counter.mjs', import.meta.url));
  assert.equal(run('check',custom,'--compare').status, 0);
});

test('CLI artifacts reproduce states, reject tampering and protect existing files', () => {
  const folder = mkdtempSync(join(tmpdir(), 'interleave-'));
  try {
    const replay = join(folder,'trace.json'), report = join(folder,'report.html'), result = join(folder,'result.json');
    assert.equal(run('demo','checkout','--compare','--replay',replay,'--html',report).status, 0);
    assert.equal(run('replay',replay).status, 0);
    assert.equal(run('replay',replay,'--html',result).status, 2);
    assert.equal(existsSync(result), false);
    assert.equal(run('demo','checkout','--compare','--json',result,'--html',report).status, 2);
    assert.equal(existsSync(result), false);
    const artifact = JSON.parse(readFileSync(replay));
    artifact.expected.final.stock = 999;
    writeFileSync(replay,JSON.stringify(artifact));
    assert.equal(run('replay',replay).status, 2);
    assert.equal(run('demo','checkout','--compare','--replay',replay,'--force').status, 0);
    assert.equal(run('replay',replay).status, 0);
  } finally { rmSync(folder,{recursive:true,force:true}); }
});

test('offline report escapes untrusted text and data without losing recorded content', () => {
  const attack = '</script><script>alert("oops")</script><img src=x onerror=alert(1)>';
  const result = compare(checkout);
  result.sameSchedule.before.initial.note = attack;
  const html = renderReport({ ...checkout, title:attack, lesson:attack }, result);
  assert.equal(html.includes(attack),false);
  const payload = html.match(/<script id="report-data" type="application\/json">([\s\S]*?)<\/script>/)[1];
  assert.equal(JSON.parse(payload).result.sameSchedule.before.initial.note, attack);
  assert.equal((html.match(/<script[ >]/g)||[]).length,2);
  assert.equal(html.includes('https://'), false);
});
