// The committed probe corpus for oxlint.config.ts (docs/rules.md rule 29: a gate
// is shown by a planted fault it rejects). The echo proof that moved the lint
// configuration from ESLint to Oxlint compared configured (rule, severity,
// options). It could not see what a rule does when given no options, which file
// types a native rule runs on, or which globals a path has. This test can: it
// plants one fault per rule in the real config, through Oxlint, and so fails when
//
// - a rule is added to oxlint.config.ts without a probe (the list of configured
//   rule ids is read from the config), or a probe names a rule it does not turn on;
// - a configured rule stops reporting its probe: a renamed or dropped rule, an
//   override that no longer reaches its files, an Oxlint upgrade that changed a
//   default (`no-unused-vars` and `no-irregular-whitespace` were two);
// - a rule that must be quiet (a TypeScript-only rule in JavaScript, a path
//   outside a rule's scope) reports.
//
// The probes live in oxlint-rule-fixtures.ts. All of them go to Oxlint in one
// run. To show that the test fails on a changed config, change it in a copy of
// the repository.

import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'
import { lintSources, type FixtureDiagnostic } from '../oxlint-fixtures.mjs'
import {
  DORMANT_RULES,
  KNOWN_GAPS,
  MUST_FIRE,
  QUIET_PROBES,
  SLOPPY_ONLY_RULES,
  type Probe,
} from './oxlint-rule-fixtures'

const ROOT = resolve(import.meta.dirname, '../..')
const CONFIG_FILE = 'oxlint.config.ts'

type RuleLevel = string | number | readonly unknown[]
interface ConfigShape {
  rules: Record<string, RuleLevel>
  overrides: { files: string[]; rules?: Record<string, RuleLevel> }[]
}

const { default: config } = (await import(
  pathToFileURL(resolve(ROOT, CONFIG_FILE)).href
)) as {
  default: ConfigShape
}

const isOn = (level: RuleLevel | undefined): boolean => {
  const name = Array.isArray(level) ? level[0] : level
  return name !== undefined && name !== 'off' && name !== 0
}

/** Every rule id the config turns on, at the top or in any override. */
const configuredRules = [
  ...new Set(
    [config.rules, ...config.overrides.map(({ rules }) => rules ?? {})].flatMap((rules) =>
      Object.entries(rules)
        .filter(([, level]) => isOn(level))
        .map(([id]) => id),
    ),
  ),
].sort()

/** Every rule that is configured or probed, so a rule removed from the config fails by name. */
const probedOrConfiguredRules = [
  ...new Set([...configuredRules, ...MUST_FIRE.map(({ rule }) => rule)]),
]
  .filter((rule) => !(rule in DORMANT_RULES))
  .sort()

const topLevelRules = Object.keys(config.rules).filter((id) => isOn(config.rules[id]))
/** The rules typescript-eslint's eslint-recommended turns off for TypeScript files. */
const offForTypeScript = new Set(
  config.overrides
    .filter(({ files }) => files.includes('**/*.ts'))
    .flatMap(({ rules }) => Object.entries(rules ?? {}))
    .filter(([, level]) => !isOn(level))
    .map(([id]) => id),
)

// ─── The probes that are not one rule's fault ───────────────────────────────

const NBSP = ' '
const ZWSP = '​'

/** Controls: clean source in each family's scope that must draw no diagnostic at all. */
const CLEAN_PROBES: readonly { file: string; source: string }[] = [
  { file: 'src/shared/oxlint-probes/clean.ts', source: 'export const a = 1\n' },
  {
    file: 'src/shared/oxlint-probes/clean.test.ts',
    source: "it('adds', () => { expect(1 + 1).toBe(2) })\n",
  },
  {
    file: 'src/shared/oxlint-probes/clean.d.ts',
    source: 'export declare const a: number\n',
  },
  { file: 'scripts/oxlint-probes/clean.mjs', source: 'export const a = 1\n' },
  { file: 'scripts/oxlint-probes/clean.ts', source: 'export const a = 1\n' },
  {
    file: 'scripts/ops/oxlint-clean.ts',
    source: "import '#/contexts/identity/public-api'\nexport const a = 1\n",
  },
  { file: 'e2e/oxlint-clean.ts', source: 'export const a = 1\n' },
  { file: '.storybook/oxlint-clean.ts', source: 'export const a = 1\n' },
  { file: 'server/oxlint-clean.ts', source: 'export const a = 1\n' },
  { file: 'eslint-rules/oxlint-clean.mjs', source: 'export const a = 1\n' },
  {
    file: 'src/components/layout/oxlint-clean.tsx',
    source:
      "import { useState } from 'react'\nexport function Counter() { const [count] = useState(0); return <Button>{count}</Button> }\n",
  },
  {
    file: 'src/contexts/identity/staff/ui/oxlint-clean.tsx',
    source:
      "import { useState } from 'react'\nexport function Counter() { const [count] = useState(0); return <Button>{count}</Button> }\n",
  },
  {
    file: 'src/routes/_authenticated/oxlint-clean.tsx',
    source: 'export const Route = { component: () => null }\n',
  },
]

