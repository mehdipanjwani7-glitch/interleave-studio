const operation = (id, label, run) => ({ id, label, run });

export const checkout = {
  id: 'checkout', version: 1, title: 'One ticket. Two successful checkouts.',
  category: 'Inventory', subtitle: 'Both buyers saw the last ticket. Both got it.',
  description: 'Two buyers read one remaining ticket before either commits. A cached availability check lets both orders through.',
  lesson: 'Availability must be checked at the same atomic checkpoint as the reservation. A real database needs the equivalent transaction or conditional write.',
  beforeCode: 'const available = stock;\nawait paymentReady();\nif (available > 0) {\n  stock = available - 1;\n  orders.push(buyer);\n}',
  afterCode: 'await paymentReady();\n// One modeled atomic checkpoint:\nif (stock > 0) {\n  stock -= 1;\n  orders.push(buyer);\n}',
  create(variant) {
    return { state: { stock: 1, orders: [], declined: [] }, actors: ['Ada', 'Lin'].map(name => ({
      id: name.toLowerCase(), label: name,
      steps: [
        operation('read', 'Read availability', (s, local) => { local.available = s.stock; }),
        operation('reserve', 'Reserve ticket', (s, local) => {
          const available = variant === 'fixed' ? s.stock : local.available;
          if (available > 0) { s.stock = available - 1; s.orders.push(name); }
          else s.declined.push(name);
        }),
      ],
    })) };
  },
  invariants: [{ name: 'Tickets cannot be created', when: 'always', message: 'Two orders were accepted for one ticket.', check: s => s.stock >= 0 && s.stock + s.orders.length === 1 }],
};

export const search = {
  id: 'search', version: 1, title: 'The old search wins the race.',
  category: 'Search', subtitle: 'You typed “coffee”. The page shows “co”.',
  description: 'Two requests are already in flight: “co” followed by “coffee”. Only the response order changes.',
  lesson: 'Carry the request identity to completion and accept a response only when it is still current.',
  beforeCode: 'const results = await search(query);\nsetResults(results);',
  afterCode: 'const request = currentRequest;\nconst results = await search(query);\nif (request === currentRequest) {\n  setResults(results);\n}',
  create(variant) {
    return { state: { query: 'coffee', currentRequest: 2, displayed: '', pending: ['co', 'coffee'] }, actors: [
      { id: 'old', label: '“co” response', steps: [operation('resolve', 'Older response arrives', s => {
        s.pending = s.pending.filter(q => q !== 'co');
        if (variant !== 'fixed' || s.currentRequest === 1) s.displayed = 'co';
      })] },
      { id: 'new', label: '“coffee” response', steps: [operation('resolve', 'Latest response arrives', s => {
        s.pending = s.pending.filter(q => q !== 'coffee');
        if (variant !== 'fixed' || s.currentRequest === 2) s.displayed = 'coffee';
      })] },
    ] };
  },
  invariants: [{ name: 'The latest query owns the results', when: 'complete', message: 'The page displays results for an older query.', check: s => s.displayed === s.query }],
};

export const logout = {
  id: 'logout', version: 1, title: 'Signed out. Then signed back in.',
  category: 'Authentication', subtitle: 'An old authentication result arrives after logout.',
  description: 'An authentication request started at generation 0. A logout and that response are both ready to run.',
  lesson: 'Tie asynchronous work to a generation or cancellation scope. A stale completion must not revive the old session.',
  beforeCode: 'await checkAuthentication();\nroute = "/dashboard";\nsignedIn = true;',
  afterCode: 'const generation = sessionGeneration;\nawait checkAuthentication();\nif (generation === sessionGeneration) {\n  route = "/dashboard";\n  signedIn = true;\n}',
  create(variant) {
    return { state: { generation: 0, loggedOut: false, signedIn: false, route: '/login' }, actors: [
      { id: 'auth', label: 'Auth response', steps: [operation('complete', 'Authentication completes', s => {
        if (variant !== 'fixed' || s.generation === 0) { s.signedIn = true; s.route = '/dashboard'; }
      })] },
      { id: 'logout', label: 'Logout', steps: [operation('revoke', 'Revoke the session', s => {
        s.generation++; s.loggedOut = true; s.signedIn = false; s.route = '/login';
      })] },
    ] };
  },
  invariants: [{ name: 'Logout stays in effect', when: 'always', message: 'A stale auth result revived the logged-out session.', check: s => !s.loggedOut || (!s.signedIn && s.route === '/login') }],
};

export const counter = {
  id: 'counter', version: 1, title: 'Two increments. One disappears.',
  category: 'Shared state', subtitle: 'The classic lost update, made visible.',
  description: 'Two workers each increment a counter once. Reading and writing are separate checkpoints.',
  lesson: 'Use an atomic update at the shared-state boundary. A local read followed by a write is not an atomic increment.',
  beforeCode: 'const previous = count;\nawait checkpoint();\ncount = previous + 1;',
  afterCode: 'await checkpoint();\n// One modeled atomic checkpoint:\ncount += 1;',
  create(variant) {
    return { state: { count: 0, completed: [] }, actors: ['A', 'B'].map(id => ({ id, label: `Worker ${id}`, steps: [
      operation('read', 'Read the counter', (s, local) => { local.value = s.count; }),
      operation('write', 'Write increment', (s, local) => {
        s.count = variant === 'fixed' ? s.count + 1 : local.value + 1;
        s.completed.push(id);
      }),
    ] })) };
  },
  invariants: [{ name: 'Every increment is retained', when: 'complete', message: 'Two increments completed, but the counter is only one.', check: s => s.count === s.completed.length }],
};

export const autosave = {
  id: 'autosave', version: 1, title: 'The last save restores old text.',
  category: 'Autosave', subtitle: 'A slower, older write overwrites your newest draft.',
  description: 'Two edits have already been sent. The server receives their writes in an unpredictable order.',
  lesson: 'Enforce a monotonically increasing revision at the write boundary; a client-side loading indicator cannot order server writes.',
  beforeCode: 'async function save(edit) {\n  await network();\n  document = edit.text;\n}',
  afterCode: 'async function save(edit) {\n  await network();\n  // Conditional server-side write:\n  if (edit.revision > storedRevision) {\n    document = edit.text;\n    storedRevision = edit.revision;\n  }\n}',
  create(variant) {
    return { state: { latest: 'Ship the fix today.', stored: '', revision: 0 }, actors: [
      { id: 'v1', label: 'Draft 1', steps: [operation('write', 'Save older draft', s => {
        if (variant !== 'fixed' || s.revision < 1) { s.stored = 'Ship the fix.'; s.revision = 1; }
      })] },
      { id: 'v2', label: 'Draft 2', steps: [operation('write', 'Save latest draft', s => {
        if (variant !== 'fixed' || s.revision < 2) { s.stored = 'Ship the fix today.'; s.revision = 2; }
      })] },
    ] };
  },
  invariants: [{ name: 'The newest draft survives', when: 'complete', message: 'An older write overwrote the latest draft.', check: s => s.stored === s.latest && s.revision === 2 }],
};

export const scenarios = [checkout, search, logout, counter, autosave];
export function getScenario(id) {
  const found = scenarios.find(s => s.id === id);
  if (!found) throw new Error(`Unknown example "${id}". Available: ${scenarios.map(s => s.id).join(', ')}.`);
  return found;
}
