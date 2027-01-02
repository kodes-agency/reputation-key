# BQC-7.7 — Supply-chain and Security CI Policy

**Date:** 2026-07-31
**Owner:** Bozhidar Denev (team label in machine-readable exception files: `platform`)
**Scope:** every supply-chain/security gate that runs in CI, its severity
threshold, and its exception/expiry rules. BQC-8 reruns these same gates
against the release candidate; this document is the single scan policy.

## The one hard rule

Master plan §5 rule 9 (`master-plan.md`): **no required soft gates** — a
required scan never uses `continue-on-error`, never fails log-only, and never
hides behind an unowned exception. Every gate below fails the job (non-zero
exit / failed action) and therefore blocks the PR. There is no
`continue-on-error` anywhere in `.github/workflows/`.

## The AI review workflow is not a gate

`.github/workflows/review.yml` (`security`, `control-vs-ceremony`) reports
findings and is deliberately **not** in `main`'s required checks — a bot
approving a bot's work protects nothing, so it exits non-zero and stays
informational. This is the settled end state (owner decision, 2026-09-28), not
a deferral: the jobs do not become required once the credential works again,
so a lapsed credential can never block every merge.

Since 2026-09-22 both jobs fail on every branch, Dependabot's included, with
`401 OAuth access token is invalid`: the repository's `CLAUDE_CODE_OAUTH_TOKEN`
secret has expired. The workflow accepts either that token or
`ANTHROPIC_API_KEY`, and the `credentials` job passes because the secret is
present, not because it still works. To restore the review: re-run
`/install-github-app`, or mint a token with `claude setup-token` and update the
secret. Until then, treat those two red checks as a known, non-blocking failure
and do not read them as a review verdict.

## Gate inventory

| Gate                                     | Where (step / job)                                                       | Script / action                                                                             | Threshold (fails on)                                                                                              | Artifact / output                                |
| ---------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| Dependency vulnerability audit           | `typecheck` job, step "Dependency vulnerability audit"                   | `pnpm check:dependency-audit` → `scripts/check-dependency-audit.mjs`                        | prod tree: **high+critical**; full tree: **critical** (dev highs are printed, not failed); an unreadable audit    | Step log (advisory ids, paths, patched versions) |
| Secret scanning (new commits)            | `secrets` job, step "Gitleaks"                                           | `docker run zricethezav/gitleaks@<digest> git /repo` (fetch-depth: 0)                       | **any** finding in the commits the event adds — PRs scan `base..head`, pushes to main `before..sha`               | Step log (redacted findings)                     |
| Static security analysis — oxlint        | `lint` job, step "Lint"                                                  | `eslint-plugin-security` (Oxlint JS plugin) recommended as **errors** in `oxlint.config.ts` | any recommended-rule finding on production code                                                                   | Step log                                         |
| Static security analysis — CodeQL        | `codeql.yml` workflow (push/PR to main + weekly)                         | `github/codeql-action` init+analyze, `security-extended` queries                            | analysis **failure** fails; findings become code-scanning alerts                                                  | SARIF → Security tab (code scanning)             |
| License policy                           | `typecheck` job, step "License policy"                                   | `pnpm check:licenses` → `scripts/check-licenses.mjs`                                        | any prod/dev dependency license not allow-listed or excepted                                                      | Step log (full inventory per tree)               |
| Lockfile integrity                       | every job that installs                                                  | `pnpm install --frozen-lockfile` (ci.yml, Dockerfiles)                                      | install fails on lockfile/manifest drift                                                                          | —                                                |
| Pinned actions/images                    | `typecheck` job, step "Action/image pin policy"                          | `pnpm check:action-pins` → `scripts/check-action-pins.mjs`                                  | any `uses:` not full-SHA + `# v…` comment; any `image:` not digest-pinned                                         | Step log                                         |
| Build-secret delivery                    | `typecheck` job, step "Container image inventory and coverage policy"    | `pnpm check:container-images` → `scripts/ci/check-container-image-policy.ts`                | any secret-shaped **name** declared as `ARG` or passed as `--build-arg`; any `--secret id=…` no Dockerfile mounts | Step log                                         |
| SBOM — source                            | `probes` job, steps "Generate SBOM" + "Upload SBOM"                      | `anchore/sbom-action` (SPDX-JSON, source scope) — BQC-7.1                                   | generation failure                                                                                                | `source-sbom-spdx` artifact, 30d                 |
| SBOM — images                            | `image-scan` job                                                         | pinned Syft CLI (`image:`, SPDX-JSON; one inventory/image)                                  | generation failure                                                                                                | `image-sboms-spdx` artifact, 30d                 |
| Container/image + artifact-content scan  | `image-scan` job, step "Vulnerability scan images (grype)"               | pinned Grype CLI (`sbom:`, `.grype.yaml`, hard fail)                                        | **high+critical** (`--fail-on high`)                                                                              | per-image SARIF files; step log table            |
| Scan exception expiry                    | `typecheck` job, step "Container image inventory and coverage policy"    | `pnpm check:container-images` → `scripts/ci/grype-exception-expiry.ts`                      | any `.grype.yaml` rule past its `expiresAt` date or with no readable date, and any line the reader cannot place   | Step log                                         |
| Production dependency/prune verification | `image-scan` job, step "Smoke images"                                    | per-image inline shell over the classified image list                                       | any runtime-contract failure or sentinel devDependency in `/app/node_modules`                                     | Step log                                         |
| Migration artifact consistency           | `integration` job, steps "Predeploy migration parity" + "Schema drift …" | `pnpm db:migrate-deploy` (BQC-7.1) + `pnpm check:schema-drift`                              | parity divergence / model↔catalog drift / journal entry out of order                                              | Step log                                         |
| Migration journal append-only            | `lint` job, step "Lint"                                                  | `pnpm check:migration-journal` → `scripts/check-migration-journal.ts`                       | a journal entry already on `main` moved, changed or gone; an entry out of order                                   | Step log                                         |

