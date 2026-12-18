import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkRulesMap, ruleIds, runRulesMapGate, standardIds } from './check-rules-map'

const REPO = resolve(import.meta.dirname, '../..')
const made: string[] = []

const RULES = '# Rules\n\n1. First rule\n   continued here.\n2. Second rule\n'
const STANDARDS =
  '## Intro\n\n## 1. Events\n\n### 1.1 Naming\n\n### 1.2 Types\n\n## 6. Dependencies\n'

type Entry = Record<string, unknown>

/** A small checkout with every kind of target the map can name. */
function checkout(entries: Entry[]): string {
  const root = mkdtempSync(join(tmpdir(), 'rules-map-'))
  made.push(root)
  const files: Record<string, string> = {
    'docs/rules.md': RULES,
    'docs/standards.md': STANDARDS,
    'docs/rules-map.json': JSON.stringify({ rules: entries }),
    'package.json': JSON.stringify({ scripts: { 'check:layout': 'x' } }),
    'oxlint.config.ts': [
      "export default { rules: { 'boundaries/dependencies': ['error', {}], 'local/off-rule': 'off' },",
      "  overrides: [{ files: ['a'], rules: { 'local/numeric': 0, 'local/mixed': 'off' } },",
      "    { files: ['b'], rules: { 'local/mixed': 'warn' } }] }",
      "// 'local/commented': 'error'",
    ].join('\n'),
    'eslint-rules/typescript-eslint-utils-lite/index.mjs':
      "export const x = 'local/in-folder': 'error'",
    'eslint-rules/file-length.mjs': "export default { rules: { 'max-lines': 'error' } }",
    '.github/workflows/ci.yml':
      'name: CI\njobs:\n  lint:\n    runs-on: x\n  unit:\n    runs-on: x\n',
    'src/a.test.ts': '',
  }
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

const review = (rule: string): Entry => ({ rule, reviewOnly: true, why: 'judgement' })
const COMPLETE: Entry[] = [
  review('rules:1'),
  { rule: 'rules:2', enforcedBy: ['script:check:layout', 'ci:lint'] },
  review('standards:1.1'),
  review('standards:1.2'),
  review('standards:6'),
]

afterEach(() => {
  for (const root of made.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('rules map: which rules the docs hold', () => {
  it('reads numbered paragraphs of rules.md', () => {
    expect(ruleIds(RULES)).toEqual(['rules:1', 'rules:2'])
  })

  it('reads numbered leaf headings of standards.md, not a section that has sub-headings', () => {
    expect(standardIds(STANDARDS)).toEqual([
      'standards:1.1',
      'standards:1.2',
      'standards:6',
    ])
  })
})

describe('rules map: a checkout', () => {
  it('passes a complete map whose targets exist', () => {
    expect(checkRulesMap(checkout(COMPLETE))).toEqual([])
    expect(runRulesMapGate(checkout(COMPLETE))).toBe(0)
  })

  it('accepts a lint rule from the config and from eslint-rules, a test path and a job', () => {
    const entries = [
      ...COMPLETE.slice(2),
      {
        rule: 'rules:1',
        enforcedBy: [
          'lint:boundaries/dependencies',
          'lint:max-lines',
          'lint:local/mixed',
          'test:src/a.test.ts',
        ],
      },
      { rule: 'rules:2', enforcedBy: ['ci:unit'] },
    ]
    expect(checkRulesMap(checkout(entries))).toEqual([])
  })

  it('does not crash on a folder inside eslint-rules', () => {
    const root = checkout([...COMPLETE.slice(2), review('rules:1'), review('rules:2')])
    expect(() => checkRulesMap(root)).not.toThrow()
    expect(checkRulesMap(root)).toEqual([])
  })

  it('fails a rule that is in the docs and not in the map', () => {
    const root = checkout(COMPLETE.filter((entry) => entry.rule !== 'rules:2'))
    expect(checkRulesMap(root)).toEqual([
      'rules:2: in the docs, missing from docs/rules-map.json',
    ])
    expect(runRulesMapGate(root)).toBe(1)
  })

  it('fails an entry for a rule that no longer exists, and a duplicate', () => {
    const problems = checkRulesMap(
      checkout([...COMPLETE, review('rules:99'), review('rules:1')]),
    )
    expect(problems).toEqual([
      'rules:99: no such rule in the docs',
      'rules:1: listed twice',
    ])
  })

  it.each([
    ['a lint rule that is not configured', 'lint:no-such/rule'],
    ['a lint rule that is configured off', 'lint:local/off-rule'],
    ['a lint rule that is configured as 0', 'lint:local/numeric'],
    ['a lint rule named only in a comment', 'lint:local/commented'],
    ['a lint rule found only inside a folder', 'lint:local/in-folder'],
    ['a script that is not in package.json', 'script:check:nothing'],
    ['a test file that is missing', 'test:src/missing.test.ts'],
    ['a job that is not in a workflow', 'ci:deploy'],
    ['a kind that is unknown', 'eslint:max-lines'],
  ])('fails %s', (_name, target) => {
    const entries = [
      { rule: 'rules:2', enforcedBy: [target] },
      ...COMPLETE.filter((e) => e.rule !== 'rules:2'),
    ]
    const [problem] = checkRulesMap(checkout(entries))
    expect(problem).toContain(`rules:2: ${target}`)
  })

  it.each([
    [
      'both enforcedBy and reviewOnly',
      { enforcedBy: ['ci:lint'], reviewOnly: true, why: 'x' },
    ],
    ['neither', {}],
    ['reviewOnly without a why', { reviewOnly: true }],
    ['an empty enforcedBy', { enforcedBy: [] }],
  ])('fails an entry with %s', (_name, shape) => {
    const entries = [
      { rule: 'rules:2', ...shape },
      ...COMPLETE.filter((e) => e.rule !== 'rules:2'),
    ]
    expect(checkRulesMap(checkout(entries))).toHaveLength(1)
  })
})

describe('rules map: this repository', () => {
  it('maps every rule and names only checks that exist', () => {
    expect(checkRulesMap(REPO)).toEqual([])
  })
})
