// The repository's one lint configuration (docs/rules.md rule 34), run by
// Oxlint (`pnpm lint`). It was ported by hand from the ESLint flat config it
// replaces, keeping that file's section order and comments, so each override
// below sits where its ESLint block sat and a later override still wins over
// an earlier one for the files both match. Only the owner edits it.
//
// Three kinds of rule run here:
// - Native Oxlint rules (the `eslint` and `typescript` plugins): ESLint's
//   recommended set and typescript-eslint's. Where an Oxlint default option
//   differs from ESLint's, the ESLint default is written out (no-unused-vars,
//   no-irregular-whitespace, no-constant-binary-expression).
// - Ports of ESLint rules Oxlint does not have, or runs differently, in
//   eslint-rules/ (the `local` plugin): no-restricted-syntax,
//   no-restricted-imports, no-dupe-args, no-octal, and typescript-eslint's
//   ban-ts-comment, no-this-alias and triple-slash-reference for JavaScript.
// - The repository's own rules and the third-party ESLint plugins, unchanged,
//   loaded as Oxlint JS plugins (jsPlugins below). eslint-plugin-react-hooks
//   runs as `react-hooks-js`, because Oxlint reserves `react-hooks` for its
//   native port; a disable comment names it so.
//
// Oxlint `files` and `excludeFiles` globs have no extglob and no `!` negation,
// so the ESLint globs that used them are rewritten (see "Glob rewrites").
// Dropped on purpose: no-unexpected-multiline (eslint-config-prettier turned it
// off everywhere), and no-unused-vars on .d.ts files, which Oxlint does not
// lint for it (src/vite-env.d.ts is the only one).
import { defineConfig, type OxlintOverride } from 'oxlint'
import { DOUBLE_CAST } from './eslint-rules/double-cast-selector.mjs'
import fileLength from './eslint-rules/file-length.mjs'

type Rules = NonNullable<OxlintOverride['rules']>
/** Oxlint `files`, with the exclusions that belong to those globs alone. */
type FileSet = { files: string[]; excludeFiles: string[] }
/** One entry of an ESLint `files` list: a plain glob, or a rewritten extglob. */
type Scope = string | FileSet

// ─── UI consistency rules (docs/design/ui-system, section 6.1) ──────────────
// The no-restricted-syntax and no-restricted-imports ports, registered under
// rule names of their own (eslint-rules/ui-pattern.mjs). An override gives a
// rule one severity and replaces its options in every later override that
// matches the same file, and src/routes/** already carries
// `local/no-restricted-syntax` at `error` for ambient config reads. Under their
// own names the UI rules stay at `warn` (decision 11: new rules start at warn
// with a checked-in baseline, and become `error` when a rule's baseline is
// empty), keep their own file scope and allowlist, and are counted per rule.
// Each name is one rule of the pattern index.

// `esquery` regex literals cannot hold a `/`, so a class with a slash (an
// opacity, a fraction) is written with `\x2f`.
/** Every string in the file: a class in a variant map, a `cn()` argument, a template. */
const anyString = (pattern: string) => [
  `Literal[value=/${pattern}/]`,
  `TemplateElement[value.raw=/${pattern}/]`,
]
/** Every string in the `className` of the named JSX elements. */
const classOf = (elements: string, pattern: string) =>
  [`Literal[value=/${pattern}/]`, `TemplateElement[value.raw=/${pattern}/]`].map(
    (leaf) =>
      `JSXOpeningElement[name.name=/^(?:${elements})$/] > JSXAttribute[name.name='className'] ${leaf}`,
  )
const withMessage = (selectors: string[], message: string) =>
  selectors.map((selector) => ({ selector, message }))

// ─── Glob rewrites ──────────────────────────────────────────────────────────
// ESLint matched `files` and `ignores` with minimatch; Oxlint's globs have no
// extglob (`!(…)` silently matches nothing) and read a `!` in `files` or
// `excludeFiles` as one more pattern, not an exception. Three rewrites keep the
// file sets ESLint's:
// R1 An extglob `src/contexts/*/!(layers)/rest` becomes `src/contexts/*/*/rest`
//    minus `src/contexts/*/{layers}/rest` (inFeature). That exclusion belongs
//    to the one glob, so it gets an override of its own (overridesFor).
// R2 ESLint's AND entries (`files: [[scope, exempt]]`) become the one glob that
//    matches both (exemptWithin).
// R3 `ignores` with `!` negations become one override per negation
//    (withUnignores).
// eslint-plugin-boundaries matches its settings with micromatch, which reads
// extglobs, so its element and file patterns keep them (FEATURE_ROOT).

// An area's layer folders. ports/, queries/ and ui/ at an area's root are
// retired: no element claims them, so a file there fails
// boundaries/no-unknown-files.
const AREA_LAYERS = '{domain,application,infrastructure,server,ports,queries,ui}'
const FEATURE_ROOT =
  'src/contexts/*/!(domain|application|infrastructure|server|ports|queries|ui)'

/** `FEATURE_ROOT/rest` (R1): a direct child of an area that is not a layer folder. */
const inFeature = (rest: string, ...exclude: string[]): FileSet => ({
  files: [`src/contexts/*/*/${rest}`],
  excludeFiles: [`src/contexts/*/${AREA_LAYERS}/${rest}`, ...exclude],
})

/**
 * The overrides for one ESLint block: the plain globs share one override; each
 * rewritten extglob gets its own, because its exclusion covers only it.
 */
const overridesFor = (
  scopes: Scope[],
  excludeFiles: string[],
  rules: Rules,
): OxlintOverride[] => {
  const plain = scopes.filter((scope) => typeof scope === 'string')
  const sets = scopes.filter((scope) => typeof scope !== 'string')
  const exclusions = (extra: string[]) => {
    const all = [...excludeFiles, ...extra]
    return all.length > 0 ? { excludeFiles: all } : {}
  }
  return [
    ...(plain.length > 0 ? [{ files: plain, ...exclusions([]), rules }] : []),
    ...sets.map((set) => ({ files: set.files, ...exclusions(set.excludeFiles), rules })),
  ]
}

/**
 * ESLint `ignores` that hold `!` negations (R3). ESLint ignores a file when the
 * last pattern it matches is not a negation. So the block's files lose every
 * positive pattern, and each negated set (always inside the block's files)
 * gets an override of its own that loses only the positive patterns after it.
 */
const withUnignores = (scopes: Scope[], ignores: string[], rules: Rules) => {
  const positive = (patterns: string[]) => patterns.filter((p) => !p.startsWith('!'))
  return [
    ...overridesFor(scopes, positive(ignores), rules),
    ...ignores.flatMap((pattern, index) =>
      pattern.startsWith('!')
        ? overridesFor([pattern.slice(1)], positive(ignores.slice(index + 1)), rules)
        : [],
    ),
  ]
}

// The component and route sources, as the source guards under src/components read them.
// Layer folders keep their existing classifications.
const FEATURE_UI = inFeature('ui/**/*.{ts,tsx}')
// Server implementations anywhere in a feature except its browser ui/ folder.
const FEATURE_SERVER_PATTERNS = [
  FEATURE_ROOT + '/*.server.ts',
  FEATURE_ROOT + '/!(ui)/**/*.server.ts',
]
const FEATURE_SERVER = [
  inFeature('*.server.ts'),
  inFeature('*/**/*.server.ts', 'src/contexts/*/*/ui/**/*.server.ts'),
]
const UI_SOURCES: Scope[] = [
  'src/components/**/*.{ts,tsx}',
  'src/routes/**/*.{ts,tsx}',
  FEATURE_UI,
]
const NOT_A_UI_SOURCE = [
  '**/*.test.{ts,tsx}',
  '**/*.stories.{ts,tsx}',
  '**/__fixtures__/**',
  '**/*-fixtures.{ts,tsx}',
]
// The guest renderer is the owner's reference experience and keeps its own CSS and colours.
// The Guest page's other files keep the shared rules.
const GUEST_RENDERER = [
  'src/contexts/guest/page/ui/**',
  '!src/contexts/guest/page/ui/{contact-request.tsx,guest-page-data.ts,guest-response-actions.ts,use-guest-response.ts}',
  'src/components/features/guest/**',
]
// Design-system primitives own raw buttons, control sizes and fills. The shared
// composites kept beside them are held to the rules screens follow.
const DESIGN_SYSTEM_PRIMITIVES = [
  'src/components/ui/**',
  '!src/components/ui/{chart-frame,check-in-section,glossary-term,rating-distribution-chart}.tsx',
  '!src/components/ui/{list-search-limit,property-search}.ts',
]
const ROUTE_SOURCES = ['src/routes/**/*.{ts,tsx}']

// Selectable tiles, evidence rows and the focal-point handle keep their own
// geometry. Only the marked button in each named file is exempt; an ordinary
// raw action in the same file still fails. The guest renderer remains separate.
const SELECTABLE_BUTTONS: ReadonlyArray<readonly [file: string, slot: string]> = [
  // The radio cards keep their roving focus and card geometry rather than action-button styling.
  ['src/contexts/identity/feedback/ui/beta-feedback-choice.tsx', 'picker-tile'],
  // The selectable account rows keep their multiline identity and active border.
  ['src/contexts/integration/imports/ui/google-import-account-list.tsx', 'picker-tile'],
  // The upload tile shares the icon radios’ grid geometry but opens the photo dialog.
  ['src/contexts/portal/editor/ui/link-tree/linktree-icon-picker.tsx', 'picker-tile'],
  // The disclosure occupies only the tile’s text, beside its separate move and menu controls.
  ['src/contexts/portal/editor/ui/link-tree/linktree-tile.tsx', 'picker-tile'],
  // The selectable version rows keep their multiline publication evidence.
  ['src/contexts/portal/workspace/ui/portal-versions-rail.tsx', 'picker-tile'],
  // The language choices keep their selected border and inline fallback marker.
  [
    'src/contexts/portal/publication/ui/portal-new/portal-new-languages-field.tsx',
    'picker-tile',
  ],
  // The selector overlays an inert thumbnail whose page contains its own buttons.
  [
    'src/components/features/portal/portal-preview/portal-preview-filmstrip.tsx',
    'picker-tile',
  ],
  // The selectors follow measured page parts and compensate for the preview scale.
  ['src/components/features/portal/portal-preview/preview-part-frame.tsx', 'picker-tile'],
  // The draggable focal handle keeps its photograph-relative position and pointer capture.
  ['src/contexts/portal/look/ui/focal-point-picker.tsx', 'picker-handle'],
  // The selectable portal rows keep their multiline identity and separate edit link.
  ['src/contexts/portal/look/ui/property-look-portals.tsx', 'picker-tile'],
  // The selectable metrics keep the figure and detail layout of the surrounding summary.
  ['src/contexts/property/lifecycle/ui/list/property-list-summary.tsx', 'picker-tile'],
  // The radio pills keep their wrapping layout and roving keyboard selection.
  ['src/contexts/reputation/inbox/ui/page/inbox-choice-chips.tsx', 'picker-tile'],
  // The selectable Inbox row keeps its evidence layout beside the separate bulk checkbox.
  ['src/contexts/reputation/inbox/ui/page/inbox-list-row.tsx', 'picker-tile'],
]