**Artifact-content scanning — interpretation:** each classified descriptor is
an artifact that actually runs or supports acceptance. The promoted web and
worker descriptors build the same application content (`.output` plus
`dist-worker`), while provider Redis carries its hardened upstream runtime. The
CI-only sandbox contains only its prebuilt support bundle and required runtime
dependencies. Scanning all four images with Grype therefore covers the shipped
OS packages, bundles, and production `node_modules`. The source-tree SBOM plus
the four image SBOMs cover both sides of the build without treating non-promoted
tools as production.

The `image-build` matrix has a web row and a support row. Web and worker
share one build tagged twice; provider Redis and the CI-only sandbox build in
the support row. The scan and browser jobs load the resulting archives so they
exercise the same bytes. `image-scan` smokes, inventories and scans every
classified descriptor, then stages the three production images under unique
`ci-run-<run>-<attempt>` tags. Only the `image` aggregate, after both image jobs
succeed and all three digests validate, creates immutable source-SHA tags on
main pushes and writes the digest map. The sandbox stays CI-only.

## Severity and exception policy

### Thresholds

- **Dependency audit:** production dependencies fail at **high** (they ship in
  the images). The full tree (incl. dev tooling) fails at **critical**; dev
  highs are printed on every run for visibility and are expected to burn down
  via Dependabot (B0.4) — they are tooling-only and cannot reach production
  (proven by the prod-prune gate). Rationale for not gating dev at high: the
  current reality is 11 dev-only highs in abandonware-adjacent tooling chains
  (storybook/jest, shadcn CLI) with no production exposure; a hard
  dev-high gate would force immediate risky overrides for zero runtime gain.
  Revisit at the quarterly review.
- **Dependency audit that could not be read:** the gate passes only on an
  audit report it could read. pnpm answers a failed request (registry
  unreachable, a 4xx or 5xx, a body that is no audit report) with exit 1 and
  an error object on stdout, which is also how it exits when it found
  something, and until 2026-10-13 the gate read that object as "no
  advisories" and printed OK. Now a run fails with exit 2 and
  `the <scope> audit could not be read` when pnpm reports an error, prints
  anything but a report, leaves out the advisories or the count of a severity
  the run fails on, lists an advisory whose severity the gate cannot rank,
  counts a vulnerability of a severity the run fails on while listing no
  advisory of that severity (the counts are what pnpm's exit status follows,
  the advisories are what the gate judges, so a counted severity with nothing
  listed is an advisory the gate was never shown), or exits with a status
  that disagrees with the report's own counts (pnpm 10.6.5 exits 1 when they
  add up to anything and 0 when they add up to nothing; a pnpm upgrade that
  changes this turns the gate red on the upgrade itself). Exit 1 stays what
  an advisory or an exception that breaks the policy gets. No exception
  covers an unread audit and none is judged in that run; what the run before
  it found is still printed. pnpm retries a refused connection and a 5xx
  twice on its own, about 70 seconds in all (measured 2026-10-13), so by the
  time the gate fails the registry has been asked three times: rerun the job
  when it answers. There is no switch that skips the audit; one would be the
  soft gate the hard rule forbids.
  `scripts/ci/check-dependency-audit.test.ts` runs the gate against each
  recorded failure and against the real pnpm with an unreachable registry.
