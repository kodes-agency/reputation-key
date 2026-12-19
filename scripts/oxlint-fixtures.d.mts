/** A source text and the repository path (from the root) it is linted as. */
export interface Fixture {
  file: string
  source: string
}

/** One finding. `ruleId` is `plugin/rule`, or just `rule` for a native ESLint rule. */
export interface FixtureDiagnostic {
  ruleId: string
  severity: string
  message: string
  line: number
  column: number
}

/** The diagnostics of each fixture, in the order the fixtures were given. */
export function lintSources(
  fixtures: readonly Fixture[],
  options?: { config?: string },
): FixtureDiagnostic[][]

/** What a test file allows its one Oxlint run: the first run also copies the working tree. */
export const LINT_BATCH_TIMEOUT_MS: number

/**
 * The fixtures of one test file, linted in a single Oxlint run. Queue while the
 * file is collected (each call returns the fixture's place), `lint` once in
 * `beforeAll`, and read a fixture's `diagnostics` by its place in a test.
 */
export function createFixtureBatch(): {
  /** Queues `source` as the repository file `file`; one path holds one source. */
  queue(file: string, source: string): number
  /** Like `queue`, at a numbered sibling of `file` when `file` holds another source. */
  queueFresh(file: string, source: string): number
  lint(): void
  diagnostics(place: number): FixtureDiagnostic[]
}
