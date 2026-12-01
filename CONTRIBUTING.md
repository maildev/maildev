# Contributing to MailDev

MailDev 3.0 is a **pnpm + turbo monorepo**. This guide covers local development and the release process.

## Repository layout

The publishable packages live under `packages/*`:

| Package | npm name        | Purpose                                             |
| ------- | --------------- | --------------------------------------------------- |
| `core`  | `@maildev/core` | Core types, utilities, and storage abstraction      |
| `smtp`  | `@maildev/smtp` | SMTP server                                         |
| `api`   | `@maildev/api`  | REST API + WebSocket server                         |
| `ui`    | `@maildev/ui`   | React web interface                                 |
| `mcp`   | `@maildev/mcp`  | MCP server for Claude integration                   |
| `cli`   | `maildev`       | The `maildev` CLI binary (bundles all of the above) |

The root `package.json` is `private` (legacy v2 code) and is **not** published.

## Prerequisites

- Node.js `>=20`
- [pnpm](https://pnpm.io) `10.34.4` (pinned via `packageManager`)

## Development

```bash
pnpm install   # first time only
pnpm dev       # turbo run dev — starts every package concurrently
```

`pnpm dev` launches each package's `dev` task at once:

- **`@maildev/api`** → `tsx watch src/dev.ts`, booting the full backend (SMTP + REST API + WebSocket) in one process
- **`@maildev/ui`** → `vite` dev server for the React UI (runs on `http://localhost:5173` vite port during development)
- `core`, `smtp`, `cli` → `tsc --watch` for incremental rebuilds

Default endpoints:

- **SMTP**: `localhost:1025` (point your app's mail transport here)
- **Web UI / REST API**: `http://localhost:1080`

Send a test email to verify things work:

```bash
node scripts/send.js
```

Override ports/host via env vars (read in `packages/api/src/dev.ts`). The Vite
dev proxy follows `API_PORT`/`API_HOST`, so the UI keeps working on the
alternate port:

```bash
SMTP_PORT=2525 API_PORT=8080 API_HOST=127.0.0.1 pnpm dev
```

Use this when something already holds the defaults and `pnpm dev` fails with
`EADDRINUSE` on 1025 or 1080 — for example a MailDev container or another dev
server. See what is holding a port with:

```bash
ss -ltnp | grep -E ':(1025|1080)\b'
```

Run the built CLI binary instead of the dev server:

```bash
pnpm build
pnpm --filter maildev cli   # runs dist/bin/maildev.js
```

## Key commands

| Command             | What it does                                               |
| ------------------- | ---------------------------------------------------------- |
| `pnpm install`      | Install workspace dependencies                             |
| `pnpm dev`          | Start all packages in watch mode                           |
| `pnpm build`        | `turbo run build` — build every package                    |
| `pnpm test`         | `turbo run test` — build, then run vitest in every package |
| `pnpm typecheck`    | `turbo run typecheck`                                      |
| `pnpm lint`         | `turbo run lint`                                           |
| `pnpm lint:fix`     | Lint with `--fix`                                          |
| `pnpm format`       | Format all files with prettier                             |
| `pnpm format:check` | Check formatting without writing                           |

### Testing a single package

Tests run per package with **vitest**, orchestrated by turbo:

```bash
pnpm --filter @maildev/core test
pnpm --filter @maildev/core test:watch      # re-run on change
pnpm --filter @maildev/core test:coverage   # with coverage
```

## Releasing

Releases are managed with [Changesets](https://github.com/changesets/changesets). All six packages are **linked**, so they version together, and publish with `access: public`. Internal `workspace:*` dependencies are rewritten to real versions at publish time.

Changelogs are generated with [`@changesets/changelog-github`](https://github.com/changesets/changesets/tree/main/packages/changelog-github), so each entry links its originating PR and credits the author.

### One-time setup

Log into npm (interactive):

```bash
npm login
```

Create a `.env` file in the repo root with a GitHub token (read access is enough — `public_repo` on a classic token, or a fine-grained token with **Contents: Read** on `maildev/maildev`):

```bash
# .env  (git-ignored)
GITHUB_TOKEN=ghp_xxxxxxxxxxxxxxxxxxxx
```

`@changesets/changelog-github` calls the GitHub API during versioning to resolve PR numbers and author handles, and **hard-requires** `GITHUB_TOKEN`. The `pnpm run version` script loads `.env` via `scripts/with-env.sh` and fails fast if the file or token is missing, so a release can't silently produce a broken changelog.

> **Use `pnpm run version`, not `pnpm version`.** `pnpm version` runs pnpm's
> built-in version command and skips the `"version"` script (and its `.env`
> guard) entirely. If you invoke `pnpm changeset version` directly, export
> `GITHUB_TOKEN` in your shell first.

### Publishing an alpha / prerelease

⚠️ **Always publish prereleases under a dist-tag.** `npm publish` sets the `latest` tag by default — a semver prerelease suffix does not change that. The `maildev` package already serves a stable `latest` (2.x), so publishing an alpha without a tag would clobber it for everyone running `npm install maildev`.

If the versions are already set to the target prerelease (e.g. `3.0.0-alpha.0`), just build and publish under the tag:

```bash
pnpm build
pnpm changeset publish --tag alpha
```

`changeset publish` skips the private root, skips anything already on the registry, and pushes the rest. Users then install with:

```bash
npm install maildev@alpha
```

`latest` stays on the stable release.

### Iterating on prereleases (alpha.1, alpha.2, …)

Use Changesets' pre-release mode so version bumps and tagging happen automatically:

```bash
pnpm changeset pre enter alpha   # writes .changeset/pre.json
pnpm changeset                   # describe the change
pnpm run version                 # bumps 3.0.0-alpha.0 → alpha.1 (loads .env)
pnpm build
pnpm changeset publish           # auto-uses the `alpha` tag from pre.json
git push --follow-tags           # push commits + version tags
```

When you're ready to cut a stable release, exit pre-release mode first:

```bash
pnpm changeset pre exit
pnpm run version                 # e.g. 3.0.0-alpha.N → 3.0.0 (loads .env)
pnpm build
pnpm changeset publish           # publishes to `latest`
git push --follow-tags           # push commits + version tags
```

Commit the version bump (the updated `package.json`s and `CHANGELOG.md`s) before publishing, so the pushed tag points at the changelog the release notes are extracted from.

> Note: the repo's `pnpm release` script (`turbo run build && changeset publish && git push --follow-tags`) publishes to `latest` and pushes tags. Use the `--tag`/pre-mode flow above for prereleases so you don't overwrite the stable `latest`.

### Publishing the Docker image

The `maildev/maildev` image is built and published with the scripts in `scripts/`:

| Command             | What it does                                                                            |
| ------------------- | --------------------------------------------------------------------------------------- |
| `pnpm docker-build` | Build the image (multi-arch by default) and load it into the local Docker daemon        |
| `pnpm docker-run`   | Run the locally built image with ports `1080` (web UI) and `1025` (SMTP) mapped         |
| `pnpm docker-push`  | Build `linux/amd64` + `linux/arm64` and push the multi-arch manifest list to Docker Hub |

The image version is resolved from the **git tag on the current commit** by
`scripts/dockerVersion.sh` — not from `package.json`, which is only updated
when `changeset version` runs. It prefers the changesets tag (`maildev@X.Y.Z`),
falls back to any other tag pointing at `HEAD` (legacy `vX.Y.Z` → `X.Y.Z`),
and **fails if `HEAD` is untagged**, so an image can never be built or pushed
under a stale or unknown version. This slots the Docker push naturally after
the npm release, which creates the tag:

```bash
pnpm changeset publish   # publishes to npm and tags HEAD (maildev@<version>)
git push --follow-tags

docker login             # needs push access to maildev/maildev on Docker Hub
pnpm docker-push
```

`docker-push` runs a single `docker buildx build --push` — the registry is
the merge point for the multi-arch manifest list, so no separate `docker push`
is needed. The image is published as `maildev/maildev:<version>` and
`:latest`, with provenance and SBOM attestations and inline layer caching.

Notes:

- The tag must point at `HEAD`: run the Docker scripts on the tagged release
  commit. To build or push an arbitrary commit, tag it first
  (e.g. `git tag maildev@1.2.3`).
- `pnpm docker-build` defaults to a multi-platform build with `--load`, which
  requires the containerd image store (default on recent Docker Desktop). On
  older setups, build a single platform: `pnpm docker-build linux/arm64`.
- Linux hosts need `qemu-user-static` for arm64 emulation; Docker Desktop
  ships with it. The `docker-container` driver builder used for multi-arch
  builds (`multiarch`) is created automatically on first run.

### Drafting the GitHub Release

Pushing the `maildev@<version>` tag triggers the [`.github/workflows/draft-release.yml`](.github/workflows/draft-release.yml) workflow, which extracts that version's section from `packages/cli/CHANGELOG.md` and opens a **draft** GitHub Release (marked pre-release while `.changeset/pre.json` exists). Review and publish it manually. Only the single `maildev@*` tag drives it — the five per-package tags are ignored, so each version drafts exactly one release.