- **Secrets:** any finding fails — secrets have no acceptable severity.
- **CodeQL:** analysis failure fails the workflow; query findings land as
  code-scanning alerts (Security tab) and are triaged there. (Branch/ruleset
  wiring to fail PRs on new alerts is platform configuration, not workflow
  YAML — see the platform notes.)
- **Licenses:** allow-list is absolute; anything outside it needs a reviewed,
  dated exception.
- **Grype:** high+critical fails every classified image scan.
- **eslint-plugin-security:** recommended ruleset as errors on production
  code, run as an Oxlint JS plugin from `oxlint.config.ts`; deliberate rule deviations documented below.

### Exception schema and expiry

Machine-readable exception files live in `security/`:

- `security/audit-exceptions.json` — dependency audit exceptions:
  `{ id (GHSA/CVE/url), scope ("prod"|"full"), owner, reason, expiresAt (ISO date) }`
- `security/license-policy.json` — `allowed` list + `exceptions`:
  `{ package (exact or trailing "*"), license, scope ("prod"|"dev"|"both"), owner, reason, expiresAt }`
- `.grype.yaml` — grype ignore rules; every entry carries
  `# owner / reason / expiresAt` comments directly above it (grype has no
  native expiry field). A comment block governs the rules that follow it up to
  the next blank line or comment block, and must name exactly one
  `expiresAt: YYYY-MM-DD`. The file has one accepted shape: a plain top-level
  `ignore:` key with nothing after it, then one `- ` item per rule on its own
  line.

Rules, enforced by the gates themselves:

1. **Expired exceptions FAIL the gate.** The audit and license scripts compare
   `expiresAt` to the run date, and `pnpm check:container-images` does the
   same for `.grype.yaml` (`scripts/ci/grype-exception-expiry.ts`): it reads
   the date from the comment above each rule and fails the day after it, or
   when a rule has no readable date. It reads lines, not YAML, while grype
   honours a rule in any shape YAML allows, so it fails closed: a flow list
   (`ignore: [...]`), an alias, a quoted or otherwise unusual top-level key,
   and any line inside the list that is neither a `- ` item nor indented under
   one are violations, not "no rule here". An exception is valid through its
   `expiresAt` day in UTC. The check runs with no commit, so a date that
   passes turns the `typecheck` job red on `main` and on every open pull request
   until the exception is removed or renewed. When a date is fewer than 10 days
   away, the license and image checks still pass and print a `::warning`, which
   GitHub shows on the run page.
2. **Stale audit exceptions FAIL** (an exception matching no firing advisory
   must be deleted with the fix). Stale license exceptions WARN only, because
   os/cpu-conditional packages legitimately appear per-platform.
3. **Zero exceptions is the target.** Fix the dependency/image first; an
   exception is a reviewed, dated debt record, not a silencer.
4. **Review cadence:** every exception is re-justified at least quarterly
   (dates are set ≤ ~3 months out), and the full exception set is re-audited
   during BQC-8 release-candidate promotion.
5. **`security/audit-exceptions.json` is the only route for a dependency
   audit exception.** pnpm has one of its own: an advisory named in
   `pnpm.auditConfig.ignoreCves` or `pnpm.auditConfig.ignoreGhsas` of
   `package.json` is dropped from the advisories `pnpm audit` prints, and its
   count stays. Such an entry has no owner, no reason and no expiry and the
   register never sees it, so the gate fails (exit 1, before any audit runs)
   on a manifest that carries either list. Measured with pnpm 10.6.5 on
   2026-10-13: with two production Highs, one named there and the other
   excepted in the register, the gate printed OK until this rule existed.

### Current exceptions (2026-09-07)

- Dependency audit: **none** (empty file). Prod tree: 0 high/critical
  (1 moderate + 2 low, esbuild dev-server issues via `better-auth →
  drizzle-kit` — build tooling, reported). Full tree: 11 high, 0 critical —
  all dev tooling (storybook/jest `brace-expansion`, `@tanstack/devtools-vite`
  `shell-quote`, shadcn CLI `fast-uri`/`postcss`, `sharp`, eslint
  `brace-expansion`); printed every run, burning down via Dependabot.
- Licenses: 5 reviewed entries — `lightningcss*` (MPL-2.0, build-time CSS
  transformer), `caniuse-lite` (CC-BY-4.0, build-time data), `axe-core`
  (MPL-2.0, dev-only a11y engine), `@sentry/cli*` (FSL-1.1-MIT, dev-only
  source-map uploader), and `@img/sharp-libvips-*` (LGPL-3.0-or-later,
  prebuilt libvips for sharp, shipped in the web image). Each carries
  owner/reason/expiry in `security/license-policy.json`. The first four were
  re-reviewed on 2027-01-02 and expire 2027-03-31.