// no-unused-vars with a `_` name: ESLint's config ignored it under src/ and
// scripts/ (argsIgnorePattern, varsIgnorePattern) and reported it everywhere else.
const UNDERSCORE_SOURCE = `export function g(a, _b) { return a }
export function h() {
  const _unusedVar = 1
  const [_x] = [1]
  const plainUnused = 2
  try { h() } catch (_e) { /* ignored */ }
}
`
const UNDERSCORE_NAMES = ['_b', '_unusedVar', '_x', '_e']
const REPORTS_UNDERSCORE = [
  'e2e/oxlint-probes/underscore.ts',
  '.storybook/oxlint-underscore.ts',
  'server/oxlint-underscore.ts',
  'eslint-rules/oxlint-underscore.mjs',
]
const IGNORES_UNDERSCORE = [
  'src/shared/oxlint-probes/underscore.ts',
  'scripts/oxlint-probes/underscore.ts',
  'scripts/oxlint-probes/underscore.mjs',
]

// no-irregular-whitespace: ESLint checked comments, templates, regular expressions
// and JSX text as well as code, and skipped only strings.
const WHITESPACE_JSX = [
  `// a${NBSP}comment`,
  `export const template = \`a${NBSP}b\``,
  `export const pattern = /a${NBSP}b/`,
  `export const text = 'a${NBSP}b'`,
  `export const jsx = <p>a${NBSP}b</p>`,
  'export const clean = 1',
  `export const code${NBSP}= 1`,
  `export const zeroWidth = \`a${ZWSP}b\``,
].join('\n')
const WHITESPACE_JS = WHITESPACE_JSX.split('\n')
  .filter((line) => !line.includes('<p>'))
  .join('\n')
const WHITESPACE_FILES = [
  {
    file: 'e2e/oxlint-probes/whitespace.tsx',
    source: WHITESPACE_JSX,
    reported: [1, 2, 3, 5, 7, 8],
  },
  {
    file: '.storybook/oxlint-whitespace.tsx',
    source: WHITESPACE_JSX,
    reported: [1, 2, 3, 5, 7, 8],
  },
  {
    file: 'src/shared/oxlint-probes/whitespace.tsx',
    source: WHITESPACE_JSX,
    reported: [1, 2, 3, 5, 7, 8],
  },
  {
    file: 'scripts/oxlint-probes/whitespace.mjs',
    source: WHITESPACE_JS,
    reported: [1, 2, 3, 6, 7],
  },
]

// Runtime globals. ESLint's config gave these to scripts/**/*.{ts,mjs} alone; no
// other JavaScript path has a global beyond the language's own.
const SCRIPT_GLOBALS = [
  'AbortController',
  'Blob',
  'Buffer',
  'clearInterval',
  'clearTimeout',
  'console',
  'crypto',
  'fetch',
  'FormData',
  'Headers',
  'process',
  'Request',
  'Response',
  'setInterval',
  'setTimeout',
  'structuredClone',
  'TextDecoder',
  'TextEncoder',
  'URL',
  'URLSearchParams',
]
const GLOBALS_SOURCE = `export const used = [${SCRIPT_GLOBALS.join(', ')}]\n`
const BROWSER_SOURCE = 'export const w = window\n'
const GLOBAL_PROBES = [
  { file: 'scripts/oxlint-probes/globals.mjs', source: GLOBALS_SOURCE },
  { file: 'scripts/oxlint-probes/window.mjs', source: BROWSER_SOURCE },
  {
    file: 'eslint-rules/oxlint-probe-globals.mjs',
    source: 'export const log = console.log\nexport const pid = process.pid\n',
  },
]

