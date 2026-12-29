# Agentic Pipeline

Currently we migrated the existing Pipelines from MailDev to a minimal pipeline that runs our defined actions.
This includes:

- Audit
- Format
- Lint
- Typecheck
- Build
- Test

Additionally we defined a folder structure. GitHub Workflows already have a prefined palce to live. We build on top of that and added the folder `scripts` and `agents` inside the `.github/` folder. There we can define scripts and agents that we need in the pipeline.

> [!NOTE]
> We decided to use `pnpm audit` for now instead of OSV Scanner sicne we only use npm packages and no other environments.

## Automatic repairs

The [healing configuration](.github/healing.json) on the PR base commit
controls the workflow. Store the SAIA key as the `LLM_API_KEY` secret in the
`ci-healer` environment. When `enabled` is true, the workflow automatically
commits policy-compliant patches to the PR branch. Set `enabled` to `false` to disable healing.

The healing job does not run the CI suite. It validates file paths, change
limits and suppression rules. The publish job repeats that validation on a
fresh checkout before committing. A patch can still break the build. Only
the next CI run on the repair commit can mark the PR as self-healed.

`maxAttempts` limits consecutive repair commits per developer push (1–6,
default 1). With 2, a failed first repair can trigger one more attempt with
the new CI logs and the previous repair diff. A regular developer commit
resets the counter.
No changes, escalation or a provider error stops the chain
without a new commit. Manually rerunning an unchanged revision does not
advance the commit counter.

`maxModelCalls` sets the model calls one attempt may use, shared by the healer
and all specialists (default 12). Any positive whole number works. The job still
stops after five minutes, whatever the budget. In `multi` mode the last two calls
are reserved for the healer, so a repair needs at least four.

Set `agentMode` in [healing.json](.github/healing.json) to `single` (default)
or `multi`. Only the multi-agent healer loads the official subagent extension
from the verified Pi release. The healer chooses which specialists to consult and
how many, one after another or in parallel. It must get at least one diagnosis before
editing, weighs the advice itself and owns the patch. Specialists have read-only
access and cannot delegate. Each receives the healer's question plus failure
excerpts, the PR diff and any automatic fixes.

The CI report extracts the output of the failed Turbo tasks, so passing packages
cannot push the actual error out of the excerpt. If the healer reports a repair
without editing a file, it is reminded once within the same call budget.
Its first request and the reminder require a tool call (`tool_choice: required`), so
it has to act instead of only describing a fix.

The workflow does not pick specialists. It only checks the outcome: a repair
without a prior diagnosis ends as `MISSING_DIAGNOSIS`, and a failed, empty or
uncertain consultation ends as `SPECIALIST_FAILED`. Both need a human. There is no
fallback to a single-agent repair.

If the healer tries to edit before it has a diagnosis, the edit is blocked and its next
request offers only the specialists. It still chooses which one.

Small models can get stuck after a successful edit and repeat calls that fail. After
two failed calls, or on its last available call, the healer is asked for its report in
a clean conversation with only the evidence and its diff. This keeps a finished repair
from being lost. The trace names unknown tools.

Choose the model and thinking level in [settings.json](.github/pi/settings.json).
The [provider catalog](.github/pi/models.json) defines available models.
Edit [SYSTEM.md](.github/pi/SYSTEM.md) for the healer. Add specialists as
Markdown files in [.github/pi/agents](.github/pi/agents) with unique `name`,
`description` and `tools: read, ls, grep` in YAML frontmatter. Do not set `model`.
Every agent must use the healer's model, and an override disables delegation.
Only trusted base-branch definitions are loaded.

With `autoFix` enabled, the first attempt installs project dependencies only
for lint or formatting failures. ESLint and Prettier may produce the entire
patch. That commit counts as one attempt even when Pi was not called. Mixed
failures also go to Pi, and retries go directly to Pi. Set `autoFix` to
`false` for agent-only runs.

Pi edits the PR checkout directly. It can read and search TypeScript sources, tests
and tooling configuration, but edit only eligible application files changed by the PR.
The workflow skips Pi if the checkout contains a project-local `.pi` directory.

Only use this setup with trusted collaborators and dependencies. Project commands
receive a limited environment without the model key, but they share the runner
with Pi. The write token stays in the separate publish job.

Create an expiring fine-grained personal access token for
this repository with **Contents: Read and write**. The account must be able to
push to the PR branch. Store the token as the `HEAL_TOKEN` secret in the
`ci-apply` environment. Restrict access to this
environment to trusted workflows and contributors.

The publish step uses the PAT only on the expected PR head. Each repair
commit records its parent SHA. The workflow counts consecutive matching
commits in Git history. A missing or rejected token fails publication.

### Inspecting a repair

Open **Heal → Generate and validate repair patch** in the Actions run for the failing commit.
Lines beginning with `[healing]` show progress while Pi runs.

The PR conversation has two separate bot comments. **CI Report** tracks the
latest checks. **Self-Healing Report** appears when a repair result is published
and shows the latest repair, its source commit, patched files and timing.
Expand the sections for diagnosis, agent activity and token usage.
The follow-up CI run updates the repair status in place and links to verification.
The original healing run and its artifacts stay linked. A regular push leaves the
last repair visible until another repair result replaces it.

Download the `healing-<attempt>` artifact within seven days. It contains the
`healing.json` repair result (including replacement file contents) and
`agent-trace.json` with UTC events, repair status and timings. The one-based
`attempt` identifies the repair in its chain. `agentMs` measures Pi and its
tools, and `durationMs` includes setup. Both describe the current attempt.
Model timings measure observed Pi events, so they include client overhead.
The trace omits prompts, raw model and tool output, private reasoning and
patch contents. The diagnosis is a short model-provided explanation.

Every healing run records detailed events, tool calls and available token usage.
Provider errors are classified without storing raw responses. HTTP 401 or 403
maps to `AUTH_ERROR`, 429 to `RATE_LIMIT`, 408 or 504 to `TIMEOUT` and other
provider failures to `API_ERROR`. HTTP codes are recorded only when Pi exposes them.

`PATCH_VALIDATED` means the patch passed policy checks. A failed follow-up
CI run with no eligible retries left results in `needs-human`.

## Unit test generation

Scripts find code without tests, a model writes tests for it, and a check keeps
only tests that catch new faults. Add the label `generate-tests` to a pull
request, or run `/generate-unit-tests` in Claude Code. The
[findings](docs/research/unit-test-generation/README.md) explain how it works,
what we measured and what is still open.