- Grype: 25 Debian trixie CVEs and one Alpine CVE across 30 rules in `.grype.yaml`
  (each with owner/reason/expiry, all renewed on 2027-01-02 to 2027-03-31
  because no trixie or Alpine 3.21 fix existed; the Go-stdlib entries for
  esbuild CLI binaries were removed on 2026-11-25 when no scanned esbuild
  carried one). The base
  moved to `node:22-trixie-slim` (Debian 13) on 2026-09-07. Node 22.23.2's
  CVE-2026-111497 (Critical, known-exploited), CVE-2026-105482 (High) and
  CVE-2026-106072 (Medium) then failed the gate with a fix available, so the
  pin moved to `node:22.23.4-trixie-slim` on 2026-10-29, to
  `node:22.23.5-trixie-slim` on 2026-11-19 (CVE-2026-123864, -123865, -123866
  and -123872, all High) and to `node:22.24.0-trixie-slim` on 2026-12-18
  (CVE-2026-143941, -143942, -143943 and -143948, all High) — fixed, not
  excepted.
  The one fixable class the trixie base shipped with — OpenSSL 3.5.6 (nine
  CVEs, two Critical) —
  is fixed by pinning `libssl3t64`/`openssl-provider-legacy` to
  `3.5.10-1~deb13u1` in every base stage, not excepted (bumped from
  `~deb13u2` to `3.5.7-1~deb13u3` on 2026-09-30 for DSA-6531-1, whose three
  High CVEs — CVE-2026-72897 / -84782 / -84784 — failed every image scan once
  grype's database listed them, and from `3.5.7-1~deb13u3` to
  `3.5.10-1~deb13u1` on 2026-12-04, when trixie-security withdrew the former
  and the pin's install started failing with "Version not found"). The
  nine High CVEs excepted against 3.5.7 (CVE-2026-107496, -88823, -95691,
  -95692, -107493, -124709, -84786, -121482, -107494) are named in the
  3.5.10-1~deb13u1 Debian changelog; grype reported them against 3.5.10 as
  won't fix until its database of 2026-12-18 stopped, and their entries were
  removed that day. The same three
  are fixed in the provider Redis by
  installing Alpine's `libssl3`/`libcrypto3` 3.3.7-r2 over the pinned
  upstream build until upstream rebuilds on it. Two more entries,
  CVE-2026-102010 and CVE-2026-95619 (gcc-14 runtime libraries), are fixed
  only in forky/sid; the second is scoped to version 14.2.0-19. On 2026-11-25
  glibc `2.41-12+deb13u5`
  (CVE-2026-19499, CVE-2026-5435) and zlib `1:1.3.dfsg+really1.3.1-1+deb13u1`
  (CVE-2026-85091) turned out to be fixed in trixie, so every base stage pins
  them exactly and their entries are gone, as are the entries that no longer
  match anything in the scanned base. On 2026-12-09 the base moved to glibc
  `2.41-12+deb13u6` (trixie-security), which closes CVE-2026-136270 and,
  per its changelog, CVE-2026-84243; that day's grype DB also added
  CVE-2026-146837 and CVE-2026-146838, `<no-dsa>` and unfixed in
  trixie, so they are excepted. The gettext entry was removed on
  2026-12-18, when grype's database stopped matching CVE-2026-84243 against
  deb13u6. That day's database also reported shadow 1:4.17.4-2 (`login.defs`,
  `passwd`; CVE-2026-150246, High, fixed in trixie-security), which every
  base stage now pins at 1:4.17.5-0+deb13u1, and four findings with no
  trixie fix: perl-base CVE-2026-151128 and CVE-2026-151129 (Critical,
  Module::Load) and CVE-2026-148636 (High, CPAN::Meta::YAML), and
  libsqlite3-0 CVE-2026-119586 (High, the sqlite3 shell's `.recover`). They
  are excepted: neither perl module and no sqlite3 shell is installed in any
  scanned image. grype's database of 2026-12-19 added libsqlite3-0
  CVE-2026-154739 and CVE-2026-154740 (High, FTS5 heap overflows), unfixed
  in every Debian release; they are excepted on the same grounds as the
  other sqlite entries. On 2026-12-31 the scan added CVE-2026-120664 and
  CVE-2026-72896 on libssl3t64 and openssl-provider-legacy, plus CVE-2026-159452
  on libsqlite3-0. Debian has postponed the OpenSSL fixes and lists no trixie
  fix for SQLite. These five package and version matches should be removed
  early if fixed packages ship. The Redis image
  also carries CVE-2026-157324 on busybox, busybox-binsh and ssl_client
  1.37.0-r15. Alpine 3.21 has no fixed package as of 2027-01-02. The image
  runs Redis and does not use BusyBox httpd or CGI. These three exact
  matches come out early with a package fix.
  The families Debian
  marks won't-fix (perl-base, glibc, util-linux, ncurses, libacl,
  sqlite) are the same on trixie as they were on bookworm; their
  reachable surface stays removed (npm CLI stripped, setuid/setgid bits
  dropped, runtime `node` built `shared_zlib: false`). A new entry needs the
  finding named (package, CVE, grype's identity line) plus owner/reason/expiry.

## Per-gate notes

### Lockfile integrity

`pnpm install --frozen-lockfile` IS the lockfile-integrity gate: CI
and every Node-based Dockerfile (full and production-only stages)
install frozen, so a hand-edited lockfile or an out-of-sync manifest fails
the build. `package.json#packageManager` (pnpm@10.6.5) + corepack pin the
installer itself.

### Pinned actions and images

Convention since BQC-7.1, now **enforced** by `check:action-pins`: every
`uses:` is `owner/repo@<40-hex-SHA> # vX.Y.Z`; every workflow `image:`
(service containers: postgres, redis) is digest-pinned with a tag comment;
both gitleaks invocations (`secrets`, `secret-history.yml`) pin `zricethezav/gitleaks:vX@sha256:…`. The Docker
base images (`node:22.24.0-trixie-slim@sha256:…`) are digest-pinned in the Dockerfiles.
`uses:` under a step's `with:` (e.g. the locally-built `repkey-web:ci` handed
to the SBOM/scan actions) is not a registry reference and is out of scope —
the actions consuming them are themselves SHA-pinned.