/** A stand-in for a registered test file that no longer holds the skip it is registered for. */
const STALE_REGISTERED_FILE = {
  file: 'e2e/critical/workflows/dashboard-governance.spec.ts',
  source: 'export {}\n',
}

// ─── One run for all of it ──────────────────────────────────────────────────

const dormant: readonly Probe[] = Object.entries(DORMANT_RULES).map(([rule, entry]) => ({
  rule,
  file: entry.file,
  source: entry.source,
}))

const labelled = [
  ...MUST_FIRE.map((probe, index) => ({ key: `fire:${index}`, ...probe })),
  ...QUIET_PROBES.map((probe, index) => ({ key: `quiet:${index}`, ...probe })),
  ...KNOWN_GAPS.map((probe, index) => ({ key: `gap:${index}`, ...probe })),
  ...dormant.map((probe, index) => ({ key: `dormant:${index}`, ...probe })),
  ...CLEAN_PROBES.map((probe, index) => ({ key: `clean:${index}`, rule: '', ...probe })),
  ...[...REPORTS_UNDERSCORE, ...IGNORES_UNDERSCORE].map((file) => ({
    key: `underscore:${file}`,
    rule: '',
    file,
    source: UNDERSCORE_SOURCE,
  })),
  ...WHITESPACE_FILES.map(({ file, source }) => ({
    key: `space:${file}`,
    rule: '',
    file,
    source,
  })),
  ...GLOBAL_PROBES.map((probe) => ({ key: `global:${probe.file}`, rule: '', ...probe })),
  { key: 'stale', rule: '', ...STALE_REGISTERED_FILE },
]

let diagnostics: Map<string, FixtureDiagnostic[]>

beforeAll(() => {
  const results = lintSources(labelled.map(({ file, source }) => ({ file, source })))
  diagnostics = new Map(labelled.map(({ key }, index) => [key, results[index] ?? []]))
}, 180_000)

const found = (key: string): FixtureDiagnostic[] => diagnostics.get(key) ?? []
const ruleIdsOf = (key: string): string[] => found(key).map(({ ruleId }) => ruleId)
const probesOf = (rule: string) =>
  labelled.filter((probe) => probe.key.startsWith('fire:') && probe.rule === rule)
const extensionOf = (file: string) => file.replace(/^.*?\.((?:d\.)?[a-z]+)$/u, '$1')

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('oxlint.config.ts rule coverage', () => {
  it('has a must-fire probe for every rule it turns on, and for no other', () => {
    const probed = new Set(MUST_FIRE.map(({ rule }) => rule))
    const unprobed = configuredRules.filter(
      (rule) => !probed.has(rule) && !(rule in DORMANT_RULES),
    )
    const strays = [...probed, ...Object.keys(DORMANT_RULES)].filter(
      (rule) => !configuredRules.includes(rule),
    )
    expect({ unprobed, strays }).toEqual({ unprobed: [], strays: [] })
  })

  it.each(probedOrConfiguredRules)('%s reports every probe made for it', (rule) => {
    const silent = probesOf(rule)
      .filter(({ key }) => !ruleIdsOf(key).includes(rule))
      .map(
        ({ file, key }) => `${file} reported ${ruleIdsOf(key).join(', ') || 'nothing'}`,
      )
    expect(probesOf(rule).length).toBeGreaterThan(0)
    expect(silent).toEqual([])
  })

  it.each(Object.entries(DORMANT_RULES))(
    '%s stays dormant: no source reports it',
    (rule, entry) => {
      // If this fails the rule has started to report: move it to a must-fire probe.
      const index = dormant.findIndex((probe) => probe.rule === rule)
      expect(ruleIdsOf(`dormant:${index}`)).not.toContain(rule)
      expect(entry.reason).not.toBe('')
    },
  )

  it('probes every rule that is not limited to a path in each file type it runs on', () => {
    const wanted = (rule: string): string[] => {
      if (SLOPPY_ONLY_RULES.includes(rule)) return ['cjs']
      if (offForTypeScript.has(rule)) return ['mjs']
      return rule.startsWith('typescript/') ? ['ts', 'tsx'] : ['ts', 'tsx', 'mjs']
    }
    const lacking = topLevelRules
      .filter((rule) => !(rule in DORMANT_RULES))
      .flatMap((rule) => {
        const have = new Set(probesOf(rule).map(({ file }) => extensionOf(file)))
        return wanted(rule)
          .filter((extension) => !have.has(extension))
          .map((extension) => `${rule} .${extension}`)
      })
    expect(lacking).toEqual([])
  })

  it('keeps the TypeScript-only and JavaScript-only rules quiet where they are off', () => {
    const noisy = labelled
      .filter(({ key }) => key.startsWith('quiet:'))
      .filter(({ key, rule }) => ruleIdsOf(key).includes(rule))
      .map(({ file, rule }) => `${rule} at ${file}`)
    expect(noisy).toEqual([])
  })

  it('still misses each accepted gap that docs/standards.md lists', () => {
    // If this fails Oxlint now reports the gap: make it a must-fire probe and
    // drop it from KNOWN_GAPS and from docs/standards.md.
    const closed = labelled
      .filter(({ key }) => key.startsWith('gap:'))
      .filter(({ key, rule }) => ruleIdsOf(key).includes(rule))
      .map(({ file, rule }) => `${rule} at ${file}`)
    expect(KNOWN_GAPS.length).toBeGreaterThan(0)
    expect(closed).toEqual([])
  })

  it('draws no diagnostic from clean source in any family scope', () => {
    const noisy = labelled
      .filter(({ key }) => key.startsWith('clean:'))
      .filter(({ key }) => found(key).length > 0)
      .map(({ file, key }) => `${file}: ${ruleIdsOf(key).join(', ')}`)
    expect(noisy).toEqual([])
  })

  it('reports test-quality/register once a registered skip has gone stale', () => {
    const registered = MUST_FIRE.findIndex(({ rule }) => rule === 'test-quality/register')
    expect(found(`fire:${registered}`).map(({ message }) => message)).toEqual(
      expect.arrayContaining([expect.stringContaining('stale skip')]),
    )
  })
})

