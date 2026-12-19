import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { createFixtureBatch, LINT_BATCH_TIMEOUT_MS } from '../oxlint-fixtures.mjs'

const ROOT = resolve(import.meta.dirname, '../..')
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8')

// Every fixture goes to Oxlint in one run: `fixture` queues one while the file
// is collected, at a numbered sibling of the path when an earlier fixture holds
// it (the folder decides which rules apply, not the name), and returns its place.
const batch = createFixtureBatch()
const fixture = (file: string, source: string) => batch.queueFresh(file, source)

beforeAll(() => {
  batch.lint()
}, LINT_BATCH_TIMEOUT_MS)

/** The rule ids a fixture drew, so a rule's presence is shown by what it reports. */
const fired = (place: number): string[] =>
  batch.diagnostics(place).map(({ ruleId }) => ruleId)

const fallowConfig = JSON.parse(read('.fallowrc.json')) as {
  entry: string[]
  ignorePatterns: string[]
  ignoreExports: { file: string; exports: string[] }[]
}

/** One path segment of a Fallow `ignoreExports` pattern; `*` stays inside the segment. */
function segmentMatcher(segment: string): RegExp {
  const literal = segment.replace(/[.+?^${}()|[\]\\]/gu, '\\$&')
  return new RegExp(`^${literal.replaceAll('*', '[^/]*')}$`, 'u')
}

/** The repository files an `ignoreExports` pattern names. */
function filesMatching(pattern: string): readonly string[] {
  const segments = pattern.split('/')
  return segments.reduce<readonly string[]>(
    (directories, segment, index) => {
      const matcher = segmentMatcher(segment)
      const wantsFile = index === segments.length - 1
      return directories
        .filter((directory) => existsSync(resolve(ROOT, directory)))
        .flatMap((directory) =>
          readdirSync(resolve(ROOT, directory), { withFileTypes: true })
            .filter((entry) => matcher.test(entry.name) && entry.isFile() === wantsFile)
            .map((entry) => join(directory, entry.name)),
        )
    },
    [''],
  )
}

/** Names an `ignoreExports` entry lists that none of its files mentions any more. */
function goneExports(entry: { file: string; exports: string[] }): readonly string[] {
  const sources = filesMatching(entry.file).map(read)
  return entry.exports
    .filter(
      (name) => !sources.some((source) => new RegExp(`\\b${name}\\b`, 'u').test(source)),
    )
    .map((name) => `${entry.file}: ${name}`)
}

describe('operational tooling quality coverage', () => {
  it('keeps scripts in Fallow analysis', () => {
    expect(fallowConfig.ignorePatterns).not.toContain('scripts/**')
  })

  // A name Fallow is told to ignore keeps suppressing after the export is
  // deleted: Fallow reports no stale entry for it, and the next unused export
  // that reuses the name in a file the pattern matches is hidden. A pattern
  // with `*` across contexts made 27 of 34 names dead this way (R1A-06).
  it('ignores no Fallow export name that its files no longer mention', () => {
    expect(fallowConfig.ignoreExports.flatMap(goneExports)).toEqual([])
  })

  it('names each context public interface by its own path in Fallow ignoreExports', () => {
    const acrossContexts = fallowConfig.ignoreExports
      .map(({ file }) => file)
      .filter((file) => file.includes('*') && file.endsWith('/public-api.ts'))
    expect(acrossContexts).toEqual([])
  })

  // Oxlint has no per-file config query, so each gate is shown by a fixture it
  // must reject, linted at the path the gate is meant to cover. The helper throws
  // when a fixture was not linted, so a quiet control proves the path was read.
  // A script that no element pattern matches must fail the lint, otherwise it
  // silently escapes the dependency policy entirely. Element patterns are
  // micromatch globs, which skip a dot folder, so a script there is the one
  // unclassified script the repository can hold.
  const unclassified = fixture('scripts/.unclassified/probe.ts', 'export {}\n')
  const classified = fixture('scripts/ops/rights-request.ts', 'export {}\n')
  it('keeps every script classified — boundaries/no-unknown-files stays on', () => {
    expect(fired(unclassified)).toContain('boundaries/no-unknown-files')
    expect(fired(classified)).not.toContain('boundaries/no-unknown-files')
  })

  const outsideImport = fixture(
    'scripts/ops/rights-request.ts',
    "import '#/components/ui/button'\n",
  )
  const publicImport = fixture(
    'scripts/ops/rights-request.ts',
    "import '#/contexts/identity/public-api'\n",
  )
  it('enforces the boundary dependency policy on production scripts', () => {
    expect(fired(outsideImport)).toContain('boundaries/dependencies')
    expect(fired(publicImport)).not.toContain('boundaries/dependencies')
  })

  const focused = `${['it', 'only'].join('.')}('case', () => {})\n`
  const testRoots = [
    'scripts/example.test.ts',
    'server/example.test.ts',
    '.storybook/example.stories.tsx',
  ].map((file) => fixture(file, focused))
  it('runs test-quality lint across script and configuration test roots', () => {
    for (const place of testRoots) {
      expect(fired(place)).toContain('test-quality/checks')
    }
  })
})