### Build secrets (BuildKit secret mounts)

**A Docker build argument is not a secret.** Docker documents `ARG` /
`--build-arg` as unsafe for credentials because the VALUE is retained: in the
history of the stage that declares it (`docker history`, `docker image
inspect`), in SLSA provenance attestations, which record the build-argument set
for the whole build, and in build-cache metadata — here a `type=gha` cache
shared across every branch build. For this repository's GHCR packages, "anyone
who can inspect the image" means anyone at all: the repository is public.

`SENTRY_AUTH_TOKEN` was passed that way from the introduction of the Sentry
source-map upload until **2026-09-24** (`Dockerfile` build stage `ARG
SENTRY_AUTH_TOKEN`; ci.yml step "Build grouped images").

**How bad it actually was — stated precisely, not dramatically.** The `ARG` sat
in the intermediate `build` stage, not in the final `web` stage, and CI exports
with `--load` + `docker push` (no `--push`, no `build-push-action`), so buildx
attached no provenance attestation and the published manifests most likely never
carried the value. That is a property of the current wiring, not a control:
moving the `ARG` one stage down, or switching the export to `--push` or
`docker/build-push-action` (which enables provenance by default), publishes it
immediately, with nothing in CI objecting. The value was also handed to the
BuildKit frontend on every branch build, including builds whose cache is shared.
Treat it as an exposure that was one refactor from being real. Since 2026-09-24:

- the Dockerfile mounts it for exactly one RUN —
  `RUN --mount=type=secret,id=sentry_auth_token`, read from
  `/run/secrets/sentry_auth_token` and exported only into the environment of
  `pnpm build`. The mount is bound to that RUN, so it enters no layer, no
  history, no provenance and no cache export;
- CI passes `--secret "id=sentry_auth_token,env=SENTRY_AUTH_TOKEN"` and only
  when the repository secret is non-empty;
- `SENTRY_ORG` / `SENTRY_PROJECT` stay build arguments. They are repository
  **variables**, they name the release rather than authenticate it, and they
  are already visible in the uploaded release metadata.

**A missing secret is a skip, not a failure.** Local builds and fork PRs have
no token: the mount is then absent or empty, the Dockerfile never exports the
variable, `vite.config.ts` logs `[sentry] SENTRY_AUTH_TOKEN is unset; skipping
source-map upload`, and the image builds normally without an upload. Nothing
echoes the value — the RUN text carries the path, not the token, and no wrapper
script traces it.

**Cache nuance:** because the token is no longer part of the build-argument set,
it is no longer part of the layer cache key either. A cache hit on the build
RUN therefore reuses a prior build's output and performs no upload. That is the
correct trade (the alternative is publishing the token); when a release must
carry fresh maps, bust the build stage rather than reintroducing the argument.

**Railway builds:** `railway.json` declares `builder: DOCKERFILE`, and Railway
passes service variables into a build as build arguments — so a Railway-built
image would have baked the token the same way if the variable were set there.
It now cannot: the Dockerfile reads only the secret mount, which Railway does
not provide, so a Railway build simply skips the upload. Production is not
affected — the release path connects the CI-built, scanned digest and never
rebuilds a working tree.

