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

/** The diagnostics of one fixture. */
export function lintSource(file: string, source: string): FixtureDiagnostic[]
