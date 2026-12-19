// Types for oxlint.config.ts, which `pnpm typecheck` compiles.
type MaxLines = ['error', { max: number; skipBlankLines: true; skipComments: true }]

/** The max-lines overrides: the common limit, then one per baseline file. */
declare const fileLength: ReadonlyArray<{
  files: string[]
  excludeFiles: string[]
  rules: { 'max-lines': MaxLines }
}>
export default fileLength
