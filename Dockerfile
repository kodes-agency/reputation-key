# syntax=docker/dockerfile:1
# Railway GitHub builds inject the built revision as RAILWAY_GIT_COMMIT_SHA;
# CI passes SOURCE_REVISION explicitly (--build-arg) and keeps winning. Either
# way the image bakes the revision it was built from, never a hand-set one.
ARG RAILWAY_GIT_COMMIT_SHA
ARG SOURCE_REVISION=${RAILWAY_GIT_COMMIT_SHA:-unknown}
# ─────────────────────────────────────────────────────────────────────────────
# BQC-7.1 — production WEB image (TanStack Start + Nitro, node-server preset).
#
# One build path: this Dockerfile (nixpacks.toml was removed). CI builds and
# signs it once; the release controller connects its immutable registry digest
# to the Railway service. The IaC graph never rebuilds a working tree.
#
# Reproducibility:
#   - base image pinned by digest (node:22.24.0-trixie-slim; bump deliberately)
#   - pnpm pinned via package.json packageManager (corepack resolves it)
#   - every install is `pnpm install --frozen-lockfile` (same lockfile CI tests)
#
# Least privilege / runtime posture:
#   - runs as the non-root `node` user
#   - the app writes NOTHING to disk at runtime — run with a read-only root
#     filesystem and a writable scratch tmpfs where the platform allows it:
#       docker run --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m ...
#   - no secrets in the image at all: the Sentry upload token enters as a
#     BuildKit secret mounted for one RUN in the build stage, so it lands in no
#     layer, no image history, no provenance and no exported cache; runtime
#     config arrives via Railway service variables
#
# Deploy contract (.railway/railway.ts):
#   - the signed web image also powers the restart-NEVER `schema-migrator`
#     first-rollout job; `release:migrate-cell` attaches its exact digest
#   - preDeployCommand: `node dist-worker/migrate-deploy.js` (advisory-locked,
#     idempotent migration sequence; see scripts/migrate-deploy.ts header)
#   - healthcheck: GET /api/health/ready (healthcheckTimeout 30s) — BQC-7.2:
#     the platform activation gate consumes READINESS semantics (database,
#     queue Redis, migrations, and policy), NOT liveness. Activation ≠ liveness:
#     /api/health/live stays dependency-free and backs the container-level
#     HEALTHCHECK below (a post-activation dependency flap degrades readiness
#     but must never restart the process).
#   - numReplicas 1, restart ON_FAILURE×10, drainingSeconds 30 (> web drain)
#   - beta has one production Data Cell: `cell-us`, pinned to Railway's
#     US West/California compute region `us-west2` (ADR 0057). The separate
#     object bucket is pinned to Railway's `sjc` storage region.
#
# Graceful shutdown: SIGTERM → srvx drains HTTP (5s) in parallel with the
# nitro graceful-shutdown plugin closing BullMQ queue connections, the shared
# Redis client and the pg pool (3s budget each) — the process then exits
# naturally well inside drainingSeconds (verified: ~1.3s after traffic).
# ─────────────────────────────────────────────────────────────────────────────

