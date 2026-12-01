# Contributing

Small, reproducible improvements are welcome. Useful areas include a minimal model of a real race, clearer invariant diagnostics, accessible timeline controls, and engine correctness at documented limits.

Before changing the engine, include a model that demonstrates the problem and an assertion that would fail without the fix. Keep browser and CLI behavior identical. Run `npm run check`, then commit the generated `docs/` changes too. No dependencies are required for the first version.

Models must state their scope and assumptions. A production race simplified to checkpoints is a teaching/review artifact, not a claim that the production fix has been proven. Do not turn truncated searches into a pass or add timing-dependent tests.

For UI changes, check keyboard access, narrow screens, and reduced motion. Keep local files local: no analytics, remote model execution, or third-party scripts. Never include private customer data in fixtures or issue reports.

Include what changed, why, and the commands you ran in a pull request. Use natural, accurate descriptions; never fabricate test results, users, benchmarks, or endorsements.
