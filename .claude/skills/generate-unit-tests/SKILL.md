---
name: generate-unit-tests
description: "Generate vitest unit tests for changed or poorly covered code and keep only tests that catch new faults. Use for /generate-unit-tests, 'write unit tests for this branch', 'which units need tests', or a PR that adds code without tests. Not for e2e tests or for reproducing a reported bug."
---

# Generate unit tests

Scripts find the units and judge the result. Subagents only write tests. Never
replace a script's verdict with your own.

## Workflow

1. **Plan.** Run `pnpm build`, then
   `node .github/scripts/test-gen/plan.mjs --base origin/main --out <tmp>/plan.json`.
   Use `--all` to list the least covered units in the repo instead. Code must be
   committed to be found. Stop if nothing is planned.
2. **Check the intent.** `plan.mjs` warns when it finds neither a description nor
   docs. Also read `# Intended behavior` in each prompt. If the docs
   and comments do not say what the code should do, ask the user for one or two
   sentences and pass them as `PR_BODY`. In an unattended run, skip that file and
   report it.
3. **Generate.** Start one fresh subagent per target. Give it
   `.github/agents/test-writer.md`, the target's `prompt` and an empty directory
   to write to. Tell it to read nothing else. It must not see the implementation.
   For code that matters, start two on different models and verify both.
4. **Verify.** Write `[{ "testFile", "model", "content" }]` to
   `<tmp>/candidates.json` and run
   `node .github/scripts/test-gen/verify.mjs --plan <tmp>/plan.json --candidates <tmp>/candidates.json --out <tmp>/verdict.json --summary <tmp>/verdict.md`.
5. **Retry once at most.** If a file was rejected by typecheck or eslint, send
   the error back to the same subagent. Do not retry a disputed test.
6. **Report.** Show the mutants caught before and after, and every disputed test
   with the rule it is based on.

## Disputed tests

A disputed test follows the docs and fails on the code. Read the rule and the
code, then say which one is wrong. Fix neither without the user's decision.
Never change the expected value to match the code.

## Origin

Adapted from pstack by Lauren Tan (MIT, https://github.com/cursor/plugins/tree/main/pstack).
It takes the failing test as evidence from `tdd`, separate candidates from
`arena`, and scripts as proof from `principle-prove-it-works` and
`principle-build-the-lever`.