# node:22.24.0-trixie-slim (Debian 13) — index digest resolved 2026-12-18
# (22.23.5 on 2026-11-19, 22.23.4 on 2026-10-29, 22.23.2 on 2026-09-07).
# Debian 12 bookworm is EOL, which was the source of every `won't fix` row in
# the scan. 22.24.0 closes CVE-2026-143941, CVE-2026-143942, CVE-2026-143943
# and CVE-2026-143948 (all High) in Node 22.23.5; ICU 78.3 and Unicode 17.0
# are unchanged since 22.23.4 (22.23.2 had ICU 78.2).
#
# A digest bump MUST keep the node/ICU/Unicode triple asserted below. Web and
# worker run the AI review-language catalogue, which fails closed when the
# runtime does not match its pinned triple; a silent patch bump would degrade
# every analysis and reply draft. If a bump must move the triple, move the ICU
# constants in the generators named below and in
# src/shared/ai-review-language-catalogue.ts, then regenerate under the new
# runtime (pnpm tsx scripts/<name>.ts; the first three check the runtime
# first) in this order: generate-ai-review-language-regions,
# generate-ai-language-script-table, generate-ai-zh-orthography-table,
# generate-ai-review-language-profile, generate-ai-reply-language-profile.
# Compare the generated tables with git diff (only version lines may move) and
# re-run the AI language corpus in the same change. The image asserts the
# triple again in the final runtime stage so build and serving environments
# cannot drift.
FROM node:22.24.0-trixie-slim@sha256:8aab0e10f343ab58893adc2250a47ec2bd1d3bf0d255e2d971a3045abbaea4e1 AS base
# HUSKY=0: Husky's `prepare` must not try to install git hooks in the image.
# COREPACK_HOME + the pinned `corepack install` below: identical to the other
# Node-based Dockerfiles ON PURPOSE. Docker keys a layer on the instruction text, so
# any drift in this prefix gives each image its own `pnpm install` layer instead
# of one shared chain, multiplying cold installs in CI.
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    HUSKY=0
RUN corepack enable
# OS packages this base ships with KNOWN FIXES, pinned to their exact
# patched versions: OpenSSL 3.5.10-1~deb13u1 (trixie-security, 2026-12-01)
# closes the nine CVEs against the 3.5.6 the image was published with
# (CVE-2026-63073 / CVE-2026-75803 are Critical), thirteen more from the
# 2026-09-29 OpenSSL advisory (CVE-2026-72897 / -84782 / -84784 High) and
# the nine High CVEs excepted in .grype.yaml (Debian lists them fixed in
# 3.5.10; grype still reports them, so the exceptions stay for now). It
# replaces 3.5.7-1~deb13u3, which trixie-security withdrew (checked
# 2026-12-04: the build stage's `openssl=3.5.7-1~deb13u3` failed with
# "Version not found"; the pinned base still had libssl3t64 3.5.7 installed,
# so the base stage's pins needed no download and kept passing), and
# PCRE2 10.46-1~deb13u3 closes CVE-2026-89161 and CVE-2026-103111 (High), and
# apt 3.0.4 (trixie-security) closes CVE-2026-109518 (High) in `apt` and
# `libapt-pkg7.0`, and glibc 2.41-12+deb13u6 (`libc6`, `libc-bin`;
# trixie-security, 2026-12-06) closes CVE-2026-19499 and CVE-2026-5435 (High,
# fixed since deb13u5) plus CVE-2026-136270 (High) and CVE-2026-84243 per its
# Debian changelog, zlib
# 1:1.3.dfsg+really1.3.1-1+deb13u1 closes CVE-2026-85091 (High; all found fixed
# in trixie on 2026-11-25), and shadow 1:4.17.5-0+deb13u1 (`login.defs`,
# `passwd`; trixie-security, found 2026-12-18) closes CVE-2026-150246 (High).
# Exact so the build FAILS if the archive stops carrying any
# of these versions rather than silently drifting; every other stage derives
# `FROM base`, so patching here covers all of them. Everything else the scan
# reports has no trixie fix and is named in .grype.yaml.
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        apt=3.0.4 \
        libapt-pkg7.0=3.0.4 \
        libc-bin=2.41-12+deb13u6 \
        libc6=2.41-12+deb13u6 \
        libpcre2-8-0=10.46-1~deb13u3 \
        libssl3t64=3.5.10-1~deb13u1 \
        login.defs=1:4.17.5-0+deb13u1 \
        openssl-provider-legacy=3.5.10-1~deb13u1 \
        passwd=1:4.17.5-0+deb13u1 \
        zlib1g=1:1.3.dfsg+really1.3.1-1+deb13u1 \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
RUN node -e "const expected={node:'22.24.0',icu:'78.3',unicode:'17.0'}; for (const [key,value] of Object.entries(expected)) if (process.versions[key] !== value) throw new Error(key+' runtime drift')"

# ── Full dependencies (build toolchain) ──────────────────────────────────────
FROM base AS deps
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