// An area's public API: what other areas may import, at the area's root.
const PUBLIC_API = ['src/contexts/*/public-api.ts']

const elementType = (type: string) => ({ element: { type } })
const elementTypes = (...types: string[]) => ({ element: { types: { anyOf: types } } })
const fileCategory = (categories: string | string[]) => ({ file: { categories } })
const localModule = { module: { origin: 'local' } }
const rootedElements = (descriptors: Array<Record<string, unknown>>) =>
  descriptors.map((descriptor) => ({ ...descriptor, partialMatch: false }))

// Named target sets keep the policy rows readable; every row that could reach a
// shared area before the Phase 4 collapse reaches the same areas now.
const CONTEXT = ['domain', 'application']
const UI = ['components', 'ui-support']
const SHARED_CORE = ['shared', 'shared-auth', 'shared-domain', 'shared-governance']
const SHARED_BROWSER = [
  'shared',
  'shared-domain',
  'shared-governance',
  'shared-health',
  'shared-jobs',
  'shared-queries',
]
const SHARED_SERVER = [...SHARED_BROWSER, 'shared-auth']
const SHARED_ALL = [...SHARED_SERVER, 'shared-db', 'shared-events']

// `local/no-restricted-syntax` selector sets. An override replaces a rule's
// options instead of merging them, so an override that shares files with
// another must list every selector set those files need.
const WALL_CLOCK_READS = [
  {
    selector: "NewExpression[callee.name='Date'][arguments.length=0]",
    message:
      'BQC-5.3: domain must receive time as a parameter (CONTEXT.md/ADR 0017) — inject now: Date instead of new Date().',
  },
  {
    selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']",
    message:
      'BQC-5.3: domain must receive time as a parameter (CONTEXT.md/ADR 0017) — inject now: Date instead of Date.now().',
  },
]
const AMBIENT_CONFIG_READS = [
  {
    selector:
      "MemberExpression[object.object.name='process'][object.property.name='env']",
    message:
      'Read configuration through the container, not process.env — routes and contexts receive config as a dependency.',
  },
]

// Production code does not cast through `unknown` (`x as unknown as T`): fix the
// types, or disable the line with the reason a trust boundary needs it. Tests,
// stories and test support are exempt. The files below are exempt by name, the
// same names scripts/ci/check-test-only-modules.ts takes for test support.
const NO_DOUBLE_CAST = [DOUBLE_CAST]
// Casts through `unknown` that a boundary needs, by file. A disable comment
// would do, but `eslint --fix` in the pre-commit hook deleted one while the
// rule was not yet configured, so these are listed here instead. Add a new one
// inline (`// eslint-disable-next-line local/no-restricted-syntax -- <reason>`),
// not here.
const DOUBLE_CAST_BOUNDARIES = [
  // PDFKit's typings take bytes where it also accepts an opened image or a raster.
  'src/contexts/portal/printing/print-kit-pdf-image.server.ts',
  'src/contexts/portal/printing/print-kit-raster.server.ts',
  // A generic column key cannot say how plain strings become branded ids and unions.
  'src/contexts/property/profile/property-mapper.server.ts',
  // The opaque, branded transaction handle Review lends to its authorities.
  'src/contexts/reputation/reviews/open-transaction.server.ts',
  // A Drizzle transaction is a Database without `$client`: the one join of the two.
  'src/shared/db/transaction-database.ts',
  // The error-monitor seam is SDK-free so tests pass fakes; the SDK's types are narrower.
  'src/shared/observability/telemetry.ts',
  // A JSON import cannot carry the library's unions; builtin-library.test.ts parses it.
  'src/shared/reply-library/builtin-library.ts',
]
const DOUBLE_CAST_EXEMPT = [
  ...DOUBLE_CAST_BOUNDARIES,
  ...NOT_A_UI_SOURCE,
  '**/*.stories.*',
  '**/*-{fixtures,harness,story,stories-data}.{ts,tsx}',
  '**/*-fixtures-*.{ts,tsx}',
  '**/*.test-*.{ts,tsx}',
  '**/{testing,__fixtures__}/**',
  'src/test-setup.ts',
]
// An override replaces `local/no-restricted-syntax` options for the files it
// matches. Exempt files inside a scope that sets its own selectors need that
// scope's selectors back. ESLint wrote that as `files: [[scope, exempt]]` (both
// must match); Oxlint has no AND, so each pair becomes the one glob that
// matches both (R2). A literal outside the scope drops out. An exempt shape
// without a rewrite here throws, so a new one cannot pass silently. (A
// `{testing,__fixtures__}` folder name is matched below the scope root only;
// no area or scope folder carries either name.)
const TS_SCOPE = '/**/*.{ts,tsx}'
const globPrefix = (root: string) =>
  new RegExp(`^${root.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]+')}/`)
const exemptGlobs = (root: string, exempt: string): string[] => {
  if (!exempt.includes('*')) {
    return globPrefix(root).test(exempt) && /\.tsx?$/.test(exempt) ? [exempt] : []
  }
  if (!exempt.startsWith('**/')) throw new Error(`exemptWithin: no rewrite for ${exempt}`)
  const rest = exempt.slice('**/'.length)
  if (rest.endsWith('/**'))
    return [`${root}/**/${rest.slice(0, -'/**'.length)}${TS_SCOPE}`]
  if (rest.endsWith('.{ts,tsx}')) return [`${root}/**/${rest}`]
  if (rest.endsWith('.*')) {
    const stem = rest.slice(0, -'.*'.length)
    return [`${root}/**/${stem}.{ts,tsx}`, `${root}/**/${stem}.*.{ts,tsx}`]
  }
  throw new Error(`exemptWithin: no rewrite for ${exempt}`)
}
const exemptWithin = (scope: string): string[] => {
  if (!scope.endsWith(TS_SCOPE)) throw new Error(`exemptWithin: no rewrite for ${scope}`)
  const root = scope.slice(0, -TS_SCOPE.length)
  return DOUBLE_CAST_EXEMPT.flatMap((exempt) => exemptGlobs(root, exempt))
}

// `local/no-restricted-imports` bans every src/** file gets from the src block.
// An override that sets its own `local/no-restricted-imports` replaces those
// options, so it must spread back each ban its files still need.
// drizzle-orm outside infrastructure/ and shared/db/ — use repository ports.
const DRIZZLE_IMPORTS = {
  group: ['drizzle-orm/**', 'drizzle-orm'],
  message:
    'Drizzle imports are only allowed in infrastructure/ and shared/db/schema/. Use repository ports instead.',
}
// UI reaches a components feature through its barrel, never its sub-folders.
// Inert, as it was under ESLint: `ignore` reads a leading `#` as a comment, so
// this group matches nothing. Escaping it (`\\#/components/...`) surfaces about
// 15 sites; that is the owner's decision, not part of the move to Oxlint.
const COMPONENT_FEATURE_DEEP_IMPORTS = {
  group: ['#/components/features/*/*'],
  message:
    'Import from the feature barrel (e.g., "#/components/features/guest"), not from sub-folders. See src/components/CONTEXT.md.',
}
// Feature UI reads through its context's server functions.
const SERVER_IMPLEMENTATION_IMPORTS = {
  group: ['**/*.server', '**/*.server.*'],
  message:
    'Feature UI reads through context server functions, never server implementations.',
}
// The outbox relay, dispatcher and adapter are worker-only; code reaches the
// outbox through #/shared/outbox.
const OUTBOX_INTERNAL_PATHS = [
  {
    name: '#/shared/outbox/infrastructure/outbox-repository',
    message:
      'Import OutboxRepository from #/shared/outbox (public barrel), not infrastructure.',
  },
  { name: '#/shared/outbox/relay', message: 'The outbox relay is worker-only.' },
  {
    name: '#/shared/outbox/dispatcher',
    message: 'The outbox dispatcher is worker-only.',
  },
  {
    name: '#/shared/outbox/event-adapter',
    message: 'event-adapter is internal. Use emitAndRecord from #/shared/outbox.',
  },
]
const OUTBOX_INFRASTRUCTURE_IMPORTS = {
  group: ['**/shared/outbox/infrastructure/**'],
  message: 'Outbox infrastructure is internal. Use #/shared/outbox.',
}
// Server code imports nothing from React, types included.
const FRAMEWORK_IMPORTS = {
  group: ['react', 'react/**', 'react-dom', 'react-dom/**'],
  message: 'Server code stays framework-free.',
}
// React outside routes/, components/, integrations/ — business logic must be
// framework-free.
const REACT_IMPORTS = {
  group: [
    'react',
    'react-dom',
    'react/jsx-runtime',
    'react-dom/client',
    'react/jsx-dev-runtime',
  ],
  importNames: [
    'default',
    'createElement',
    'useState',
    'useEffect',
    'useCallback',
    'useMemo',
    'useRef',
    'Component',
    'PureComponent',
    'useContext',
    'useReducer',
    'useLayoutEffect',
  ],
  message:
    'React imports are only allowed in routes/, components/, and integrations/. Business logic must be framework-free.',
}

