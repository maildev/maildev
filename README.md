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