# ── Build web, worker and migration bundles ─────────────────────────────────
FROM deps AS build
# The source-map upload runs `sentry-cli`, which verifies TLS against the
# system trust store, and the slim base ships none: until 2026-10-16 every
# upload failed with "unable to get local issuer certificate" (Node carries
# its own store, so nothing else noticed). Installed in this stage only — the
# images copy build output, never this stage's packages — and pinned exactly,
# as in `base`; `openssl` is the package's own dependency, at the patched
# version `base` already carries.
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        ca-certificates=20250419+deb13u1 \
        openssl=3.5.10-1~deb13u1 \
    && rm -rf /var/lib/apt/lists/*
ARG SOURCE_REVISION
ARG SENTRY_ORG
ARG SENTRY_PROJECT
COPY . .
# SENTRY_ORG/SENTRY_PROJECT NAME the source-map release and are not secret.
# The token that AUTHENTICATES the upload is deliberately NOT a build argument
# (it was one until 2026-09-24). A build argument's VALUE is retained — in the
# history of the stage that declares it, in provenance attestations, and in
# build-cache metadata. Keeping it in a discarded builder stage is not a
# control: one `ARG` moved down a stage, or one export switched to `--push`,
# publishes it. It arrives as a BuildKit secret instead — the mount exists only
# for this RUN and is never written into a layer, history or cache export.
# (BuildKit is already required by the `# syntax` directive at the top of this
# file; the legacy builder cannot build it.)
#
# The secret is OPTIONAL by design: local builds and fork PRs have no token.
# When the mount is absent or empty the variable is never exported, vite.config
# logs `skipping source-map upload`, and the build succeeds without an upload.
# The value is only ever read into the environment of `pnpm build`; nothing
# echoes it (no `set -x` here, and the RUN text carries the path, not the value).
#
# The build deletes uploaded maps before this stage is copied into the web
# image. Inline schema placeholders remain build-only and never persist as ENV
# values.
#
# The artifact check runs twice. Its forbidden-source rules read source maps
# and nothing else, so the first run is before the deletion and requires the
# worker bundle's maps to be there: run only afterwards, as it was until
# 2026-10-13, those rules passed here without reading anything. The client maps
# are not required in this stage because the Sentry plugin has already deleted
# them when a token is present; CI requires them on the same commit. The second
# run is on what ships: the Nitro manifest must not list a map that is gone.
RUN --mount=type=secret,id=sentry_auth_token \
    NODE_ENV=production \
    SOURCE_REVISION=$SOURCE_REVISION \
    DATABASE_URL=postgresql://build:build@localhost:5432/build \
    BETTER_AUTH_SECRET=build-placeholder-secret-32-characters-xx \
    BETTER_AUTH_URL=http://localhost:3000 \
    GOOGLE_CLIENT_ID=build-placeholder-client-id \
    GOOGLE_CLIENT_SECRET=build-placeholder-client-secret \
    ENCRYPTION_KEY=aabbccddaabbccddaabbccddaabbccddaabbccddaabbccddaabbccddaabbccdd \
    OAUTH_STATE_SECRET=aabbccddaabbccddaabbccddaabbccdd \
    sh -eu -c 'if [ -s /run/secrets/sentry_auth_token ]; then SENTRY_AUTH_TOKEN="$(cat /run/secrets/sentry_auth_token)"; export SENTRY_AUTH_TOKEN; fi; exec pnpm build' \
 && node scripts/check-production-artifacts.mjs --require-source-maps dist-worker .output dist-worker \
 && find .output dist-worker -type f -name '*.map' -delete \
 && node scripts/check-production-artifacts.mjs .output dist-worker

# ── Production-only dependencies (runtime: worker externals + migrate trio) ─
FROM base AS prod-deps
COPY package.json pnpm-lock.yaml ./
# --ignore-scripts: the root `prepare` (husky, a devDependency) must not run
# here; no production dependency needs an install script (verified against
# pnpm.onlyBuiltDependencies).
RUN pnpm install --frozen-lockfile --prod --ignore-scripts

# ── Web runtime ──────────────────────────────────────────────────────────────
FROM base AS web
ARG SOURCE_REVISION
ENV NODE_ENV=production \
    IMAGE_SOURCE_REVISION=$SOURCE_REVISION
LABEL org.opencontainers.image.revision=$SOURCE_REVISION \
      com.repkey.google-import-contract=final \
      com.repkey.rollout-scope=serving-final
# Re-assert the pinned AI language runtime in the serving stage: web AND worker
# (dist-worker) both execute the review-language catalogue, which fails closed on
# a drifted node/ICU/Unicode triple. Explicit here so a future `FROM` change in
# this stage cannot silently lose the base-stage assertion.
RUN node -e "const expected={node:'22.24.0',icu:'78.3',unicode:'17.0'}; for (const [key,value] of Object.entries(expected)) if (process.versions[key] !== value) throw new Error(key+' runtime drift')"
# BQC-7.7: the runtime never installs packages — strip the npm CLI shipped in
# the base image (its bundled deps carry known CVEs: grype container gate).
# node itself is untouched; corepack/pnpm shims stay for operator tooling.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
# BQC-7.7: no runtime needs a setuid/setgid helper - the process is `node`
# as a non-root user with no CAP_SYS_ADMIN. Dropping the bits removes the
# local-escalation vector named by the util-linux mount-helper CVEs
# (CVE-2026-76642 / -78408 / -78409 / -78410). The packages stay (dpkg needs
# them); only the bits go.
RUN find / -xdev -perm /6000 -type f -exec chmod ug-s {} +
# Nitro traces the application bundle; @sentry/node is deliberately external
# so the Node --import preload and the Nitro hook share one SDK instance.
# Production node_modules also supplies the worker/migrate externals (pg,
# ioredis, bullmq, pino, better-auth, drizzle-orm).
COPY --from=build /app/.output ./.output
COPY --from=build /app/dist-worker ./dist-worker
COPY --from=prod-deps /app/node_modules ./node_modules
COPY package.runtime.json ./package.json
# Predeploy migration inputs (read by dist-worker/migrate-deploy.js); the
# journal is ALSO read at runtime by the readiness/startup migration check
# (src/shared/health/readiness.ts anchors it at cwd = /app here):
COPY drizzle ./drizzle
USER node
EXPOSE 3000
# Container-level HEALTHCHECK stays on /api/health/live (continuous LIVENESS
# → restart posture); the Railway activation gate is /api/health/ready.
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.NITRO_PORT||process.env.PORT||3000)+'/api/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--import", "./.output/server/web-observability-preload.mjs", ".output/server/index.mjs"]
