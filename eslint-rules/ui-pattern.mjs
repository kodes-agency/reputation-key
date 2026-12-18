// The `ui-pattern` Oxlint JS plugin: the UI consistency rules (docs/design/
// ui-system, section 6.1). Each name is one rule of the pattern index in
// src/components/CONTEXT.md, registered under a name of its own so it keeps its
// own severity, file scope and allowlist. The selectors, import lists and
// messages are options in oxlint.config.ts.
import { noRestrictedSyntax } from './restricted-syntax.mjs'
import { noRestrictedImports } from './restricted-imports.mjs'

const SYNTAX_RULES = [
  'important-ink',
  'palette-colour',
  'fill-grade-red-text',
  'destructive-class',
  'control-size',
  'raw-button',
  'load-more-label',
  'gutter-bleed',
  'case-folded-search',
  'route-page-state',
  'unavailable-redirect',
  'role-denial-redirect',
]

export default {
  meta: { name: 'ui-pattern' },
  rules: {
    ...Object.fromEntries(SYNTAX_RULES.map((name) => [name, noRestrictedSyntax])),
    'alert-glyph-aliases': noRestrictedImports,
    'strip-scroll-imports': noRestrictedImports,
  },
}
