import { readFileSync } from 'node:fs'
import { URL } from 'node:url'

// Oxlint overrides for native max-lines, spread into oxlint.config.ts where
// ESLint's `...fileLength` sat. Keep the existing no-growth ceilings until
// their owners split the files. New files, including shared UI primitives,
// tests and stories, all use the common limit. Oxlint counts a hashbang line
// as code, where ESLint counted it as a comment.
const baseline = JSON.parse(
  readFileSync(
    new URL('../scripts/ci/file-length.baseline.json', import.meta.url),
    'utf8',
  ),
)
const options = (max) => ['error', { max, skipBlankLines: true, skipComments: true }]
const excludeFiles = ['**/generated/**', 'src/routeTree.gen.ts']

export default [
  {
    files: ['src/**/*.{ts,tsx}', 'scripts/**/*.{ts,mjs}', 'server/**/*.{ts,tsx}'],
    excludeFiles,
    rules: { 'max-lines': options(800) },
  },
  ...Object.entries(baseline).map(([file, max]) => ({
    files: [file],
    excludeFiles,
    rules: { 'max-lines': options(max) },
  })),
]
