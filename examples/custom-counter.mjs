// Import this module with: node bin/interleave.mjs check examples/custom-counter.mjs --compare
// Each run() is one atomic checkpoint in your model. Put an async boundary BETWEEN steps.
export default {
  id: 'my-counter', title: 'My counter', version: 1,
  create(variant) {
    return { state: { value: 0 }, actors: ['A', 'B'].map(id => ({ id, steps: [
      { id: 'read', label: 'Read value', run(state, local) { local.previous = state.value; } },
      { id: 'write', label: 'Increment', run(state, local) {
        state.value = variant === 'fixed' ? state.value + 1 : local.previous + 1;
      } },
    ] })) };
  },
  invariants: [{ name: 'Both increments survive', when: 'complete', check: state => state.value === 2 }],
};
