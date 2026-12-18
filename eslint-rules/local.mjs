// The `local` Oxlint JS plugin (jsPlugins in oxlint.config.ts): the
// repository's own rules, plus ports of the ESLint and typescript-eslint rules
// Oxlint does not run natively in the way ESLint did.
import crossContextPublicApi from './cross-context-public-api.mjs'
import zodV4 from './zod-v4.mjs'
import queryState from './query-state.mjs'
import { noRestrictedSyntax } from './restricted-syntax.mjs'
import { noRestrictedImports } from './restricted-imports.mjs'
import {
  banTsComment,
  noDupeArgs,
  noOctal,
  noThisAlias,
  tripleSlashReference,
} from './js-only.mjs'

export default {
  meta: { name: 'local' },
  rules: {
    // BQC-5.1: what eslint-plugin-boundaries cannot express.
    'cross-context-public-api': crossContextPublicApi,
    'zod-v4': zodV4,
    'query-state': queryState,
    // Ports of ESLint core rules.
    'no-restricted-syntax': noRestrictedSyntax,
    'no-restricted-imports': noRestrictedImports,
    // Formerly @typescript-eslint/no-restricted-imports: a rule of its own, so
    // the no-restricted-imports blocks keep their own lists.
    'queue-client-imports': noRestrictedImports,
    'no-dupe-args': noDupeArgs,
    'no-octal': noOctal,
    // typescript-eslint rules for JavaScript files.
    'ban-ts-comment': banTsComment,
    'no-this-alias': noThisAlias,
    'triple-slash-reference': tripleSlashReference,
  },
}
