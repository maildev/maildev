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

The [healing configuration](.github/agents/healing.json) on the PR base commit
controls the workflow. Store the SAIA key as the `LLM_API_KEY` secret in the
`ci-healer` environment. In `propose` mode the workflow publishes verified
changes as an artifact and never pushes them.

With `autoFix` enabled (the default), a lint or formatting failure first triggers
ESLint or Prettier on eligible PR files. A verified automatic fix uses zero Pi
attempts. Set `autoFix` to `false` for agent-only runs. The PR report records
the setting, Pi attempts and model calls. The check duration sums captured
command times and excludes runner setup.

Pi edits the PR checkout directly. It can read application TypeScript sources
and edit only eligible files changed by the PR. The workflow skips Pi if the
checkout contains a project-local `.pi` directory. The healing job installs
dependencies once and checks formatting, lint, types, build and tests after
each candidate. The publish job validates the diff again on a fresh checkout.

Only use this setup with trusted collaborators and dependencies. Project commands
receive a limited environment without the model key, but they share the runner
with Pi. The write token stays in the separate publish job.

To enable commits, create an expiring fine-grained personal access token for
this repository with **Contents: Read and write**. The account must be able to
push to the PR branch. Store the token as the `HEAL_TOKEN` secret in the
`ci-apply` environment, then set `mode` to `apply`. Restrict access to this
environment to trusted workflows and contributors.

The publish step uses the PAT only for verified changes on the expected PR
head. Normal PR CI runs again on the resulting commit. Its commit message
records the parent SHA so the second run reports success or escalates without
starting a new repair. A missing or rejected token fails publication.