describe('defaults an unconfigured Oxlint rule gets wrong', () => {
  const underscoreNames = (file: string) =>
    UNDERSCORE_NAMES.filter((name) =>
      found(`underscore:${file}`).some(
        ({ ruleId, message }) =>
          ruleId === 'no-unused-vars' && message.includes(`'${name}'`),
      ),
    )

  it.each(REPORTS_UNDERSCORE)(
    'no-unused-vars reports an unused _ variable, last argument, destructured name and caught error in %s',
    (file) => {
      expect(underscoreNames(file)).toEqual(UNDERSCORE_NAMES)
    },
  )

  // The ESLint config set no caughtErrorsIgnorePattern, so a caught `_e` was reported there too.
  it.each(IGNORES_UNDERSCORE)(
    'no-unused-vars ignores _ variables and arguments, not a caught _e, under %s, as the ESLint config did',
    (file) => {
      expect(underscoreNames(file)).toEqual(['_e'])
    },
  )

  it.each([...REPORTS_UNDERSCORE, ...IGNORES_UNDERSCORE])(
    'no-unused-vars reports a plain unused variable in %s',
    (file) => {
      expect(
        found(`underscore:${file}`).some(({ message }) =>
          message.includes("'plainUnused'"),
        ),
      ).toBe(true)
    },
  )

  it.each(WHITESPACE_FILES)(
    'no-irregular-whitespace reports comments, templates, regular expressions, JSX text and code in $file, not strings',
    ({ file, reported }) => {
      const lines = found(`space:${file}`)
        .filter(({ ruleId }) => ruleId === 'no-irregular-whitespace')
        .map(({ line }) => line)
        .sort((a, b) => a - b)
      expect(lines).toEqual(reported)
    },
  )
})

describe('runtime globals', () => {
  const undefinedNames = (file: string) =>
    found(`global:${file}`)
      .filter(({ ruleId }) => ruleId === 'no-undef')
      .map(({ message }) => /'(\w+)'/u.exec(message)?.[1])

  it('gives scripts the twenty Node globals the ESLint config named', () => {
    expect(undefinedNames('scripts/oxlint-probes/globals.mjs')).toEqual([])
  })

  it('does not give scripts a browser global', () => {
    expect(undefinedNames('scripts/oxlint-probes/window.mjs')).toEqual(['window'])
  })

  it('gives JavaScript outside scripts/ no console and no process', () => {
    expect(undefinedNames('eslint-rules/oxlint-probe-globals.mjs').sort()).toEqual([
      'console',
      'process',
    ])
  })
})
