import { defineConfig, type TestProjectConfiguration } from 'vitest/config'
import { resolve } from 'path'
import { storybookTest } from '@storybook/addon-vitest/vitest-plugin'
import { playwright } from '@vitest/browser-playwright'
import tailwindcss from '@tailwindcss/vite'
import { IntegrationShardSequencer } from './scripts/ci/integration-shard-sequencer'
import { storybookStoryStarts } from './scripts/ci/storybook-story-starts'
import { createPhoneWidthRecorder } from './.storybook/phone-width-recorder'
import { testEnvironment } from './src/shared/testing/test-environment'

// B0.3: Do NOT load .env here — Vitest must not inherit developer .env
// files that may point to a remote/production database. Test env vars come
// from the canonical builder (src/shared/testing/test-environment.ts, BQC-6.1)
// spread into each project env block below: deterministic non-empty values in
// a bare shell, with documented passthroughs (TEST_DATABASE_URL, REDIS_URL,
// Google credentials, ENCRYPTION_KEY) for explicit shell/CI overrides.

// The storybook browser project is included when REPKEY_STORYBOOK_TESTS=true.
// That keeps bare `vitest run` — and `pnpm test`, which scopes via
// --project=unit — from initializing the Playwright browser provider.
//
// It is deliberately NOT keyed on VITEST_STORYBOOK. `@storybook/addon-vitest`
// forwards that variable into `import.meta.env`, and `@storybook/addon-a11y`
// only THROWS on an axe violation when it reads `"false"` there — its
// `getIsVitestStandaloneRun()` check. Gating project existence on
// VITEST_STORYBOOK=true therefore made a11y report-only, which is why this
// repo used to keep the legacy `@storybook/test-runner` as the a11y gate. That
// runner does not work with Storybook 10 (its jest runtime cannot load the
// Storybook 10 config), so the two flags are now separate: inclusion here,
// enforcement left to VITEST_STORYBOOK's absence.
// Record mode rewrites the phone-width list from what the run observed, so a
// run that sees only one shard of the stories would drop every other entry.
if (
  process.env.PHONE_WIDTH_RECORD === '1' &&
  process.argv.some(
    (argument) => argument === '--shard' || argument.startsWith('--shard='),
  )
) {
  throw new Error(
    'PHONE_WIDTH_RECORD=1 needs the whole story suite: run it without --shard.',
  )
}

const storybookProject: TestProjectConfiguration[] =
  process.env.REPKEY_STORYBOOK_TESTS === 'true'
    ? [
        {
          // The storybookTest plugin transforms stories into Vitest tests,
          // runs them in headless Chromium, and merges the Storybook Vite
          // aliases from .storybook/main.ts. The setup file restores the
          // console-error failure gate around every transformed story.
          //
          // The name is set here rather than left to the plugin: the plugin only
          // force-names the project `storybook:<configDir>` when
          // VITEST_STORYBOOK is set, and that same variable disables the
          // addon-a11y hard failure. Naming it explicitly lets the CLI filter
          // stay stable while a11y still enforces.
          //
          // Tailwind is compiled here as the app compiles it (vite.config.ts is not
          // loaded by Vitest), so src/styles.css, imported by the preview, is the real
          // stylesheet: classes, container queries and the theme tokens apply, and
          // setup checks that before every story.
          extends: true,
          plugins: [
            tailwindcss(),
            storybookTest({ configDir: resolve(__dirname, '.storybook') }),
          ],
          test: {
            name: 'storybook',
            setupFiles: ['./.storybook/vitest.setup.ts'],
            env: {
              PHONE_WIDTH_RECORD: process.env.PHONE_WIDTH_RECORD ?? '',
              PHONE_WIDTH_PLATFORM: process.platform,
            },
            // The console spy is browser-global, so concurrent stories could
            // reset or restore another story's gate before its assertions run.
            maxConcurrency: 1,
            browser: {
              enabled: true,
              headless: true,
              provider: playwright({}),
              instances: [{ browser: 'chromium' }],
              // Every story's page awaits this before it renders, so the CI
              // stall guard can name a page that freezes. Without the guard,
              // as in local runs and the Storybook UI's, it does nothing.
              commands: {
                storybookStoryStarts,
                ...(process.env.PHONE_WIDTH_RECORD === '1'
                  ? {
                      recordPhoneWidthFailures: createPhoneWidthRecorder(
                        resolve(__dirname, '.storybook/phone-width-failures.json'),
                        process.platform,
                      ),
                    }
                  : {}),
              },
            },
          },
        },
      ]
    : []

