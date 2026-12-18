/** The disable directives of `source` that touch a guarded rule, by line. */
export function findGuardedDisables(
  source: string,
  fileName?: string,
): { line: number; text: string }[]

/** What would hide files from lint, as one message per problem. */
export function findLintHiders(input: {
  files: string[]
  ignoredTracked: string[]
  hasEslintIgnore: boolean
}): string[]