**Owner action, recommended:** rotate the Sentry auth token in the Sentry
organization and update the `SENTRY_AUTH_TOKEN` repository secret. The audit
above says the value probably never reached a published manifest, but "probably
never published" is not a rotation argument: the token was distributed to every
branch build for months, and a leak cannot be walked back once something has
pulled it. The token's only capability is uploading source maps to one project,
so rotation is cheap.

**Why it stood for so long:**
The closed-beta CI image delivery record (out of the tree, in git history:
`git show 944895e91:docs/archive/2026-09-lean/operations/closed-beta-ci-image-delivery.md`)
records the image-secret audit that accepted it — "build-time arguments such as
`SENTRY_AUTH_TOKEN` … are confined to discarded builder stages". That audit
asked the right question of the wrong surface: it checked the final image's
history, which is where a build argument is _least_ likely to appear in a
multi-stage build, and read a clean result as a property of build arguments
rather than of this particular stage layout. Its own closing instruction —
"re-run that check whenever a Dockerfile starts consuming a new build
argument" — is now an executable gate instead of a reminder.

**The gate:** `check:container-images` fails on any `ARG` in a classified
Dockerfile, and any `--build-arg` in the CI build step, whose NAME matches
`TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|CREDENTIAL(S)|KEY|APIKEY` as a
`_`-delimited word, and on any `--secret id=…` the workflow passes that no
classified Dockerfile mounts (a rename on one side would otherwise silently
disable the upload while CI stayed green). The gate matches on the name, never
on a value. A genuinely non-secret name that trips it is an exception decision
under the rules above — not a reason to widen the pattern.

### Dependabot (B0.4)

`.github/dependabot.yml` covers npm, GitHub Actions, and every distinct
Dockerfile directory weekly. All current custom-named Dockerfiles are in `/`;
`check:container-images` requires a new Docker ecosystem directory entry if
that inventory expands elsewhere. Dependabot is the burn-down engine for
dependency, action, and base-image updates; the gates above are the enforcement
floor (they do not depend on Dependabot firing).

**Exactly pinned, deliberately:** `better-auth` carries no range (`1.7.16`, not
`^1.7.16`). `/api/auth/*` serves an allow list of better-auth's OWN routes and
refuses every other request at the HTTP boundary
(`src/routes/api/auth/-provider-routes.ts`): the raw organization reads and
writes, self-service `/sign-up/email`, and `/send-verification-email`, whose
per-address limit only the app-owned `resendVerificationEmail` enforces.
`src/routes/api/auth/-provider-routes.test.ts` enumerates the configured
provider's endpoints and fails on a route that is neither allowed nor refused on
purpose, so a bump that adds, renames or removes a route is caught. It cannot
see an allowed route that kept its path and changed what it returns or writes.
The colocated route test therefore also pins the version and fails on any move:
on a Dependabot bump, classify whatever the drift guard reports, re-read the
handler of each allowed route against the reason written beside it, then move
`VERIFIED_BETTER_AUTH_VERSION`.

### CodeQL / GHAS platform note

The repository is **public**, so code scanning is free and CodeQL is wired as
`.github/workflows/codeql.yml` (javascript-typescript, `security-extended`,
push/PR to main + weekly cron, SARIF upload via the pre-provisioned
`security-events: write` permission). If the repo ever goes private without
GitHub Advanced Security, the workflow would 403 — at that point either
enable GHAS (platform setting) or remove the workflow; do NOT downgrade it to
`continue-on-error`. Failing PRs on _new_ alerts (vs analysis failure) is a
branch-ruleset setting ("code scanning results" required check) — platform
configuration to be flipped during BQC-8 hardening, noted here so it is not
silently lost.

### GitHub merge and production-environment controls

**Historical platform readback, 2026-09-27 22:12 UTC (GET only; job names reflect that date):**

```
GET /repos/kodes-agency/reputation-key/branches/main/protection
   -> required_status_checks: strict true, contexts check, docker, e2e,
      secrets, audit, Analyze (javascript-typescript) (all GitHub Actions)
      enforce_admins true; required_linear_history true
      allow_force_pushes false; allow_deletions false
      required_pull_request_reviews absent; required_conversation_resolution false
GET /repos/kodes-agency/reputation-key/rulesets
   -> []
GET /repos/kodes-agency/reputation-key/environments
   -> "reputation-key / google-closed-beta", "reputation-key / staging":
      protection_rules [], deployment_branch_policy null, can_admins_bypass true
```

