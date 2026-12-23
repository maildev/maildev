# syntax=docker/dockerfile:1

# ── Base ─────────────────────────────────────────────────────────────────────
# corepack activates the exact pnpm version pinned in package.json's
# `packageManager` field — but only once package.json is present in the workdir,
# so the first pnpm invocation happens after it's copied (in the deps stage).
FROM node:22-alpine AS base
# Reject cached Node 22 images predating the Brotli fix (CVE-2026-111497).
RUN node -e "const [major, minor, patch] = process.versions.node.split('.').map(Number); \
    if (major === 22 && (minor < 23 || (minor === 23 && patch < 4))) \
      throw Error('MailDev needs Node 22.23.4 or newer. Rebuild with --pull.')"
RUN apk add --no-cache tzdata
ENV TZ=UTC

# ── Dependencies ─────────────────────────────────────────────────────────────
# Install the full workspace (incl. dev deps like turbo) with a frozen lockfile.
# Manifests + lockfile are copied before source so this layer is cached when only
# source changes. Uses pnpm's default in-image store (a real dir that persists
# into the build stage, which `pnpm deploy` needs to assemble /prod).
FROM base AS deps
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /workspace
COPY pnpm-lock.yaml pnpm-workspace.yaml .npmrc package.json turbo.json tsconfig.base.json ./
COPY packages ./packages
RUN pnpm install --frozen-lockfile

# ── Build ────────────────────────────────────────────────────────────────────
# Build every package (tsc for core/smtp/api/mcp/cli, Vite for the UI), then
# `pnpm deploy` the CLI package + its @maildev/* workspace deps into an isolated,
# production-only tree at /prod (no dev deps, no source, no other packages).
# On pnpm 10 `pnpm deploy` requires injected workspace packages, otherwise it
# errors with ERR_PNPM_DEPLOY_NONINJECTED_WORKSPACE. We enable injection for
# just this command (not globally in .npmrc) so the deployed tree gets real,
# hard-copied @maildev/* deps while normal `pnpm install`/`pnpm dev` keep using
# symlinks for live cross-package rebuilds.
FROM deps AS build
WORKDIR /workspace
RUN pnpm build
RUN pnpm --filter=maildev deploy --prod --config.inject-workspace-packages=true /prod

# ── Production ───────────────────────────────────────────────────────────────
FROM base AS prod
# Apply Alpine fixes released since the base image was built. The deployed
# CLI runs directly under Node and needs no package managers at runtime.
RUN apk upgrade --no-cache \
    && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
    && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
ENV NODE_ENV=production
USER node
WORKDIR /home/node/app
COPY --chown=node:node --from=build /prod ./

EXPOSE 1080 1025
ENV MAILDEV_WEB_PORT=1080
ENV MAILDEV_SMTP_PORT=1025

ENTRYPOINT ["node", "dist/bin/maildev.js"]

HEALTHCHECK --interval=10s --timeout=5s --start-period=5s --retries=3 \
  CMD ["node", "dist/bin/healthcheck.js"]
