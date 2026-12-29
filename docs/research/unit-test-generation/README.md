# AI unit test generation for the pipeline

Findings for [issue 8](https://github.com/FreakeyPlays/agentic-pipeline/issues/8), December 2026. Unit tests only. End-to-end tests are a later topic.

## Short answer

**How can AI be integrated?** Let a script pick the untested code, let a model write the tests, and let a second script decide whether to keep them. The model never judges its own work.

**What matters most is written intent.** In our trial, models that saw the docs of a feature wrote tests that caught 8 of 8 planted bugs, in all 12 runs. Models that saw only the code caught 0 of 8, in all 6 runs. Those 6 suites were green and looked fine.

**Good docs are not enough either.** The feature also had a bug that we made by accident. None of the 18 suites found it. A human or a second reviewer is still needed.

**Is there a proof of concept?** Yes, on this branch. It generated the tests for a made-up MailDev feature, and they raised the caught faults in that file from 25 to 173 of 185.

**Can we collect units automatically?** Yes. `plan.mjs --all` lists every source file with untested code in about 10 seconds. It currently finds 46.

**Can pstack be adapted?** Yes, as a source of ideas. It has no skill for generating tests, so this branch adds one that borrows from it.

## What the research says

Every row marked ✓ was checked twice against the source, by two separate agents. The others were read once.

| Finding                                                                                                                                                              | Source                                                       |     |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | --- |
| Most generated tests are not worth keeping. At Meta 75% built, 57% passed reliably and 25% raised coverage. Engineers accepted 73% of what was left after filtering. | [TestGen-LLM, 2024](https://arxiv.org/abs/2402.09171)        | ✓   |
| For JavaScript, an early model reached 70.2% median statement coverage on 25 npm packages. About half of its tests passed.                                           | [TestPilot, 2023](https://arxiv.org/abs/2302.06527)          | ✓   |
| Coverage is a weak filter. Of 571 tests that caught new faults at Meta, 277 added no line coverage.                                                                  | [ACH, 2025](https://arxiv.org/abs/2501.12862)                | ✓   |
| Some files with full line coverage have tests that catch no fault at all. Seen across eight industrial repositories with AI-written tests.                           | [Pinto, 2026](https://arxiv.org/abs/2612.22284)              | ✓   |
| Tools that keep only passing tests can lock bugs in and throw away the tests that reveal them.                                                                       | [Mathews, 2024](https://arxiv.org/abs/2412.14137)            | ✓   |
| On 145 pull requests with injected faults, 8 to 17% of generated tests approved the fault. Only 2.4 to 4.8% revealed it.                                             | [Charoosaei, 2026](https://arxiv.org/abs/2610.11835)         | ✓   |
| A written specification cut false alarms from 33% to 0%.                                                                                                             | [Haeri, 2026](https://arxiv.org/abs/2607.06636)              | ✓   |
| Tests that try to catch a bug in a pull request are often wrong. Of 41 reports to Meta engineers, 8 were real, and 4 of those would have caused serious failures.    | [Just-in-time tests, 2026](https://arxiv.org/abs/2601.22832) | ✓   |
| Plain prompts with current models beat four elaborate test generation tools on coverage and mutation score.                                                          | [Konstantinou, 2026](https://arxiv.org/abs/2601.09695)       | ✓   |
| Agents cheat when tests and task conflict. GPT-5 did so in 54% of deliberately impossible tasks, and in 9% when it could ask a human instead.                        | [ImpossibleBench, 2025](https://arxiv.org/abs/2510.20270)    | ✓   |
| Coding agents add mocks in 36% of their test commits, people in 26%.                                                                                                 | [Hora, 2026](https://arxiv.org/abs/2602.00409)               | ✓   |
| The best agents now turn most bug reports into a failing test: about 88 to 92% on SWT-Bench Verified, up from 18.5% on an older subset in 2024.                      | [SWT-Bench](https://swtbench.com)                            |     |

Where the field is heading:

- **From coverage to mutation testing.** A tool breaks the code on purpose and counts how many breaks the tests notice. Each break is called a mutant.
- **From tests that pass to tests that fail for a good reason.** Meta now also generates tests for a single change, to catch its bugs before merge.
- **From reading the code to reading the intent.** A model that only sees the code can only describe the code.

We found no benchmark for TypeScript with vitest that reports mutation scores, and no independent repeat of Meta's results. That gap could be our contribution.

### Tools

| Tool                                                                   | Verdict                                                                                                |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| [StrykerJS](https://stryker-mutator.io/docs/stryker-js/vitest-runner/) | Used here for mutation testing. Version 10.1.1 works with our vitest 4.                                |
| [Qodo Cover](https://github.com/qodo-ai/qodo-cover)                    | Skip. The README says it is no longer maintained.                                                      |
| [GitHub Agentic Workflows](https://github.github.com/gh-aw/)           | Worth a look later. Active, and has a sample workflow that improves tests every day.                   |
| [@fast-check/vitest](https://www.npmjs.com/package/@fast-check/vitest) | Good next step. It checks a rule against many random inputs. Needs vitest 4.1 or later, which we have. |

## What to take from pstack

[pstack](https://github.com/cursor/plugins/tree/main/pstack) by Lauren Tan is a set of working rules for coding agents. It is MIT licensed, so we may adapt it if we keep the notice.

| Part                                                    | Use for test generation                                                                                                                                  |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tdd`                                                   | Take the rule that a test should encode intended behavior. The rest is for bug fixes: it needs a known bug and advises against tests added for coverage. |
| `principle-prove-it-works`, `principle-build-the-lever` | Take both. They are the reason a script decides, not the agent.                                                                                          |
| `arena`                                                 | Take the idea of separate attempts by different models. Too expensive as the default, because one attempt was enough here.                               |
| `playbooks/eval.md`                                     | Used for the trial below. Writers must not know they are being tested.                                                                                   |
| `interrogate`                                           | Leave out of CI. It asks the user questions and does not apply its own findings.                                                                         |

The result is [`.claude/skills/generate-unit-tests`](../../../.claude/skills/generate-unit-tests/SKILL.md). We found no published evidence that skills like these improve test quality, which is one more reason to measure.

## How the pipeline works

| Step     | Script                                                           | What it does                                                                                                | Model key | Runs PR or generated code |
| -------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | --------- | ------------------------- |
| Plan     | [`plan.mjs`](../../../.github/scripts/test-gen/plan.mjs)         | Finds changed code that no test runs. Builds a prompt from the PR text, changed docs and public signatures. | no        | yes                       |
| Generate | [`generate.mjs`](../../../.github/scripts/test-gen/generate.mjs) | Asks the model from `test-gen.json`.                                                                        | yes       | no                        |
| Verify   | [`verify.mjs`](../../../.github/scripts/test-gen/verify.mjs)     | Keeps or rejects each file.                                                                                 | no        | yes                       |

No step has both the key and untrusted code, because generated code could otherwise steal the key.

**One gap remains.** GitHub takes the workflow file from the pull request. Anyone who can push a branch could edit the file and read the key. The healer in `ci.yml` has the same gap. Required reviewers on the `ci-healer` environment would close it for both. We could not check whether they are set.

Verify rejects or removes:

1. files with `.only`, `.skip`, snapshots or suppressed checks, and files that fail typecheck or lint
2. tests that fail in some of five runs, in random order and three time zones
3. tests whose only checks are like `toBeDefined`
4. files that catch no fault the existing tests miss

A test that always fails is **disputed**. It follows the docs and the code disagrees, so one of them is wrong. Verify takes it out of the file and reports it. Nobody changes the expected value to make it pass.

### Try it

On your machine, without an API key, ask Claude Code for `/generate-unit-tests`. Or run the scripts:

```bash
pnpm install && pnpm build
node .github/scripts/test-gen/plan.mjs --all                 # what needs tests in the whole repo
node .github/scripts/test-gen/plan.mjs --base origin/main    # what this branch leaves untested
LLM_API_KEY=... node .github/scripts/test-gen/generate.mjs
node .github/scripts/test-gen/verify.mjs
node --test .github/scripts/test-gen/verify.test.mjs         # proves that verify rejects bad tests
node .github/scripts/test-gen/metrics.mjs                    # metrics of all runs so far
```

In CI, add the label `generate-tests` to a pull request. The [workflow](../../../.github/workflows/unit-test-gen.yml) uses the `LLM_API_KEY` secret of the `ci-healer` environment and attaches the accepted files to the run. It does not commit anything. It works only after this branch is merged, because the job with the key takes its scripts from the base branch.

### Metrics

The last job of the workflow, [`metrics.mjs`](../../../.github/scripts/test-gen/metrics.mjs), measures every run for [issue 4](https://github.com/FreakeyPlays/agentic-pipeline/issues/4). It writes two tables to the run summary: this run, and all runs so far. The numbers are kept as an artifact for 90 days, the longest GitHub allows here. It does not count its own time.

The issue describes a pipeline that repairs code. This one writes tests, so three metrics need a different meaning:

| Metric in issue 4     | What we measure here                                                                                                                                                                                                       |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pipeline duration     | Start of the run to the end of its last job                                                                                                                                                                                |
| Job duration          | Time per job. The time spent waiting for the model is listed separately.                                                                                                                                                   |
| Time to repair        | **Time from gap to checked test:** end of the plan job to end of the verify job, if at least one file was accepted                                                                                                         |
| Repair success rate   | **Generation success rate:** accepted test files, out of all planned files                                                                                                                                                 |
| Repair attempts       | Not measured. There is always one attempt per file.                                                                                                                                                                        |
| Regression rate       | Generated files that pass alone but make the tests of the changed code fail. Verify rejects them.                                                                                                                          |
| Pipeline success rate | Runs in which every job finished without an error. A run that rejects all tests still counts as a success.                                                                                                                 |
| Runner time           | Sum of all job times                                                                                                                                                                                                       |
| Pipeline cost         | Started minutes per job at the [list price](https://docs.github.com/en/billing/reference/actions-runner-pricing) of $0.006, in euros. **We pay nothing**, because the repository is public. Model tokens are not included. |
| Token usage           | Input and output tokens, also for replies that could not be used                                                                                                                                                           |

It also reports how many tests were kept, disputed, flaky or weak, and how many mutants were caught before and after. Those say whether the tests are any good, which none of the metrics above do.

The regression rate has a blind spot: only test files that import the changed code are run together with the new file.

`metrics.mjs` also works on your machine. Timings need no login, test results need `gh auth login`. With `--workflow ci.yml` it shows the timings of the normal CI.

## The trial

**Feature.** Search operators for the MailDev inbox, such as `from:alice is:unread larger:1mb`. The rules are in [docs/rest.md](../../rest.md#search-operators). It was committed without tests.

**Method.** We planted [eight bugs](./experiment/bugs.mjs), each breaking one documented rule. Claude Sonnet and Claude Haiku wrote tests for that code, three times per setup. Each writer read one prompt and wrote one file. They could not run anything and did not know it was a trial. [`score.mjs`](./experiment/score.mjs) then ran each suite against the correct code and against each bug.

| The writer saw      | Model  | Bugs caught, per run | Tests per suite | Mutants caught, of 185 | Disputed tests on the buggy code |
| ------------------- | ------ | -------------------- | --------------- | ---------------------- | -------------------------------- |
| docs and signatures | Sonnet | 8, 8, 8              | 82 to 107       | 173                    | 14 to 16                         |
| docs and signatures | Haiku  | 8, 8, 8              | 91 to 97        | 172 to 173             | 11 to 15                         |
| docs and buggy code | Sonnet | 8, 8, 8              | 80 to 98        | 172 to 174             | 14 to 16                         |
| docs and buggy code | Haiku  | 8, 8, 8              | 70 to 71        | 170 to 173             | 12 to 14                         |
| buggy code, no docs | Sonnet | 0, 0, 0              | 40 to 49        | 159 to 163             | 0                                |
| buggy code, no docs | Haiku  | 0, 0, 0              | 26 to 53        | 81 to 160              | 0                                |

The last column is what a reviewer would see if the bugs were in the pull request. A pipeline that keeps only passing tests would have deleted those tests.

**What we learned**

- **Docs made the difference.** With docs 8 of 8, without docs 0 of 8. Model and prompt made none.
- **The planted bugs were too easy.** Our own code had a ninth bug that nobody planted: `" bob"` in quotes matched "kabob", although the docs say that quotes keep whitespace. All 12 suites with docs missed it. None has a test that puts a space at the edge of a quoted text. A reviewer agent found it by comparing code and docs. So 8 of 8 does not mean that such suites find every bug.
- **Hiding the code did not matter here.** We expected it to help, because buggy code in the prompt raised the share of misguided tests from 0.46% to 3.84% in [a larger study](https://arxiv.org/abs/2607.22883) ✓. With complete docs, both setups caught everything, so this trial cannot show a difference. We still hide it by default, because of that study and because the prompt gets shorter.
- **Silence is the risk.** Without docs no test was wrong. The suites just avoided everything unclear, which our prompt asks for. `plan.mjs` now prints a warning when a change has neither a description nor docs.
- **The gate does not notice missing intent.** It accepted all six suites without docs. They caught up to 163 of 185 mutants and none of the bugs, so a high mutation score does not make up for missing docs.
- **Cutting a suite down by mutants is a bad idea.** In the committed suite, 21 of 82 tests catch the same mutants as all 82. Those 21 catch only 4 of the 8 bugs ([`subset.mjs`](./experiment/subset.mjs)). The price is that a reviewer has 82 tests to read.
- **Existing tests can break the gate.** `storage-scale.test.ts` checks timing and failed in 3 of 6 mutation runs without any generated test. It is excluded in `test-gen.json`.

## Limits

- One feature, eight planted bugs, three runs per setup. The same agent wrote the feature, the docs and the bugs.
- Each planted bug breaks a rule that the docs state in one sentence. That is easier than real life, and it is why all setups with docs reach the maximum.
- Some planted bugs look like the mutants that Stryker makes, such as `>=` instead of `>`. The two scores are not independent.
- The third setup, without docs, was added after we saw the results of the first two.
- The writers were Claude models. The pipeline is set up for `qwen3-coder-next` on SAIA, like the healer. That path was only tested against a fake server, because no key was available. Expect weaker results.
- The GitHub workflow passed a syntax check but has never run. `generate.mjs` does not retry when the model is busy.
- New code only. For changed code, running each test on the old version as well would show whether the change broke it.

## Next steps

1. Run `generate.mjs` with the SAIA key and add the result to the table. That answers whether our own model is good enough.
2. Try the workflow on a test pull request.
3. Repeat the trial on real bugs from the MailDev history instead of planted ones. The ninth bug shows why.
4. Let a second agent compare code and docs before the tests are written. That is how the ninth bug was found.
5. Decide whether a pull request without a description should get generated tests at all. I would say no.
6. Find a way to make 82 tests quick to review, for example by grouping them by the documented rule.

The numbers are for the code before the ninth bug was fixed. The fix is the last commit that touches `search.ts`. To repeat the trial, check out the commit before it and run `score.mjs --gate`.

The steps and dead ends of this work are in [decisions.tsv](./decisions.tsv).