// ─── Rule sets ESLint enabled through shared configs ──────────────────────
// ESLint's no-unused-vars defaults (typescript-eslint 8.70). Configured without
// an options object, Oxlint would skip names that start with `_`, and it does
// not report a value used only as a type unless asked.
const NO_UNUSED_VARS = {
  vars: 'all',
  args: 'after-used',
  caughtErrors: 'all',
  ignoreRestSiblings: false,
  ignoreClassWithStaticInitBlock: false,
  ignoreUsingDeclarations: false,
  reportUsedIgnorePattern: false,
  reportVarsOnlyUsedAsTypes: true,
} as const
const NO_UNUSED_VARS_EXCEPT_UNDERSCORE = {
  ...NO_UNUSED_VARS,
  argsIgnorePattern: '^_',
  varsIgnorePattern: '^_',
}

// @eslint/js recommended (ESLint 10.11), less no-unexpected-multiline, which
// eslint-config-prettier turned off. no-dupe-args and no-octal are ports.
const JS_RECOMMENDED: Rules = {
  'constructor-super': 'error',
  'for-direction': 'error',
  'getter-return': 'error',
  'no-async-promise-executor': 'error',
  'no-case-declarations': 'error',
  'no-class-assign': 'error',
  'no-compare-neg-zero': 'error',
  'no-cond-assign': 'error',
  'no-const-assign': 'error',
  // Oxlint also reports a comparison of two constants unless told not to.
  'no-constant-binary-expression': ['error', { checkRelationalComparisons: false }],
  'no-constant-condition': 'error',
  'no-control-regex': 'error',
  'no-debugger': 'error',
  'no-delete-var': 'error',
  'local/no-dupe-args': 'error',
  'no-dupe-class-members': 'error',
  'no-dupe-else-if': 'error',
  'no-dupe-keys': 'error',
  'no-duplicate-case': 'error',
  'no-empty': 'error',
  'no-empty-character-class': 'error',
  'no-empty-pattern': 'error',
  'no-empty-static-block': 'error',
  'no-ex-assign': 'error',
  'no-extra-boolean-cast': 'error',
  'no-fallthrough': 'error',
  'no-func-assign': 'error',
  'no-global-assign': 'error',
  'no-import-assign': 'error',
  'no-invalid-regexp': 'error',
  // Oxlint's default skips templates, regular expressions and JSX text too.
  'no-irregular-whitespace': [
    'error',
    {
      skipStrings: true,
      skipComments: false,
      skipRegExps: false,
      skipTemplates: false,
      skipJSXText: false,
    },
  ],
  'no-loss-of-precision': 'error',
  'no-misleading-character-class': 'error',
  'no-new-native-nonconstructor': 'error',
  'no-nonoctal-decimal-escape': 'error',
  'no-obj-calls': 'error',
  'local/no-octal': 'error',
  'no-prototype-builtins': 'error',
  'no-redeclare': 'error',
  'no-regex-spaces': 'error',
  'no-self-assign': 'error',
  'no-setter-return': 'error',
  'no-shadow-restricted-names': 'error',
  'no-sparse-arrays': 'error',
  'no-this-before-super': 'error',
  'no-unassigned-vars': 'error',
  'no-undef': 'error',
  'no-unreachable': 'error',
  'no-unsafe-finally': 'error',
  'no-unsafe-negation': 'error',
  'no-unsafe-optional-chaining': 'error',
  'no-unused-labels': 'error',
  'no-unused-private-class-members': 'error',
  'no-unused-vars': ['error', NO_UNUSED_VARS],
  'no-useless-assignment': 'error',
  'no-useless-backreference': 'error',
  'no-useless-catch': 'error',
  'no-useless-escape': 'error',
  'no-with': 'error',
  'preserve-caught-error': 'error',
  'require-yield': 'error',
  'use-isnan': 'error',
  'valid-typeof': 'error',
}

// typescript-eslint recommended (8.70). Its no-array-constructor,
// no-unused-expressions and no-unused-vars replace ESLint's own; Oxlint's
// native versions of those already read TypeScript.
const TS_RECOMMENDED: Rules = {
  'typescript/ban-ts-comment': 'error',
  'no-array-constructor': 'error',
  'typescript/no-duplicate-enum-values': 'error',
  'typescript/no-empty-object-type': 'error',
  'typescript/no-explicit-any': 'error',
  'typescript/no-extra-non-null-assertion': 'error',
  'typescript/no-misused-new': 'error',
  'typescript/no-namespace': 'error',
  'typescript/no-non-null-asserted-optional-chain': 'error',
  'typescript/no-require-imports': 'error',
  'typescript/no-this-alias': 'error',
  'typescript/no-unnecessary-type-constraint': 'error',
  'typescript/no-unsafe-declaration-merging': 'error',
  'typescript/no-unsafe-function-type': 'error',
  'no-unused-expressions': 'error',
  'typescript/no-wrapper-object-types': 'error',
  'typescript/prefer-as-const': 'error',
  'typescript/prefer-namespace-keyword': 'error',
  'typescript/triple-slash-reference': 'error',
}

// eslint-plugin-security recommended (4.0.1), every rule an error.
const SECURITY_RECOMMENDED: Rules = {
  'security/detect-buffer-noassert': 'error',
  'security/detect-child-process': 'error',
  'security/detect-disable-mustache-escape': 'error',
  'security/detect-eval-with-expression': 'error',
  'security/detect-new-buffer': 'error',
  'security/detect-no-csrf-before-method-override': 'error',
  'security/detect-non-literal-fs-filename': 'error',
  'security/detect-non-literal-regexp': 'error',
  'security/detect-non-literal-require': 'error',
  'security/detect-object-injection': 'error',
  'security/detect-possible-timing-attacks': 'error',
  'security/detect-pseudoRandomBytes': 'error',
  'security/detect-unsafe-regex': 'error',
  'security/detect-bidi-characters': 'error',
}

// eslint-plugin-react-hooks recommended (7.1.1) and @tanstack/eslint-plugin-query
// flat/recommended (5.103.1).
const REACT_HOOKS_RECOMMENDED: Rules = {
  'react-hooks-js/rules-of-hooks': 'error',
  'react-hooks-js/exhaustive-deps': 'warn',
  'react-hooks-js/static-components': 'error',
  'react-hooks-js/use-memo': 'error',
  'react-hooks-js/preserve-manual-memoization': 'error',
  'react-hooks-js/incompatible-library': 'warn',
  'react-hooks-js/immutability': 'error',
  'react-hooks-js/globals': 'error',
  'react-hooks-js/refs': 'error',
  'react-hooks-js/set-state-in-effect': 'error',
  'react-hooks-js/error-boundaries': 'error',
  'react-hooks-js/purity': 'error',
  'react-hooks-js/set-state-in-render': 'error',
  'react-hooks-js/unsupported-syntax': 'warn',
  'react-hooks-js/config': 'error',
  'react-hooks-js/gating': 'error',
}
const TANSTACK_QUERY_RECOMMENDED: Rules = {
  '@tanstack/query/exhaustive-deps': 'error',
  '@tanstack/query/no-rest-destructuring': 'warn',
  '@tanstack/query/stable-query-client': 'error',
  '@tanstack/query/no-unstable-deps': 'error',
  '@tanstack/query/infinite-query-property-order': 'error',
  // Needs type information, which Oxlint JS plugins (like ESLint here) lack.
  '@tanstack/query/no-void-query-fn': 'error',
  '@tanstack/query/mutation-property-order': 'error',
}

