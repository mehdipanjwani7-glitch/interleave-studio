import { compare, replay, modelOrders, makeReplay, verifyReplay, fingerprint } from './lib/engine.mjs';
import { scenarios, getScenario } from './lib/scenarios.mjs';
import { escapeHTML as h, renderReport } from './lib/report.mjs';

const $ = id => document.getElementById(id);
const labels = { checkout: 'Last-ticket checkout', search: 'Out-of-order search', logout: 'Stale auth response', counter: 'Lost increment', autosave: 'Overwritten autosave' };
let scenario, comparison, order, traces, position = 0, timer = null;

function notice(message, error = false) { $('notice').textContent = message; $('notice').classList.toggle('error', error); }
function stop() { if (timer) clearInterval(timer); timer = null; $('play').textContent = '▶ Play'; }
function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = name;
  document.body.append(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function selectCase(id, suppliedOrder = null) {
  stop(); scenario = getScenario(id); comparison = compare(scenario); position = 0;
  if (!comparison.verifiedFix) throw new Error('This built-in example failed its model checks.');
  order = suppliedOrder || comparison.before.witness.schedule;
  traces = { before: replay(scenario, order), after: replay(scenario, order, { variant: 'fixed' }) };
  $('cases').innerHTML = scenarios.map(s => `<button type="button" class="case-button${s.id === id ? ' selected' : ''}" data-case="${s.id}" aria-pressed="${s.id === id}"><strong>${h(labels[s.id])}</strong><small>${h(s.category)}</small></button>`).join('');
  $('category').textContent = scenario.category.toUpperCase(); $('case-title').textContent = scenario.title; $('case-subtitle').textContent = scenario.subtitle;
  $('coverage').textContent = `${comparison.before.checked} / ${comparison.before.totalSchedules} orders explored`;
  $('before-result').textContent = `${comparison.before.failed} failing orders`;
  $('after-result').textContent = `0 / ${comparison.after.checked} failing`;
  $('lesson').textContent = scenario.lesson;
  const actors = scenario.create('buggy').actors, names = new Map(actors.map(a => [a.id, a.label || a.id]));
  const orders = [...modelOrders(scenario)];
  $('order').innerHTML = orders.map((o, i) => `<option value="${i}">${h(o.map(a => names.get(a)).join(' → '))}</option>`).join('');
  const selectedIndex = orders.findIndex(o => JSON.stringify(o) === JSON.stringify(order));
  if (selectedIndex < 0) throw new Error('Replay order is not valid for this example.');
  $('order').value = selectedIndex;
  $('scrubber').max = order.length;
  draw(); notice(''); $('share-fallback').hidden = true;
}

function stateView(state) {
  if (scenario.id === 'checkout') {
    return `<div class="ticket"><div class="ticket-name">NIGHT SHIFT<strong>One ticket.</strong>ONE SEAT. NO EXTRAS.</div><div class="ticket-stock"><strong>${state.stock}</strong><small>AVAILABLE</small></div></div>${['Ada', 'Lin'].map((name, i) => {
      const accepted = state.orders.includes(name), declined = state.declined.includes(name);
      return `<div class="buyer-row"><div class="buyer-person"><span class="avatar${i ? ' second' : ''}">${name[0]}</span>${name}</div><span class="buyer-status ${accepted ? 'accepted' : declined ? 'declined' : ''}">${accepted ? '✓ CONFIRMED' : declined ? 'SOLD OUT' : 'WAITING'}</span></div>`;
    }).join('')}`;
  }
  if (scenario.id === 'search') return `<div class="search-box"><span>⌕</span>${h(state.query)}</div><div class="search-result"><small>RESULTS FOR</small>${state.displayed ? `<h4>“${h(state.displayed)}”</h4><p class="muted search-help">${state.displayed === state.query ? 'The latest query is on screen.' : 'An older query is on screen.'}</p>` : '<p class="placeholder">Waiting for a response…</p>'}</div>`;
  if (scenario.id === 'logout') return `<div class="status-window"><div class="window-top">APP / ${h(state.route.replace('/', ''))}</div><div class="session-state">${state.signedIn ? 'Welcome back.' : 'You’re signed out.'}<p>SESSION ${state.signedIn ? 'ACTIVE' : 'CLOSED'} · GENERATION ${state.generation}</p></div></div><p class="placeholder">${state.loggedOut ? 'Logout has been requested.' : 'Authentication check is pending.'}</p>`;
  if (scenario.id === 'counter') return `<div class="big-count">${state.count}</div><div class="counter-caption">SHARED COUNTER</div><p class="counter-caption">${state.completed.length} / 2 increments completed</p>`;
  return `<div class="draft"><div class="draft-head">SAVED DOCUMENT · REVISION ${state.revision}</div><div class="draft-body">${h(state.stored || 'Waiting for a save…')}</div></div>`;
}

function draw() {
  $('scrubber').value = position;
  for (const variant of ['before', 'after']) {
    const trace = traces[variant], event = trace.events[position - 1], state = event?.state || trace.initial;
    $(variant + '-view').innerHTML = stateView(state);
    const failed = trace.failure && trace.failure.index <= position;
    const complete = position === trace.events.length;
    const status = $(variant + '-check'); status.className = 'invariant-status';
    if (failed) { status.textContent = '× ' + trace.failure.message; status.classList.add('failed'); }
    else if (complete) { status.textContent = '✓ ' + scenario.invariants[0].name; status.classList.add('passed'); }
    else status.textContent = '— ' + scenario.invariants[0].name;
  }
  $('step-count').textContent = `${position} / ${order.length}`;
  $('previous').disabled = position === 0; $('reset').disabled = position === 0; $('next').disabled = position === order.length;
  const model = scenario.create('buggy');
  $('timeline').innerHTML = model.actors.map(actor => `<div class="lane"><div class="lane-name">${h(actor.label || actor.id)}</div><div class="lane-track">${traces.before.events.map((event, i) => event.actor === actor.id ? `<button type="button" class="checkpoint${i + 1 === position ? ' current' : i + 1 > position ? ' future' : ''}" data-position="${i + 1}" aria-label="Step ${i + 1}: ${h(event.actorLabel)}, ${h(event.label)}"${i + 1 === position ? ' aria-current="step"' : ''}>${h(event.label)}</button>` : '<span class="checkpoint blank" aria-hidden="true"></span>').join('')}</div></div>`).join('');
  const event = traces.before.events[position - 1];
  $('step-number').textContent = event ? `STEP ${position}` : 'START';
  $('event-description').textContent = event ? `${event.actorLabel} · ${event.label}` : 'Both implementations start with the same state. Press Play or choose a checkpoint.';
  if (position === order.length) stop();
}

function play() {
  if (timer) { stop(); return; }
  if (position === order.length) position = 0;
  $('play').textContent = 'Ⅱ Pause'; draw();
  timer = setInterval(() => { position = Math.min(order.length, position + 1); draw(); }, 850);
}

$('cases').addEventListener('click', event => {
  const button = event.target.closest('[data-case]'); if (button) selectCase(button.dataset.case);
});
$('find').onclick = () => { stop(); selectCase(scenario.id); position = 0; draw(); play(); };
$('play').onclick = play;
$('reset').onclick = () => { stop(); position = 0; draw(); };
$('previous').onclick = () => { stop(); position = Math.max(0, position - 1); draw(); };
$('next').onclick = () => { stop(); position = Math.min(order.length, position + 1); draw(); };
$('scrubber').addEventListener('input', event => { stop(); position = Number(event.target.value); draw(); });
$('timeline').addEventListener('click', event => { const button = event.target.closest('[data-position]'); if (button) { stop(); position = Number(button.dataset.position); draw(); } });
$('order').addEventListener('change', event => {
  const selected = [...modelOrders(scenario)][Number(event.target.value)];
  stop(); order = selected; position = 0;
  traces = { before: replay(scenario, order), after: replay(scenario, order, { variant: 'fixed' }) }; draw();
});
$('export').onclick = () => { download(`${scenario.id}-replay.json`, JSON.stringify(makeReplay(scenario, traces.before), null, 2), 'application/json'); notice('Replay exported. It includes recorded model states and can be verified again.'); };
$('report').onclick = () => { const selected = { ...comparison, sameSchedule: traces }; download(`${scenario.id}-report.html`, renderReport(scenario, selected), 'text/html'); notice('Offline report exported. It needs no server and makes no network requests.'); };
$('share').onclick = async () => {
  const url = new URL(location.href); url.hash = new URLSearchParams({ case: scenario.id, order: order.join('.'), model: fingerprint(scenario) }).toString();
  try { await navigator.clipboard.writeText(url.href); notice('Replay link copied. It contains this example and operation order, not private data.'); }
  catch { $('share-fallback').hidden = false; $('share-fallback').value = url.href; $('share-fallback').focus(); $('share-fallback').select(); notice('Copy the replay link from the field below.'); }
};
$('import').onclick = () => $('replay-file').click();
$('replay-file').addEventListener('change', async event => {
  const file = event.target.files[0]; if (!file) return;
  try {
    if (file.size > 5_000_000) throw new Error('Replay exceeds 5 MB.');
    const record = JSON.parse(await file.text()), candidate = getScenario(record.scenarioId);
    const checked = verifyReplay(candidate, record);
    selectCase(candidate.id, checked.schedule); position = checked.events.length; draw();
    notice(`Verified ${record.variant} replay: every recorded state and the ${checked.verdict} verdict match.`);
  } catch (error) { notice(`Could not open replay: ${error.message} Custom scenarios can be replayed with the CLI.`, true); }
  finally { event.target.value = ''; }
});

function showCode(variant) {
  stop(); $('dialog-title').textContent = variant === 'fixed' ? 'The fixed pattern' : 'The failing pattern';
  $('dialog-description').textContent = 'This is a simplified pattern. The executable model uses synchronous checkpoints to make the asynchronous boundary explicit.';
  $('dialog-code').textContent = variant === 'fixed' ? scenario.afterCode : scenario.beforeCode;
  $('code-dialog').showModal();
}
document.querySelectorAll('[data-code]').forEach(button => button.onclick = () => showCode(button.dataset.code));
$('close-dialog').onclick = () => $('code-dialog').close();
$('model-help').onclick = () => {
  stop(); $('dialog-title').textContent = 'Bring a small model of your code.';
  $('dialog-description').textContent = 'Use the CLI with a trusted local module. Each run function is one atomic checkpoint; the engine explores their interleavings. This does not automatically instrument an application.';
  $('dialog-code').textContent = `export default {\n  id: 'my-counter',\n  create(variant) {\n    return { state: { count: 0 }, actors: ['A', 'B'].map(id => ({\n      id, steps: [\n        { id: 'read', run(s, local) { local.n = s.count; } },\n        { id: 'write', run(s, local) {\n          s.count = variant === 'fixed' ? s.count + 1 : local.n + 1;\n        } }\n      ]\n    })) };\n  },\n  invariants: [{ name: 'Both increments survive', when: 'complete',\n    check: s => s.count === 2 }]\n};\n\n// node bin/interleave.mjs check my-model.mjs --compare`;
  $('code-dialog').showModal();
};
document.addEventListener('keydown', event => {
  if ($('code-dialog').open || ['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName)) return;
  if (event.key === 'ArrowRight') { event.preventDefault(); $('next').click(); }
  if (event.key === 'ArrowLeft') { event.preventDefault(); $('previous').click(); }
});

try {
  const params = new URLSearchParams(location.hash.slice(1)), id = params.get('case') || 'checkout';
  const candidate = getScenario(id), requestedOrder = params.get('order')?.split('.') || null;
  if (params.has('model') && params.get('model') !== fingerprint(candidate)) throw new Error('This replay link was created for a different model version.');
  selectCase(id, requestedOrder);
} catch (error) { selectCase('checkout'); notice(`Replay link was not loaded: ${error.message}`, true); }