**What is enforced.** A pull request cannot merge until all required checks
listed below pass on a branch that is up to date with `main`, and a direct push is rejected unless
its commit already carries them. Admins are included: `enforce_admins` has been
on since 2026-09-06, when a direct push was shown to fail with
`GH006 … required status checks are expected`
([`docs/archive/LEAN_TRANSFORMATION_PLAN.md`](https://github.com/kodes-agency/reputation-key/blob/docs-archive-2026-11-05/docs/archive/LEAN_TRANSFORMATION_PLAN.md), "Review is reinstated"). History
must stay linear, and `main` cannot be
force-pushed or deleted. `ci` and `image` are `always()` aggregates that fail
on any failed, cancelled or skipped dependency. `ci` gathers `lint`, `typecheck`,
`unit`, `integration`, `probes`, `browser`, `populated-upgrade` and
`guest-quality`; `image` gathers `image-build` and
`image-scan`. The remaining required contexts are `ci`, `image`, `secrets`,
`audit` and `Analyze (javascript-typescript)`, with strict mode kept on. `audit`
is the Fallow workflow job, and `Analyze (javascript-typescript)` is CodeQL.
`storybook-test` still renders component stories and runs play functions and axe.

**Image publication and verification.** Dispatch on a branch
(`gh workflow run ci.yml --ref <branch>`) and, once it finishes, run
`pnpm ops deploy-ci-images --verify-only --run <run id>`. It applies a deploy's
acceptance rules to the dispatched run's digest map, fails on a missing or
failed job, reads GitHub only and deploys nothing. A deploy still reads only a
main push run's map: `image-scan` stages scanned production digests, and `image`
is the sole map writer. On main pushes, `image` preflights the complete set and
existing commit tags, promotes by digest, and reads back every final tag before
writing the map. Dispatch writes a distinct verification map and never tags a
commit; pull requests never publish. Production maps name `image` as their
producer for rerun checks; historical maps without that discriminator still
validate against the original image jobs for rollback.
`guest-quality` (guest page geometry, reduced motion, LCP and CLS) decides from
the changed paths in `scripts/ci/guest-quality-scope.sh` and succeeds at once
when no guest path changed, so a pull request never waits on it; a manual run
always runs the checks.
Firefox, WebKit and the iOS viewport run weekly
in `browser-matrix.yml` instead of on every pull request.

**What is not enforced.** Each of these is a repository-owner decision:

- no pull-request or review requirement, and no conversation resolution;
- not required checks: `security` and `control-vs-ceremony` (`review.yml`; see
  "The AI review workflow is not a gate" above), and `storybook-test`;
- no ruleset, so no "code scanning results" rule: CodeQL blocks a PR only when
  analysis fails, not on a new alert;
- neither environment has protection rules or a branch policy, and both allow
  admin bypass, so neither gates a deployment. The `production` environment
  (ID `19948405265`) that this section used to describe no longer exists.

This section previously reported (readback 2026-08-21) that `main` had no
branch protection and every gate was advisory.
[`docs/archive/LEAN_TRANSFORMATION_PLAN.md`](https://github.com/kodes-agency/reputation-key/blob/docs-archive-2026-11-05/docs/archive/LEAN_TRANSFORMATION_PLAN.md) records that by 2026-09-06
protection with these checks was in place but
`enforce_admins` was false, so pushes bypassed it until then.

**Lesson for this section specifically:** a platform readback is evidence with
an expiry date, not a permanent fact. Recording one as "Verified <date>" and
then reading it later as a standing guarantee is how a repository ends up
believing it has controls it does not have. Release validation must query
GitHub again and compare the exact rule/check set; the same applies to the
environments, which do not by themselves prove a Railway deployment uses them.

### eslint-plugin-security triage (deliberate deviations)

`eslint-plugin-security@4.0.1` recommended rules (13, as an Oxlint JS plugin) run as **errors** on
`src/**/*.{ts,tsx}`. Initial wiring produced 374 findings; triage outcome:

- `security/detect-object-injection` — **off** (222 findings, all sampled
  false positives: typed-union record lookups like
  `PERMISSION_CAPABILITY[permission]` and numeric array indices like
  `hops[clientIndex]`; the rule cannot distinguish them from user-controlled
  keys). Prototype-pollution mitigation in this codebase is zod-validated
  server boundaries + exhaustive-map `Object.hasOwn` guards (e.g.
  `capability-for-permission.ts`), not this rule. Documented in
  `oxlint.config.ts` next to the setting.
- Test files (`**/*.test.*`, `test-setup`, `src/shared/testing/**`) — whole
  ruleset **off** (227 findings, all false positives: test code processes no
  untrusted input — fixture fs walks, in-memory repo indexers).
- 8 `detect-unsafe-regex` + 3 `detect-non-literal-fs-filename` production
  findings — individually reviewed false positives (anchored/bounded
  patterns; repo-constant/server-constant paths); each site carries an inline
  per-line disable with `BQC-7.7 (owner: platform)` + reason.
- All 14 `detect-non-literal-regexp` findings were in test files (covered by
  the test relaxation).

### License policy details

Inventory is `pnpm licenses list --json` per tree (verified on pnpm 10.6.5).
Allow-list: MIT, ISC, BSD-2-Clause, BSD-3-Clause, Apache-2.0, 0BSD, CC0-1.0,
BlueOak-1.0.0, MIT-0, Python-2.0, Unlicense, WTFPL. License **expressions**:
`A OR B` passes when any operand is allowed (we elect it); `A AND B` passes
only when every operand is allowed. The inventory is platform-dependent for
os/cpu-conditional optional packages (e.g. `@img/*-linux-x64` exists on CI,
not on macOS dev machines) — hence trailing-`*` package patterns and
warn-only stale exceptions.

### Container scanning details

`anchore/scan-action` runs grype against every locally built classified image with
`fail-build: true`, `severity-cutoff: high`, pinned `grype-version`. Fixes
land before exceptions: the base digest is bumped deliberately (documented in
the Dockerfile headers) and the **npm CLI is stripped from runtimes that do not
execute package management** (the runtime never installs packages — this cleared all six
npm-bundled findings, including a Critical `tar` advisory). What remains in
`.grype.yaml` covers 26 findings without a package fix in Debian trixie or
Alpine 3.21. SARIF output uploads to code scanning.

### Secret scanning details

gitleaks runs via the official image pinned by digest (`gitleaks-action` is
deliberately not used — it requires an organization license key), in a
separate `secrets` job (not a step in `ci`) so the signal stays distinct
in branch protection and runs in parallel without a pnpm install. Checkout
uses `fetch-depth: 0`. `.gitleaks.toml` extends gitleaks' default rules, and
`scripts/ci/secret-scan-range.sh` picks the commits to scan by event:

- **Pull requests:** `<base sha>..<head sha>` — every commit the PR adds.
- **Pushes to main:** `<before>..<sha>` — every commit in the push. A missing,
  all-zero or unknown `before`, and a manual run, scan only the pushed commit.
- **Weekly** (`secret-history.yml`, also dispatchable): all fetched refs, with
  a 30-minute timeout. It is not a required check: a finding turns that run
  red, and neither merges nor deploys wait for it.

The required job judges only new commits: a finding already in history cannot
be rewritten away, and judging it on every run would keep `main` red. History
is covered by the weekly run. A finding in a scanned range fails the job; the
log lists rule, file, line and commit, with the secret redacted.

Findings the weekly run has already judged are listed in `.gitleaksignore` by exact
fingerprint (`commit:file:rule:line`), so any new finding still turns the run red.
The first run (2026-11-09) found 142 `google-resource-name` matches in old tests
and docs; every one was a synthetic fixture, not a real Google identifier.

The allowlists clear known placeholders. Two generated artifacts
(`.fallow/cache.bin`, `graphify-out/graph.json`) are skipped by path to keep
scans short. Every other entry needs **both** a path and a value: content
digests in migrations (matched by key name and 64-hex shape, so a new repin
needs no entry), the exact test tokens and fixtures, detector fixtures, CI
dummies, environment variable names, documentation examples and one throwaway
design-tool session ID. No directory is excluded wholesale, so a fixture can
move between files while a new value in the same file is still reported. For a
new fixture, put `gitleaks:allow` in a comment on its line rather than adding
an entry. A real credential is rotated and removed, never allowed. Public text
about a finding gives counts only.

### Migration artifact consistency

Two named gates in the `integration` job back to back: "Predeploy migration
parity" (BQC-7.1 — deploy runner converges instantly against the manually
migrated DB) and "Schema drift (model ↔ migrated catalog)"
(`pnpm check:schema-drift` — the semantic comparator against the same
migrated database). Drift or divergence fails the job.

Both migrate an empty database, where the journal's array order is all that
counts. A deployed database is not empty: it applies an entry only when its
`when` is above the newest applied row. `pnpm check:migration-journal`, run by
the "Lint" step with no database, covers that side. It checks the file's own
order, then compares it with the journal at the merge base with `main`: an
entry already there must be unchanged and at the same position, so a new
migration can only be appended. Without the comparison, a rebase that keeps the
new entry before the one `main` gained passes every gate above and, at deploy,
runs `main`'s migration twice and skips the new one.

## Alert wiring (`security.scan`)

These gates are the `security.scan` signal source (see
`docs/operations/runbooks.md` alert table): a red gate fails the GitHub check
→ branch protection blocks merge → the check failure notifies on-call through
the repository's GitHub notification routing. There is deliberately no
app-level alert dispatcher for it (CI red is pre-deploy evidence, not a
production signal).