export default defineConfig({
  plugins: ['eslint', 'typescript'],
  // Only the rules listed here run: no Oxlint default category.
  categories: {
    correctness: 'off',
    suspicious: 'off',
    pedantic: 'off',
    perf: 'off',
    style: 'off',
    restriction: 'off',
    nursery: 'off',
  },
  // The warning cap stays on the command line (`--max-warnings` in package.json).
  // An unused disable comment is a warning and counts against it.
  options: { reportUnusedDisableDirectives: 'warn' },
  jsPlugins: [
    { name: 'local', specifier: './eslint-rules/local.mjs' },
    { name: 'ui-pattern', specifier: './eslint-rules/ui-pattern.mjs' },
    { name: 'source-policy', specifier: './eslint-rules/source-policy.mjs' },
    { name: 'schema-writers', specifier: './eslint-rules/schema-writers.mjs' },
    { name: 'test-quality', specifier: './eslint-rules/test-quality.mjs' },
    { name: 'boundaries', specifier: 'eslint-plugin-boundaries' },
    { name: 'security', specifier: 'eslint-plugin-security' },
    { name: '@tanstack/query', specifier: '@tanstack/eslint-plugin-query' },
    { name: 'react-hooks-js', specifier: 'eslint-plugin-react-hooks' },
  ],
  // Oxlint has settings at the top level only. These are eslint-plugin-boundaries'
  // (with eslint-import-resolver-typescript), which runs on the files of the
  // "Architectural boundary enforcement" override below.
  settings: {
    'import/resolver': { typescript: { alwaysTryTypes: true } },
    'boundaries/elements': rootedElements([
      {
        type: 'feature-ui',
        pattern: FEATURE_ROOT + '/ui/**',
        capture: ['context', 'feature'],
      },

      { type: 'domain', pattern: 'src/contexts/*/domain/**' },
      { type: 'application', pattern: 'src/contexts/*/application/**' },
      { type: 'infrastructure', pattern: 'src/contexts/*/infrastructure/**' },
      { type: 'server', pattern: 'src/contexts/*/server/**' },
      { type: 'legal-source', pattern: 'docs/legal/**' },
      { type: 'routes', pattern: 'src/routes/**' },
      { type: 'components', pattern: 'src/components/**' },
      { type: 'ui-support', pattern: 'src/hooks/**' },
      { type: 'ui-support', pattern: 'src/shared/{class-names,clipboard,format}/**' },
      { type: 'shared-domain', pattern: 'src/shared/domain/**' },
      { type: 'shared-db', pattern: 'src/shared/db/**' },
      { type: 'shared-auth', pattern: 'src/shared/auth/**' },
      { type: 'shared-jobs', pattern: 'src/shared/jobs/**' },
      { type: 'shared-queries', pattern: 'src/shared/queries/**' },
      { type: 'shared-health', pattern: 'src/shared/health/**' },
      { type: 'shared-governance', pattern: 'src/shared/governance/**' },
      { type: 'shared-events', pattern: 'src/shared/events/**' },
      { type: 'test-helpers', pattern: 'src/shared/testing/**' },
      { type: 'test-helpers', pattern: 'src/test-fixtures/**' },
      { type: 'test-helpers', pattern: 'test-fixtures/**' },
      { type: 'top-level', pattern: 'src/worker/**' },
      { type: 'runtime-plugin', pattern: 'server/**' },
      { type: 'story-fixtures', pattern: '.storybook/**' },
      { type: 'e2e-harness', pattern: 'e2e/**' },
      { type: 'script-ci', pattern: 'scripts/ci/**' },
      { type: 'script-ci', pattern: 'scripts/review/**' },
      { type: 'script-operator', pattern: 'scripts/ops/**' },
      { type: 'script-tooling', pattern: 'scripts/**' },
      { type: 'shared', pattern: 'src/shared/**' },
    ]),
    'boundaries/files': [
      {
        category: 'feature-server',
        pattern: FEATURE_SERVER_PATTERNS,
        capture: ['context', 'feature'],
      },
      {
        category: 'feature-contract',
        pattern: [FEATURE_ROOT + '/contracts.ts', FEATURE_ROOT + '/*.contracts.ts'],
        capture: ['context', 'feature'],
      },
      {
        category: 'feature-test-fixtures',
        pattern: FEATURE_ROOT + '/*.test-fixtures.ts',
        capture: ['context', 'feature'],
      },
      {
        category: 'feature-file',
        pattern: FEATURE_ROOT + '/**/*.{ts,tsx}',
        capture: ['context', 'feature'],
      },
      {
        category: 'context-build',
        pattern: ['src/contexts/*/build.ts', 'src/contexts/*/build-*.ts'],
      },
      { category: 'public-api', pattern: 'src/contexts/*/public-api.ts' },
      {
        category: 'shared-outbox-runtime',
        pattern: [
          'src/shared/outbox/relay.ts',
          'src/shared/outbox/dispatcher.ts',
          'src/shared/outbox/event-adapter.ts',
        ],
      },
      {
        category: 'composition-root',
        pattern: ['src/composition.ts', 'src/composition/**/*.ts', 'src/bootstrap.ts'],
      },
      { category: 'start-entry', pattern: 'src/start.ts' },
      { category: 'router-entry', pattern: 'src/router.tsx' },
      {
        category: 'browser-entry',
        pattern: ['src/client.tsx', 'src/instrument.client.ts'],
      },
      { category: 'generated-router', pattern: 'src/routeTree.gen.ts' },
      { category: 'ambient-types', pattern: 'src/vite-env.d.ts' },
      { category: 'api-route', pattern: 'src/routes/api/**' },
      {
        category: 'deployable-containers',
        pattern: 'src/composition/operator-container.ts',
      },
      { category: 'stylesheet', pattern: 'src/**/*.css' },
      {
        category: 'phone-width-helper',
        pattern: 'src/shared/testing/phone-width.ts',
      },
      {
        category: 'story-file',
        pattern: ['src/**/*.stories.ts', 'src/**/*.stories.tsx'],
      },
    ],
  },
  ignorePatterns: [
    '**/dist/**',
    '**/.output/**',
    '**/dist-worker/**',
    '**/storybook-static/**',
    '**/node_modules/**',
    '**/.a5c/**',
    '**/.agents/**',
    'src/routeTree.gen.ts',
    'deacon/**',
    'reputation_key/**',
  ],
  rules: {
    ...JS_RECOMMENDED,
    ...TS_RECOMMENDED,
  },
  overrides: [
    // typescript-eslint's eslint-recommended: checks TypeScript makes itself,
    // off for TypeScript files, and the ES2015 forms on.
    {
      files: ['**/*.ts', '**/*.tsx', '**/*.mts', '**/*.cts'],
      rules: {
        'constructor-super': 'off',
        'getter-return': 'off',
        'no-class-assign': 'off',
        'no-const-assign': 'off',
        'local/no-dupe-args': 'off',
        'no-dupe-class-members': 'off',
        'no-dupe-keys': 'off',
        'no-func-assign': 'off',
        'no-import-assign': 'off',
        'no-new-native-nonconstructor': 'off',
        'no-obj-calls': 'off',
        'no-redeclare': 'off',
        'no-setter-return': 'off',
        'no-this-before-super': 'off',
        'no-undef': 'off',
        'no-unreachable': 'off',
        'no-unsafe-negation': 'off',
        'no-var': 'error',
        'no-with': 'off',
        'prefer-const': 'error',
        'prefer-rest-params': 'error',
        'prefer-spread': 'error',
      },
    },
    // typescript-eslint ran these on every file; Oxlint's typescript/* versions
    // skip JavaScript, so JavaScript files get the ports in eslint-rules/js-only.mjs.
    {
      files: ['**/*.{js,jsx,mjs,cjs}'],
      rules: {
        'local/ban-ts-comment': 'error',
        'local/no-this-alias': 'error',
        'local/triple-slash-reference': 'error',
      },
    },

    // Operational and CI scripts execute on the repository-pinned Node runtime.
    // Keep them in the lint gate with the runtime globals they actually receive;
    // do not make the whole repository ambiently Node-shaped because browser
    // modules should still catch accidental server-global use.
    {
      files: ['scripts/**/*.{ts,mjs}'],
      globals: {
        AbortController: 'readonly',
        Blob: 'readonly',
        Buffer: 'readonly',
        clearInterval: 'readonly',
        clearTimeout: 'readonly',
        console: 'readonly',
        crypto: 'readonly',
        fetch: 'readonly',
        FormData: 'readonly',
        Headers: 'readonly',
        process: 'readonly',
        Request: 'readonly',
        Response: 'readonly',
        setInterval: 'readonly',
        setTimeout: 'readonly',
        structuredClone: 'readonly',
        TextDecoder: 'readonly',
        TextEncoder: 'readonly',
        URL: 'readonly',
        URLSearchParams: 'readonly',
      },
      rules: {
        'no-unused-vars': ['error', NO_UNUSED_VARS_EXCEPT_UNDERSCORE],
      },
    },

    // Zod's package root and chained string formats retain legacy APIs. Keep
    // every executable TypeScript/JavaScript root on the explicitly pinned v4 API.
    {
      files: [
        '.storybook/**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}',
        'e2e/**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}',
        'scripts/**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}',
        'server/**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}',
        'src/**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}',
      ],
      rules: { 'local/zod-v4': 'error' },
    },

    // Cache keys come from the shared factories, and only sign-in and a failed
    // route's retry invalidate the whole router.
    ...overridesFor(
      [...UI_SOURCES, 'src/hooks/**/*.{ts,tsx}', 'src/shared/hooks/**/*.{ts,tsx}'],
      NOT_A_UI_SOURCE,
      { 'local/query-state': 'error' },
    ),

    // ─── Architectural boundary enforcement ────────────────────────────
    // Specific context/shared/tooling descriptors precede their catch-alls.
    // Exact wiring seams use file categories; every other local edge defaults
    // to disallowed.
    {
      files: ['src/**/*.{ts,tsx}', 'server/**/*.ts', 'scripts/**/*.{ts,mjs}'],
      rules: {
        'boundaries/dependencies': [
          'error',
          {
            default: 'disallow',
            message:
              'Architectural boundary violated. See src/contexts/CONTEXT.md "Dependency rules".',
            policies: [
              // Feature ownership is captured from the direct child of a context.
              {
                from: elementType('feature-ui'),
                allow: {
                  to: elementTypes(...UI, 'feature-ui', 'application', ...SHARED_SERVER),
                },
              },
              {
                from: elementType('feature-ui'),
                allow: {
                  to: {
                    file: {
                      path: 'src/contexts/{{from.element.captured.context}}/server/**',
                    },
                  },
                },
              },
              // Server-function signatures owned by another context are taken as
              // types only; the route binds the implementations.
              {
                from: elementType('feature-ui'),
                allow: { dependency: { kind: 'type' }, to: elementType('server') },
              },
              {
                from: elementTypes('routes', 'components'),
                allow: { to: elementType('feature-ui') },
              },
              {
                from: fileCategory('feature-contract'),
                allow: { to: elementTypes('domain', ...SHARED_BROWSER) },
              },
              // A contract may name another area's public types, as an application/
              // DTO may; it takes types only.
              {
                from: fileCategory('feature-contract'),
                allow: {
                  dependency: { kind: 'type' },
                  to: { file: { path: PUBLIC_API } },
                },
              },
              {
                from: elementTypes('routes', 'components', 'feature-ui'),
                allow: { to: fileCategory('feature-contract') },
              },
              {
                from: { file: { path: 'src/contexts/{{to.file.captured.context}}/**' } },
                allow: { to: fileCategory('feature-contract') },
              },
              {
                from: fileCategory('feature-server'),
                allow: { to: elementTypes(...SHARED_ALL) },
              },
              {
                from: fileCategory('feature-server'),
                allow: {
                  to: {
                    file: {
                      path: [
                        'src/contexts/{{from.file.captured.context}}/{domain,application,infrastructure,server}/**',
                        ...PUBLIC_API,
                      ],
                    },
                  },
                },
              },
              // A feature adapter implements a port another area owns, as
              // infrastructure/adapters/ may.
              {
                from: {
                  file: {
                    categories: 'feature-server',
                    path: 'src/contexts/*/*/*.adapter.server.ts',
                  },
                },
                allow: { to: { file: { path: 'src/contexts/*/application/ports/**' } } },
              },
              {
                from: fileCategory('feature-test-fixtures'),
                allow: { to: elementTypes(...CONTEXT, ...SHARED_ALL, 'test-helpers') },
              },
              {
                from: fileCategory('feature-test-fixtures'),
                allow: { to: fileCategory('composition-root') },
              },
              // Context, route and UI layers.
              {
                from: elementType('domain'),
                allow: { to: elementType('shared-domain') },
              },
              {
                from: elementType('application'),
                allow: {
                  to: elementTypes(...CONTEXT, ...SHARED_BROWSER, 'shared-events'),
                },
              },
              // An area's public API at its root imports what application/ may, and
              // whoever may import application/ may import it.
              {
                from: fileCategory('public-api'),
                allow: {
                  to: elementTypes(...CONTEXT, ...SHARED_BROWSER, 'shared-events'),
                },
              },
              {
                from: [
                  elementTypes(
                    'feature-ui',
                    'application',
                    'infrastructure',
                    'server',
                    'routes',
                    'components',
                    'test-helpers',
                    'top-level',
                    'script-ci',
                    'script-operator',
                    'script-tooling',
                  ),
                  fileCategory([
                    'public-api',
                    'feature-server',
                    'feature-test-fixtures',
                    'context-build',
                    'composition-root',
                  ]),
                ],
                allow: { to: fileCategory('public-api') },
              },
              {
                from: elementType('infrastructure'),
                allow: { to: elementTypes(...CONTEXT, ...SHARED_ALL) },
              },
              {
                from: elementType('server'),
                allow: {
                  to: elementTypes(...CONTEXT, ...SHARED_SERVER, 'shared-events'),
                },
              },
              {
                from: elementType('server'),
                allow: { to: fileCategory('composition-root') },
              },
              {
                from: fileCategory('context-build'),
                allow: {
                  to: elementTypes(...CONTEXT, 'infrastructure', 'server', ...SHARED_ALL),
                },
              },
              {
                from: fileCategory('context-build'),
                allow: { to: fileCategory('context-build') },
              },
              {
                from: elementType('routes'),
                allow: {
                  to: elementTypes(
                    ...UI,
                    'server',
                    'application',
                    ...SHARED_SERVER,
                    'legal-source',
                  ),
                },
              },
              {
                from: elementType('components'),
                allow: {
                  to: elementTypes(...UI, 'application', 'server', ...SHARED_SERVER),
                },
              },
              {
                from: elementType('ui-support'),
                allow: { to: elementTypes('ui-support', ...SHARED_BROWSER) },
              },
              // Seven load-bearing shared areas plus the generic catch-all. Only shared/events
              // reaches a context's domain (its *events* modules, per the block below); the
              // browser-reachable queries area reaches nothing else in shared.
              {
                from: elementType('shared-domain'),
                allow: { to: elementType('shared-domain') },
              },
              {
                from: elementType('shared-db'),
                allow: { to: elementTypes(...SHARED_CORE, 'shared-db') },
              },
              {
                from: elementType('shared-auth'),
                allow: { to: elementTypes(...SHARED_CORE, 'shared-db') },
              },
              {
                from: elementType('shared-jobs'),
                allow: {
                  to: elementTypes(
                    ...SHARED_CORE,
                    'shared-db',
                    'shared-events',
                    'shared-health',
                    'shared-jobs',
                  ),
                },
              },
              {
                from: elementType('shared-health'),
                allow: {
                  to: elementTypes(
                    ...SHARED_CORE,
                    'shared-db',
                    'shared-health',
                    'shared-jobs',
                  ),
                },
              },
              {
                from: elementType('shared-queries'),
                allow: { to: elementType('shared-queries') },
              },
              {
                from: elementType('shared-governance'),
                // The catalogues derive their rows from the job and consumer definitions.
                allow: {
                  to: elementTypes(
                    ...SHARED_CORE,
                    'shared-db',
                    'shared-events',
                    'shared-jobs',
                  ),
                },
              },
              {
                from: elementType('shared'),
                allow: {
                  to: elementTypes(
                    ...SHARED_CORE,
                    'shared-db',
                    'shared-events',
                    'shared-health',
                    'shared-jobs',
                    'shared-queries',
                  ),
                },
              },
              {
                from: elementType('shared-events'),
                allow: { to: elementTypes('domain', 'shared', 'shared-domain') },
              },
              // Test helpers and process entry points.
              {
                from: elementType('test-helpers'),
                allow: { to: elementTypes(...CONTEXT, ...SHARED_ALL, 'test-helpers') },
              },
              {
                from: elementType('test-helpers'),
                allow: { to: fileCategory('composition-root') },
              },
              // The test dispatcher composes Feed consumers without opening that
              // infrastructure to other shared helpers or production callers.
              {
                from: {
                  file: { path: 'src/shared/testing/notification-route-test-harness.ts' },
                },
                allow: { to: { file: { path: 'src/contexts/feed/infrastructure/**' } } },
              },
              {
                from: elementType('top-level'),
                allow: { to: elementTypes(...CONTEXT, 'infrastructure', ...SHARED_ALL) },
              },
              {
                from: elementType('top-level'),
                allow: { to: fileCategory('composition-root') },
              },
              {
                from: fileCategory('composition-root'),
                allow: { to: elementTypes(...CONTEXT, 'infrastructure', ...SHARED_ALL) },
              },
              {
                from: fileCategory('composition-root'),
                allow: { to: fileCategory(['composition-root', 'context-build']) },
              },
              {
                from: fileCategory('start-entry'),
                allow: { to: elementTypes('server', ...SHARED_SERVER) },
              },
              {
                from: fileCategory('router-entry'),
                allow: { to: elementTypes(...UI, ...SHARED_BROWSER) },
              },
              {
                from: fileCategory('router-entry'),
                allow: { to: fileCategory('generated-router') },
              },
              {
                from: fileCategory('browser-entry'),
                allow: { to: fileCategory('browser-entry') },
              },
              {
                from: fileCategory('browser-entry'),
                allow: { to: elementType('shared') },
              },
              {
                from: fileCategory('api-route'),
                allow: { to: fileCategory('composition-root') },
              },
              {
                from: elementType('runtime-plugin'),
                allow: { to: elementTypes(...SHARED_ALL) },
              },
              {
                from: elementType('runtime-plugin'),
                allow: { to: fileCategory('composition-root') },
              },
              // Repository tooling.
              {
                from: elementType('script-ci'),
                allow: {
                  to: elementTypes(...CONTEXT, ...SHARED_BROWSER, 'test-helpers'),
                },
              },
              {
                from: elementType('script-operator'),
                allow: {
                  to: elementTypes(
                    ...CONTEXT,
                    'infrastructure',
                    ...SHARED_ALL,
                    'test-helpers',
                  ),
                },
              },
              {
                from: elementType('script-operator'),
                allow: { to: fileCategory(['composition-root', 'context-build']) },
              },
              {
                from: elementType('script-tooling'),
                allow: {
                  to: elementTypes(
                    ...CONTEXT,
                    'infrastructure',
                    ...SHARED_ALL,
                    'test-helpers',
                    'script-operator',
                    'e2e-harness',
                  ),
                },
              },
              {
                from: elementType('script-tooling'),
                allow: { to: fileCategory(['composition-root', 'context-build']) },
              },
              // Narrow runtime and composition seams. The relay may not reach shared-auth.
              { disallow: { to: fileCategory('shared-outbox-runtime') } },
              {
                from: elementTypes('shared', 'top-level', 'test-helpers'),
                allow: { to: fileCategory('shared-outbox-runtime') },
              },
              {
                from: fileCategory('shared-outbox-runtime'),
                disallow: { to: localModule },
              },
              {
                from: fileCategory('shared-outbox-runtime'),
                allow: {
                  to: elementTypes(
                    'shared',
                    'shared-db',
                    'shared-domain',
                    'shared-events',
                    'shared-governance',
                    'shared-jobs',
                  ),
                },
              },
              {
                from: fileCategory('shared-outbox-runtime'),
                disallow: { to: fileCategory('shared-outbox-runtime') },
              },
              { disallow: { to: fileCategory('deployable-containers') } },
              {
                from: elementType('script-operator'),
                allow: { to: fileCategory('deployable-containers') },
              },
              {
                from: elementTypes('routes', 'components', 'router-entry'),
                allow: { to: fileCategory('stylesheet') },
              },
              {
                from: fileCategory('story-file'),
                allow: { to: elementType('story-fixtures') },
              },
              {
                from: fileCategory('story-file'),
                allow: { to: fileCategory('phone-width-helper') },
              },
              { disallow: { to: fileCategory('feature-server') } },
              {
                from: fileCategory(['feature-server', 'feature-test-fixtures']),
                allow: {
                  to: {
                    file: {
                      path: 'src/contexts/{{from.file.captured.context}}/{{from.file.captured.feature}}/**',
                    },
                  },
                },
              },
              // Features of one area are one module: their server files may use each
              // other's. Another area still goes through its public API.
              {
                from: fileCategory(['feature-server', 'feature-test-fixtures']),
                allow: {
                  to: {
                    file: {
                      categories: 'feature-server',
                      path: 'src/contexts/{{from.file.captured.context}}/**',
                    },
                  },
                },
              },
              // Process entry points, composition and tooling reach feature server code as
              // they reach infrastructure/. Operator scripts go through public APIs.
              {
                from: elementTypes(
                  'top-level',
                  'test-helpers',
                  'runtime-plugin',
                  'script-tooling',
                ),
                allow: { to: fileCategory('feature-server') },
              },
              {
                from: fileCategory('composition-root'),
                allow: { to: fileCategory('feature-server') },
              },
              {
                from: {
                  file: {
                    path: [
                      'src/contexts/{{to.file.captured.context}}/{application,infrastructure,server}/**',
                      'src/contexts/{{to.file.captured.context}}/build{,-*}.ts',
                      'src/contexts/{{to.file.captured.context}}/public-api.ts',
                    ],
                  },
                },
                allow: { to: fileCategory('feature-server') },
              },
            ],
          },
        ],
        'boundaries/no-unknown-files': 'error',
        'boundaries/no-unknown-dependencies': 'error',
      },
    },

    // ─── React and TanStack Query framework contracts ─────────────────
    // Scope the official flat-config recommendations to application source.
    // They catch render impurity/hook lifecycle defects and cache-key/query
    // contract drift that the general TypeScript rules cannot see.
    ...overridesFor(
      [
        '.storybook/**/*.{ts,tsx}',
        'src/components/**/*.{ts,tsx}',
        'src/routes/**/*.{ts,tsx}',
        'src/hooks/**/*.{ts,tsx}',
        'src/lib/**/*.{ts,tsx}',
        FEATURE_UI,
        'src/shared/email/**/*.{ts,tsx}',
        'src/shared/hooks/**/*.{ts,tsx}',
        'src/router.tsx',
      ],
      [],
      {
        ...REACT_HOOKS_RECOMMENDED,
        ...TANSTACK_QUERY_RECOMMENDED,
        // CI never accepts framework-contract warnings: a newly introduced
        // stale closure or unsupported compiler construct must fail the gate.
        'react-hooks-js/exhaustive-deps': 'error',
        'react-hooks-js/incompatible-library': 'error',
        'react-hooks-js/unsupported-syntax': 'error',
      },
    ),

    // ─── BQC-5.1: cross-context public-api rule ────────────────────────
    // CONTEXT.md "Dependency rules": cross-context imports go through the
    // target context's root public-api.ts only; infrastructure/adapters/**
    // and feature *.adapter.server.ts files may import the foreign
    // application/ports/** contract they implement.
    {
      files: ['src/contexts/**/*.{ts,tsx}'],
      rules: {
        'local/cross-context-public-api': 'error',
      },
    },

    // ─── local/no-restricted-imports: catch what boundaries can't ──────
    // Enforces conventions that folder-based element matching can't express.
    {
      files: ['src/**/*.{ts,tsx}'],
      rules: {
        'no-unused-vars': ['error', NO_UNUSED_VARS_EXCEPT_UNDERSCORE],
        'local/no-restricted-imports': [
          'error',
          {
            patterns: [DRIZZLE_IMPORTS, REACT_IMPORTS],
          },
        ],
      },
    },

    // ─── Allow drizzle-orm in shared/db/ (schema definitions) ──────────
    // Per architecture: "Schemas live in shared/db/ because the Drizzle
    // schema barrel must be a single module."
    {
      files: ['src/shared/db/**/*.{ts,tsx}'],
      rules: {
        'local/no-restricted-imports': [
          'error',
          {
            patterns: [],
          },
        ],
      },
    },

    // ─── Allow drizzle-orm in infrastructure/ (repository implementations) ──
    // Per architecture: "Repository implementations using Drizzle" live in infrastructure/.
    // The boundaries plugin still enforces no React/domain-rule imports.
    {
      files: ['src/contexts/*/infrastructure/**/*.{ts,tsx}'],
      rules: {
        'local/no-restricted-imports': 'off',
      },
    },

    ...overridesFor(FEATURE_SERVER, [], {
      'local/no-restricted-imports': [
        'error',
        {
          paths: OUTBOX_INTERNAL_PATHS,
          patterns: [OUTBOX_INFRASTRUCTURE_IMPORTS, FRAMEWORK_IMPORTS],
        },
      ],
    }),

    // Queue and Redis clients are built in shared/jobs and the composition root
    // and handed to an area as values. Area code may name their types (a job's
    // Job, an adapter's Redis) but never imports the packages to build one.
    // A separate rule from local/no-restricted-imports (it was
    // @typescript-eslint/no-restricted-imports), so the layer overrides above
    // keep their own lists. Tests may still build real clients.
    {
      files: ['src/contexts/**/*.{ts,tsx}'],
      excludeFiles: ['**/*.test.{ts,tsx}'],
      rules: {
        'local/queue-client-imports': [
          'error',
          {
            patterns: [
              {
                group: ['bullmq', 'ioredis'],
                allowTypeImports: true,
                message:
                  'Area code imports bullmq/ioredis types only (import type). Queue and Redis clients are built in shared/jobs or the composition root and passed in.',
              },
            ],
          },
        ],
      },
    },

    // ─── Allow drizzle-orm in shared/outbox/infrastructure/ (outbox repo) ──
    // PRE17A A3: The outbox repository uses Drizzle directly, same as context
    // infrastructure repos. Lives under shared/ because it's cross-context.
    {
      files: ['src/shared/outbox/infrastructure/**/*.{ts,tsx}'],
      rules: {
        'local/no-restricted-imports': 'off',
      },
    },

    // ─── Allow drizzle-orm in shared/observability/health-metrics (PRE17C) ──
    // Health metrics queries raw SQL via Drizzle for operational monitoring.
    // BQC-7.4: alert-aux-reads is the same operational-monitoring seam
    // (aggregate reads feeding the alert evaluation).
    {
      files: [
        'src/shared/observability/health-metrics.ts',
        'src/shared/observability/alert-aux-reads.ts',
      ],
      rules: {
        'local/no-restricted-imports': 'off',
      },
    },

    // ─── Allow React in permitted locations ────────────────────────────
    // Re-enables no-restricted-imports for React, but keeps the barrel-only rule.
    {
      files: [
        'src/routes/**/*.{ts,tsx}',
        'src/components/**/*.{ts,tsx}',
        'src/router.tsx',
        'src/client.tsx',
      ],
      rules: {
        // React is allowed here — override the global restriction
        'local/no-restricted-imports': [
          'error',
          {
            patterns: [
              // Block deep imports into feature sub-folders — must go through barrel
              COMPONENT_FEATURE_DEEP_IMPORTS,
              // React is allowed here; direct database access still is not.
              DRIZZLE_IMPORTS,
            ],
          },
        ],
      },
    },

    ...overridesFor([FEATURE_UI], [], {
      'local/no-restricted-imports': [
        'error',
        {
          // A later override replaces the UI patterns above instead of adding to them.
          patterns: [
            COMPONENT_FEATURE_DEEP_IMPORTS,
            DRIZZLE_IMPORTS,
            SERVER_IMPLEMENTATION_IMPORTS,
          ],
        },
      ],
    }),

    // BQR-1.3 + BQC-5.1: domain must not import outbox internals, Node builtins,
    // or runtime infrastructure (bullmq/ioredis) — domain stays pure.
    // Public outbox surface is `#/shared/outbox` (barrel). Composition/worker
    // construct adapters.
    {
      files: ['src/contexts/*/domain/**/*.{ts,tsx}'],
      rules: {
        'local/no-restricted-imports': [
          'error',
          {
            paths: [
              {
                name: '#/shared/outbox/infrastructure/outbox-repository',
                message:
                  'BQR-1.3: import OutboxRepository from #/shared/outbox (public barrel), not infrastructure.',
              },
              {
                name: '#/shared/outbox/relay',
                message:
                  'BQR-1.3: outbox relay is worker-only. Domain must not import it.',
              },
              {
                name: '#/shared/outbox/dispatcher',
                message:
                  'BQR-1.3: outbox dispatcher is worker-only. Domain must not import it.',
              },
              {
                name: '#/shared/outbox/event-adapter',
                message:
                  'BQR-1.3: event-adapter is internal. Use emitAndRecord from #/shared/outbox.',
              },
            ],
            patterns: [
              {
                group: ['**/shared/outbox/infrastructure/**'],
                message:
                  'BQR-1.3: domain must not import outbox infrastructure. Use #/shared/outbox.',
              },
              {
                group: ['node:*'],
                message:
                  'BQC-5.1: domain must stay runtime-free — no Node builtins (node:*). Domain is pure: types, rules, constructors, events, errors.',
              },
              {
                group: ['bullmq', 'ioredis'],
                message:
                  'BQC-5.1: domain must not import runtime infrastructure (bullmq/ioredis). Domain is pure.',
              },
              DRIZZLE_IMPORTS,
              REACT_IMPORTS,
            ],
          },
        ],
      },
    },

    // BQR-1.3 + BQC-5.1: application must not import outbox internals or
    // queue/redis clients directly — durable work goes through ports wired by
    // the context build/composition.
    // node:* is deliberately NOT banned here: application use cases
    // legitimately use crypto (e.g. integration/application/use-cases/
    // get-google-auth-url.ts uses createHmac for OAuth state).
    ...overridesFor(
      [
        'src/contexts/*/application/**/*.{ts,tsx}',
        'src/contexts/*/public-api.ts',
        inFeature('**/get-*.server.ts'),
      ],
      [],
      {
        'local/no-restricted-imports': [
          'error',
          {
            paths: [
              {
                name: '#/shared/outbox/infrastructure/outbox-repository',
                message:
                  'BQR-1.3: import OutboxRepository from #/shared/outbox (public barrel), not infrastructure.',
              },
              {
                name: '#/shared/outbox/relay',
                message:
                  'BQR-1.3: outbox relay is worker-only. Application must not import it.',
              },
              {
                name: '#/shared/outbox/dispatcher',
                message:
                  'BQR-1.3: outbox dispatcher is worker-only. Application must not import it.',
              },
              {
                name: '#/shared/outbox/event-adapter',
                message:
                  'BQR-1.3: event-adapter is internal. Use emitAndRecord from #/shared/outbox.',
              },
            ],
            patterns: [
              {
                group: ['**/shared/outbox/infrastructure/**'],
                message:
                  'BQR-1.3: application must not import outbox infrastructure. Use #/shared/outbox.',
              },
              {
                group: ['bullmq', 'ioredis'],
                message:
                  'BQC-5.1: application must not import bullmq/ioredis directly — depend on a port or the shared/jobs wiring surface.',
              },
              DRIZZLE_IMPORTS,
              REACT_IMPORTS,
            ],
          },
        ],
      },
    ),

    // BQC-5.1: the events master union (shared/events) may import ONLY each
    // context's domain event modules — CONTEXT.md: "Cross-context type imports
    // are allowed for events only." Every other domain path is rejected.
    {
      files: ['src/shared/events/**/*.{ts,tsx}'],
      rules: {
        'local/no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                group: [
                  '**/contexts/*/domain/**',
                  '!**/contexts/*/domain/events',
                  '!**/contexts/*/domain/events.ts',
                  '!**/contexts/*/domain/*-events',
                  '!**/contexts/*/domain/*-events.ts',
                ],
                message:
                  'shared/events may only import context domain event modules (the master union). Other domain imports belong in the context itself.',
              },
              DRIZZLE_IMPORTS,
              REACT_IMPORTS,
            ],
          },
        ],
      },
    },

    // BQC-5.3: domain decisions must be runtime-neutral — time is a
    // parameter (CONTEXT.md / ADR 0017). No ambient wall-clock reads in
    // domain code; callers inject `now`/`asOf`. (Test files are exempt via
    // the test-files override below.) Context domain code gets its selectors
    // from the block after the process.env one.
    // Every other src file gets the double-cast ban alone; the blocks that set
    // their own selectors below carry it as well.
    {
      files: ['src/**/*.{ts,tsx}'],
      excludeFiles: DOUBLE_CAST_EXEMPT,
      rules: {
        'local/no-restricted-syntax': ['error', ...NO_DOUBLE_CAST],
      },
    },
    {
      files: ['src/shared/domain/**/*.{ts,tsx}'],
      rules: {
        'local/no-restricted-syntax': ['error', ...WALL_CLOCK_READS, ...NO_DOUBLE_CAST],
      },
    },

    // Replaces src/shared/architecture/runtime-config-injection.test.ts, deleted
    // in WP1.2. That suite walked the import graph to prove routes and contexts
    // never read ambient configuration; the one rule it actually enforced is
    // expressible as a selector, so the lint carries it instead of a bespoke
    // authority module plus a source-text test.
    {
      files: ['src/routes/**/*.{ts,tsx}', 'src/contexts/**/*.{ts,tsx}'],
      rules: {
        'local/no-restricted-syntax': [
          'error',
          ...AMBIENT_CONFIG_READS,
          ...NO_DOUBLE_CAST,
        ],
      },
    },

    // Context domain code is under both bans. This override must follow the
    // process.env one, which would otherwise replace the wall-clock selectors
    // (src/shared/architecture/ambient-reads-eslint-rule.test.ts).
    {
      files: ['src/contexts/*/domain/**/*.{ts,tsx}'],
      rules: {
        'local/no-restricted-syntax': [
          'error',
          ...WALL_CLOCK_READS,
          ...AMBIENT_CONFIG_READS,
          ...NO_DOUBLE_CAST,
        ],
      },
    },

    // Exempt files in the scopes above keep the selectors their folder always had,
    // without the double-cast ban. The test-files override below still turns the
    // rule off for tests.
    {
      files: exemptWithin('src/shared/domain/**/*.{ts,tsx}'),
      rules: {
        'local/no-restricted-syntax': ['error', ...WALL_CLOCK_READS],
      },
    },
    {
      files: [
        ...exemptWithin('src/routes/**/*.{ts,tsx}'),
        ...exemptWithin('src/contexts/**/*.{ts,tsx}'),
      ],
      rules: {
        'local/no-restricted-syntax': ['error', ...AMBIENT_CONFIG_READS],
      },
    },
    {
      files: exemptWithin('src/contexts/*/domain/**/*.{ts,tsx}'),
      rules: {
        'local/no-restricted-syntax': [
          'error',
          ...WALL_CLOCK_READS,
          ...AMBIENT_CONFIG_READS,
        ],
      },
    },

    // ─── BQC-7.7: static security analysis (eslint-plugin-security) ────
    // Recommended ruleset as ERRORS on production code — a red lint blocks the
    // PR (no continue-on-error). Deliberate, documented deviations (full triage
    // + rationale in docs/operations/security-ci-policy.md):
    //  - detect-object-injection OFF: the rule cannot distinguish typed-union
    //    record lookups / numeric array indices from user-controlled keys — all
    //    222 findings were sampled false positives (e.g.
    //    PERMISSION_CAPABILITY[permission], hops[clientIndex]). Prototype-
    //    pollution mitigation here is zod-validated boundaries + exhaustive-map
    //    guards (Object.hasOwn), not this rule.
    //  - test files + src/shared/testing: the whole ruleset is OFF — test code
    //    processes no untrusted input (227 findings, all false positives:
    //    fixture fs walks, in-memory repo indexers).
    //  - the handful of remaining production findings (bounded regexes flagged
    //    by safe-regex star-height, server-controlled fs paths) carry inline
    //    per-line disable comments with owner+reason at each site.
    {
      files: ['src/**/*.{ts,tsx}'],
      excludeFiles: [
        'src/**/*.test.ts',
        'src/**/*.test.tsx',
        'src/test-setup.ts',
        'src/shared/testing/**',
      ],
      rules: {
        ...SECURITY_RECOMMENDED,
        'security/detect-object-injection': 'off',
      },
    },

    // ─── Test files: relaxed boundary rules ────────────────────────────
    {
      files: [
        'src/**/*.test.ts',
        'src/**/*.test.tsx',
        'src/test-setup.ts',
        'src/contexts/*/*/*.test-fixtures.ts',
      ],
      rules: {
        'boundaries/dependencies': 'off',
        'boundaries/no-unknown-files': 'off',
        'local/no-restricted-imports': 'off',
        'local/cross-context-public-api': 'off',
        // BQC-5.3: test fixtures build dates freely — the ambient-clock ban
        // applies to production domain code only.
        'local/no-restricted-syntax': 'off',
      },
    },

    // ─── ARC-03-T1: script test files ──────────────────────────────────
    // A script test must import the unit it covers, so dependency policies are
    // relaxed. Classification remains on: unclassified scripts must not escape
    // the repository-tooling policy.
    {
      files: ['scripts/**/*.test.{ts,mjs}'],
      rules: {
        'boundaries/dependencies': 'off',
      },
    },

    ...fileLength,
    {
      files: ['src/**/*.{ts,tsx}', 'scripts/**/*.{ts,mjs}', 'server/**/*.{ts,mjs}'],
      rules: { 'source-policy/system-scope': 'error' },
    },
    ...overridesFor(['src/components/**/*.{ts,tsx}', FEATURE_UI], [], {
      'source-policy/component-filename': 'error',
      'source-policy/component-server': 'error',
    }),
    ...overridesFor(
      [...UI_SOURCES, 'src/client.tsx', 'src/instrument.client.ts'],
      [...NOT_A_UI_SOURCE, 'src/routes/api/**'],
      { 'source-policy/browser-server': 'error' },
    ),
    // A table with one owner is written only from the owner's files. Seeds and
    // test support build their own rows.
    {
      files: ['src/**/*.{ts,tsx}', 'server/**/*.{ts,mjs}'],
      excludeFiles: [...NOT_A_UI_SOURCE, '**/testing/**', '**/*.test-fixtures.ts'],
      rules: { 'schema-writers/owner': 'error' },
    },
    {
      files: [
        '{src,services,e2e,scripts,server,.storybook}/**/*.{test,spec}.{ts,tsx}',
        '{src,services,e2e,scripts,server,.storybook}/**/*.stories.tsx',
        '{src,services,e2e,scripts,server,.storybook}/**/*.metrics.ts',
      ],
      rules: { 'test-quality/checks': 'error' },
    },
    {
      files: ['eslint-rules/test-quality.mjs'],
      rules: { 'test-quality/register': 'error' },
    },

    // ─── UI consistency rules, all at `warn` ────────────────────────────
    // See the pattern index in src/components/CONTEXT.md for the primitive each
    // rule points to, and docs/design/ui-system/ui-consistency-scan-2026-10-02.md
    // (section 6.1) for the finding it would have prevented.

    // FRAME-06, NAV-02, ACT-19. The anchor default moved into @layer base, so a
    // utility on a link wins and nothing needs an `!`. Replaces the "ink pins" test
    // in src/components/ui/link-ink.test.ts once the baseline is empty.
    ...overridesFor(
      UI_SOURCES,
      // The one icon inside a destructive menu item fights a sibling arbitrary-variant rule.
      [...NOT_A_UI_SOURCE, 'src/components/ui/dropdown-menu.tsx'],
      {
        'ui-pattern/important-ink': [
          'error',
          ...withMessage(
            anyString(
              String.raw`(?:^|[\s:])(?:!(?:text|decoration)-[\w()\x2f.%-]+|!(?:no-)?underline\b|(?:text|decoration)-[\w()\x2f.%-]+!|(?:no-)?underline!)(?=\s|$)`,
            ),
            'An important modifier on a colour or a decoration. A utility on a link wins on its own (the anchor default is in @layer base); a component with its own ink opts out by data-slot. See "Links" in the pattern index.',
          ),
        ],
      },
    ),

    // SURF-11, COLL-09. The tokens in styles.css are the palette. The same check
    // runs as src/components/ui/tone-sources.test.ts (raw palette colours); this is
    // the editor-time form.
    ...withUnignores(UI_SOURCES, [...NOT_A_UI_SOURCE, ...GUEST_RENDERER], {
      'ui-pattern/palette-colour': [
        'error',
        ...withMessage(
          anyString(
            String.raw`\b(?:text|bg|border|fill|stroke|ring|from|to|via|divide|outline|decoration|shadow|accent|caret)-(?:amber|emerald|red|green|yellow|neutral|gray|grey|slate|zinc|stone|orange|lime|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b`,
          ),
          'A Tailwind palette colour. Colour comes from the tokens in styles.css (text-positive, text-warn, text-negative, bg-positive-muted ...); a status is an Alert, a Badge tone or a StatusBadge.',
        ),
      ],
    }),

    // SURF-11. Red text is `text-negative`, the text-grade red; `text-destructive`
    // is the fill a destructive button is painted with (shadcn's default for an
    // error line, which is why it is typed so often). Also tone-sources.test.ts.
    ...withUnignores(UI_SOURCES, [...NOT_A_UI_SOURCE, ...GUEST_RENDERER], {
      'ui-pattern/fill-grade-red-text': [
        'warn',
        ...withMessage(
          anyString(String.raw`(?<![\w-])text-destructive(?![\w-])`),
          'text-destructive is the fill-grade red. Red text is text-negative; a failure is a FormErrorBanner, an Alert or a toast.',
        ),
      ],
    }),

    // ACT-01, SURF-01, FORM-02, ACT-17. The destructive look is a variant of the
    // primitive (on-fill ink included), not a colour typed on a button.
    ...withUnignores(UI_SOURCES, [...NOT_A_UI_SOURCE, ...DESIGN_SYSTEM_PRIMITIVES], {
      'ui-pattern/destructive-class': [
        'warn',
        ...withMessage(
          classOf(
            'Button|IconButton|SubmitButton|AlertDialogAction|ConfirmationTrigger',
            String.raw`(?<![\w-])(?:bg-destructive|text-destructive-foreground|text-white)(?![\w-])`,
          ),
          'A destructive colour typed on a button. Use variant="destructive" (a ConfirmationTrigger for a confirmation); the primitive owns the fill and the on-fill ink in both themes.',
        ),
      ],
    }),

    // ACT-03, FORM-15, COLL-02, FRAME-12. A control's height is the primitive's
    // (44px below md, its own desktop height from md, 36px under data-density="compact").
    // src/components/ui/button-sources.test.ts covers Button only.
    ...withUnignores(UI_SOURCES, [...NOT_A_UI_SOURCE, ...DESIGN_SYSTEM_PRIMITIVES], {
      'ui-pattern/control-size': [
        'error',
        ...withMessage(
          classOf(
            'Button|IconButton|SubmitButton|Input|SelectTrigger|DropdownMenuItem|RowActionsItem|ConfirmationTrigger',
            String.raw`(?:^|\s)(?:(?:max-)?(?:sm|md|lg|xl):)*(?:min-)?(?:h|size)-(?:\d|\[|\()`,
          ),
          'A height or size on a control. The primitive owns it: touch below md, data-density="compact" on a dense container, size="xs" with touch for a small tap target. Add a size or variant to the primitive instead.',
        ),
      ],
    }),

    // A control that acts is a Button (an IconButton, a RowActionsMenu, a
    // ConfirmationTrigger). The named selectable controls below keep their geometry
    // through a documented data-slot exception, never an inline rule disable.
    ...withUnignores(
      UI_SOURCES,
      [...NOT_A_UI_SOURCE, ...DESIGN_SYSTEM_PRIMITIVES, ...GUEST_RENDERER],
      {
        'ui-pattern/raw-button': [
          'error',
          {
            selector: "JSXOpeningElement[name.name='button']",
            message:
              'A raw <button>. Use Button or IconButton (RowActionsMenu for a row menu). A selectable tile or row that is a button by design may stay: say why beside it.',
          },
        ],
      },
    ),

    // A marker is accepted only in its named file, not as a general escape hatch.
    ...SELECTABLE_BUTTONS.map(([file, slot]): OxlintOverride => ({
      files: [file],
      rules: {
        'ui-pattern/raw-button': [
          'error',
          {
            selector: `JSXOpeningElement[name.name='button']:not(:has(> JSXAttribute[name.name='data-slot'][value.value='${slot}']))`,
            message:
              'A raw <button>. Use Button or IconButton. Only the documented selectable control with its named data-slot may stay.',
          },
        ],
      },
    })),

    // COLL-16. A cursor feed's "Load more" is a LoadMoreButton (aria-disabled while it
    // loads so focus stays, "Try again" after a failure).
    ...overridesFor(
      UI_SOURCES,
      [...NOT_A_UI_SOURCE, 'src/components/ui/load-more-button.tsx'],
      {
        'ui-pattern/load-more-label': [
          'warn',
          {
            selector:
              "JSXElement[openingElement.name.name='Button'] > JSXText[value=/Load (?:more|earlier)/]",
            message:
              'A hand-made "Load more". A cursor feed uses LoadMoreButton (label for what it loads), which keeps focus while it loads and offers "Try again" after a failure.',
          },
        ],
      },
    ),

    // FRAME-01, FORM-04. <main> owns the page gutter. A phone row that bleeds out of it
    // is PAGE_GUTTER_BLEED_PHONE from layout/page-shell, which agrees with the gutter by
    // construction (layout/page-shell.test.ts covers the gutter itself, not the bleed).
    ...overridesFor(
      UI_SOURCES,
      [...NOT_A_UI_SOURCE, 'src/components/layout/page-shell.tsx'],
      {
        'ui-pattern/gutter-bleed': [
          'warn',
          ...withMessage(
            anyString(
              String.raw`(?:^|\s)(?:(?:max-)?(?:sm|md|lg|xl):)?-mx-[46](?![\w-])`,
            ),
            'A hand-typed gutter bleed (-mx-4, -mx-6). The page gutter has one owner: use PAGE_GUTTER_BLEED_PHONE from #/components/layout/page-shell, or FullBleedFrame.',
          ),
        ],
      },
    ),

    // COLL-07. A list matches with searchMatcher, which folds case and accents:
    // "cafe" finds "Café".
    ...overridesFor(UI_SOURCES, NOT_A_UI_SOURCE, {
      'ui-pattern/case-folded-search': [
        'warn',
        {
          selector:
            "CallExpression[callee.property.name='includes'][callee.object.callee.property.name=/^to(?:Locale)?LowerCase$/]",
          message:
            'A case-folded includes() is not a search match. Use searchMatcher from #/components/ui/property-search, which folds case and accents.',
        },
      ],
    }),

    // FRAME-02, FRAME-03, FRAME-04, SURF-10. A route file names its page and loads
    // its data; the states are the router defaults (RoutePending, RouteError,
    // RouteNotFound, through PageState) and the feature component's regions.
    // src/routes/route-boundaries.test.ts covers the three route options, not markup.
    {
      files: ROUTE_SOURCES,
      excludeFiles: NOT_A_UI_SOURCE,
      rules: {
        'ui-pattern/route-page-state': [
          'warn',
          {
            selector:
              'JSXOpeningElement[name.name=/^(?:Skeleton|Alert|EmptyState|ErrorState|LoadingState|RegionError)$/]',
            message:
              'A route draws no loading, error or empty state of its own. A page state is PageState through the router defaults; a region state belongs in the feature component (EmptyState, RegionError).',
          },
        ],
      },
    },

    // FRAME-07. /unavailable is for an account with no workspace, decided by the
    // shell route. A page that cannot be opened throws roleUnavailable,
    // gateControlledRoute or routeNotice, which draw an in-shell state.
    {
      files: ROUTE_SOURCES,
      excludeFiles: [
        ...NOT_A_UI_SOURCE,
        'src/routes/_authenticated.tsx',
        'src/routes/unavailable.tsx',
      ],
      rules: {
        'ui-pattern/unavailable-redirect': [
          'error',
          {
            selector: "Property[key.name='to'][value.value='/unavailable']",
            message:
              'Only the authenticated shell sends an account with no workspace to /unavailable. A denied or switched-off page throws roleUnavailable, gateControlledRoute or routeNotice (an in-shell state with a way back).',
          },
        ],
      },
    },

    // FRAME-07. A role denial is a notice, not a silent bounce to another page.
    {
      files: ROUTE_SOURCES,
      excludeFiles: NOT_A_UI_SOURCE,
      rules: {
        'ui-pattern/role-denial-redirect': [
          'error',
          ...withMessage(
            [
              "IfStatement:has(CallExpression[callee.name='can']) > ThrowStatement > CallExpression[callee.name='redirect']",
              "IfStatement:has(CallExpression[callee.name='can']) > BlockStatement > ThrowStatement > CallExpression[callee.name='redirect']",
            ],
            'A permission check that redirects hides the reason. Throw roleUnavailable(title, back) so the person sees what they cannot open and the way back.',
          ),
        ],
      },
    },

    // SURF-05, SURF-11. A tone draws its own icon (TONE_ICON in ui/tone.ts); the
    // older lucide names are the same shapes under other names.
    ...overridesFor(UI_SOURCES, [...NOT_A_UI_SOURCE, 'src/components/ui/tone.ts'], {
      'ui-pattern/alert-glyph-aliases': [
        'warn',
        {
          paths: [
            {
              name: 'lucide-react',
              importNames: [
                'AlertCircle',
                'AlertTriangle',
                'AlertOctagon',
                'OctagonAlert',
                'CheckCircle',
                'CheckCircle2',
                'XCircle',
              ],
              message:
                'The product glyphs are CircleAlert, TriangleAlert, CircleCheck and CircleX; a tone wears TONE_ICON from #/components/ui/tone.',
            },
          ],
        },
      ],
    }),

    // NAV-01, NAV-05. The scrolling-row mechanics belong to the primitives that
    // draw a strip: a section nav is a SectionNav, a page's views are LinkTabs.
    ...withUnignores(
      UI_SOURCES,
      [
        ...NOT_A_UI_SOURCE,
        ...DESIGN_SYSTEM_PRIMITIVES,
        'src/contexts/reputation/inbox/ui/page/inbox-active-filters.tsx',
      ],
      {
        'ui-pattern/strip-scroll-imports': [
          'warn',
          {
            patterns: [
              {
                group: [
                  '**/strip-scroll',
                  '**/use-strip-overflow',
                  '**/use-reveal-current-item',
                ],
                message:
                  'A scrolling row of links is a SectionNav (the sections of a place) or LinkTabs (the views of a page), which own the overflow fade, the current item in view and the hidden scrollbar.',
              },
            ],
          },
        ],
      },
    ),
  ],
})
