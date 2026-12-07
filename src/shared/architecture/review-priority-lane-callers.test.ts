// The priority Reviews read lane (`google-reviews-priority-v1`) is kept for the
// reads a manager or Google is waiting on. The catalogue lets any `reviews.list`
// or `reviews.get` descriptor ask for it, so nothing in the descriptor types stops
// a later scan, head check or import from claiming it and using up the room the
// reply pre-reads need. Two things stop it:
//   1. The review read port types `lane` as the branded `PRIORITY_REVIEW_READ`, so
//      a plain `'priority'` string, a shorthand `lane` or a constant of that
//      string does not type-check (the type check is the main gate).
//   2. This scan names the modules that may hold the token, and how many times
//      each names it, so a second read added to one of them is a visible change.

import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = join(process.cwd(), 'src')

/** Where the token is defined; it is not a caller. */
const TOKEN_HOME = 'src/contexts/reputation/sync/google-review-api.port.server.ts'

/**
 * The five reads that run on the priority lane, each with the number of times
 * it names the token. Everything else is bulk.
 */
const PRIORITY_CALLERS: Readonly<Record<string, number>> = {
  // The read right before a reply is published.
  'src/contexts/reputation/publication/read-review-before-publish.server.ts': 1,
  // The publish job's read-back of an attempt whose outcome is uncertain.
  'src/contexts/reputation/publication/publish-reply-job.server.ts': 1,
  // The publication check (a manager's check and the ambiguous-publication job).
  'src/contexts/reputation/publication/reconcile-reply-publication.server.ts': 1,
  // The manual "Check on Google"; the reminder sweep's reads stay bulk.
  'src/contexts/reputation/inbox/check-inbox-review-on-google.server.ts': 1,
  // The fetch of the one review a Google push named.
  'src/contexts/reputation/sync/run-targeted-google-review-fetch.server.ts': 1,
}

const TOKEN = /\bPRIORITY_REVIEW_READ\b/gu
const IMPORT_STATEMENT = /\bimport\s[^;'"]*?from\s*['"][^'"]+['"]/gu

/** Source with comments removed, so a comment that names the token does not count. */
const withoutComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/^\s*\/\/.*$/gmu, '')

/**
 * How often the source names the token: `mentions` anywhere (an alias or a
 * re-export counts), `uses` outside its import. A caller needs both to match.
 */
const tokenReferences = (source: string): { mentions: number; uses: number } => {
  const code = withoutComments(source)
  return {
    mentions: code.match(TOKEN)?.length ?? 0,
    uses: code.replace(IMPORT_STATEMENT, '').match(TOKEN)?.length ?? 0,
  }
}

function productionSources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory())
      return entry.name === 'testing' ? [] : productionSources(path)
    return /\.tsx?$/u.test(entry.name) &&
      !/\.(test|test-fixtures|stories)\.tsx?$/u.test(entry.name)
      ? [path]
      : []
  })
}

describe('callers of the priority Reviews read lane', () => {
  it('counts a use of the token, not its import, a comment or a similar name', () => {
    const imported =
      "import {\n  PRIORITY_REVIEW_READ,\n  type Port,\n} from '../sync/port.server'\n"
    expect(tokenReferences(`${imported}read({ lane: PRIORITY_REVIEW_READ })`)).toEqual({
      mentions: 2,
      uses: 1,
    })
    expect(tokenReferences(`${imported}read({ lane })`)).toEqual({ mentions: 1, uses: 0 })
    expect(
      tokenReferences(
        "import { PRIORITY_REVIEW_READ as P } from './p'\nread({ lane: P })",
      ),
    ).toEqual({ mentions: 1, uses: 0 })
    expect(tokenReferences('// lane: PRIORITY_REVIEW_READ\nread({})')).toEqual({
      mentions: 0,
      uses: 0,
    })
    expect(tokenReferences('read({ lane: NOT_PRIORITY_REVIEW_READ_EITHER })')).toEqual({
      mentions: 0,
      uses: 0,
    })
  })

  it('is named by exactly the five reads someone is waiting on, once each', () => {
    const named = Object.fromEntries(
      productionSources(SRC)
        .map((path) => relative(process.cwd(), path))
        .filter((path) => path !== TOKEN_HOME)
        .map((path) => ({
          path,
          references: tokenReferences(readFileSync(join(process.cwd(), path), 'utf8')),
        }))
        .filter(({ references }) => references.mentions > 0)
        .map(({ path, references }) => [path, references]),
    )

    expect(named).toEqual(
      Object.fromEntries(
        Object.entries(PRIORITY_CALLERS).map(([path, uses]) => [
          path,
          { mentions: uses + 1, uses },
        ]),
      ),
    )
  })
})