export default defineConfig({
  resolve: {
    alias: {
      '#': resolve(__dirname, 'src'),
    },
  },
  test: {
    globals: true,
    // Coverage is OFF by default (bare `vitest run` / `pnpm test` stay fast)
    // and nothing in CI turns it on: the BQC-6.9 coverage gate
    // (scripts/check-coverage.mjs, `pnpm check:coverage`) was deleted on
    // 2026-09-05. These defaults shape a manual run with
    // `--coverage.enabled=true`.
    coverage: {
      provider: 'v8',
      // An explicit include makes untouched matching files part of Vitest 4's
      // report; an untested file must show as uncovered, not vanish from it.
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'src/**/*.test.ts',
        'src/**/*.test.tsx',
        'src/**/*.stories.tsx',
        'src/routeTree.gen.ts',
        'src/test-setup.ts',
        // Test-only helpers (fixtures/builders) are not production code.
        'src/shared/testing/**',
      ],
      reporter: ['text', 'json-summary'],
      reportsDirectory: 'coverage',
    },
    // A sharded integration run splits its files by recorded duration
    // (scripts/ci/integration-shard-sequencer.ts); every other run keeps
    // Vitest's own split.
    sequence: { sequencer: IntegrationShardSequencer },
    // Two isolated projects: `unit` (node integration tests, scoped via
    // `pnpm test` → `vitest run --project=unit`) and `storybook` (browser
    // component tests via @storybook/addon-vitest, scoped by the addon when
    // triggered through the dev server / MCP `run-story-tests` tool).
    projects: [
      {
        // PRE17C: Pure unit tests — no DB, no Redis. Runs in parallel
        // for fast CI feedback. Excludes repository integration tests
        // and migration verification (those need a database service).
        extends: true,
        test: {
          name: 'unit',
          environment: 'node',
          include: [
            'src/**/*.test.ts',
            'scripts/review/**/*.test.ts',
            'scripts/ci/**/*.test.ts',
            'scripts/ops/**/*.test.ts',
            'scripts/local/**/*.test.ts',
            // Build plugins registered by vite.config.ts.
            'scripts/build/**/*.test.ts',
            // The review-analysis v3 evaluation harness (contract section 8). Its
            // tests run on fakes: nothing here may reach a provider.
            'scripts/evaluation/**/*.test.ts',
            'e2e/fixtures/**/*.test.ts',
            // The e2e HELPERS are ordinary Node modules with no browser
            // dependency (polling, allowlist bookkeeping, raw SQL builders), and
            // bugs in them present as product-spec failures in the slowest job
            // in CI. `e2e/fixtures/**` was already here for the same reason.
            'e2e/helpers/**/*.test.ts',
            // REL-01: the deployed-journey target guard is a pure Node module
            // whose whole job is refusing a wrong origin. It must be unit
            // tested here — Playwright never loads it against production
            // unless the guard already passed.
            'e2e/deployed/**/*.test.ts',
            // The pure helpers behind the Storybook setup file. The setup file
            // itself only runs in the browser project, so what can be tested
            // without a browser is tested here.
            '.storybook/**/*.test.ts',
          ],
          exclude: [
            'src/**/*.integration.test.ts',
            'src/**/*.load.test.ts',
            'src/shared/db/migration-verification.test.ts',
          ],
          setupFiles: ['src/test-setup.ts'],
          pool: 'forks',
          maxWorkers: 4,
          testTimeout: 30_000,
          env: {
            // BQC-6.1: canonical deterministic test env (bare shell runs green).
            ...testEnvironment(),
            ALLOW_DESTRUCTIVE_DB_TESTS: '1',
          },
        },
      },
      {
        // PRE17C: Integration tests — need PostgreSQL. Run serially
        // (maxWorkers: 1) because tests share a database and can race
        // on TRUNCATE CASCADE.
        extends: true,
        test: {
          name: 'integration',
          environment: 'node',
          include: [
            'src/**/*.integration.test.ts',
            'src/shared/db/migration-verification.test.ts',
          ],
          setupFiles: ['src/test-setup.ts', 'src/shared/testing/integration-setup.ts'],
          // BQC-6.1: create + migrate the scratch database before the suite
          // (idempotent — fast-skips when the deploy migration state is present).
          globalSetup: ['src/shared/testing/integration-global-setup.ts'],
          pool: 'forks',
          fileParallelism: false,
          maxWorkers: 1,
          testTimeout: 30_000,
          env: {
            // BQC-6.1: canonical deterministic test env (bare shell runs green).
            ...testEnvironment(),
            ALLOW_DESTRUCTIVE_DB_TESTS: '1',
          },
        },
      },
      {
        // The capacity load test (`pnpm test:load`): real PostgreSQL and Redis,
        // real wall-clock time, minutes to an hour per scenario. It is in
        // neither `unit` nor `integration`, so no CI job picks it up; a person
        // runs it, on an otherwise idle machine, against its own scratch
        // database. Same environment as `integration`, one file at a time.
        extends: true,
        test: {
          name: 'load',
          environment: 'node',
          include: ['src/**/*.load.test.ts'],
          setupFiles: ['src/test-setup.ts', 'src/shared/testing/integration-setup.ts'],
          globalSetup: ['src/shared/testing/integration-global-setup.ts'],
          pool: 'forks',
          fileParallelism: false,
          maxWorkers: 1,
          // A scenario lasts as long as the work it measures; each test sets its
          // own limit, this one only bounds a hook or a test that sets none.
          testTimeout: 3 * 60 * 60_000,
          hookTimeout: 30 * 60_000,
          env: {
            ...testEnvironment(),
            ALLOW_DESTRUCTIVE_DB_TESTS: '1',
          },
        },
      },
      ...storybookProject,
    ],
  },
})
