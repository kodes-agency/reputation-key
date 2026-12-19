// Rules map gate (docs/rules.md, rules 6 and 34).
//
// WHAT. docs/rules-map.json says, for every rule in docs/rules.md (numbered
// paragraphs, id `rules:<n>`) and docs/standards.md (numbered headings that
// have no numbered sub-heading, id `standards:<n>`), what enforces it:
//   { "rule": "rules:12", "enforcedBy": ["script:check:layout", ...] }
//   { "rule": "rules:1", "reviewOnly": true, "why": "judgement" }
// An enforced entry may carry a `note` for the part that stays with review.
// A target is `lint:<rule>` (set to a severity other than off in
// oxlint.config.ts or a file of eslint-rules/), `script:<name>` (a package.json script), `test:<path>` (a file) or
// `ci:<job>` (a job of a workflow in .github/workflows).
//
// The gate fails on a rule missing from the map, an entry for a rule that is
// gone, a duplicate, an entry of the wrong shape, and a target that does not
// exist. The review-only entries are the list of rules nothing enforces.
//
// WHY. A rule nobody can find the check for is a rule nobody can tell is dead.
// The map is the one place to see which rules are mechanical and which rest on
// review (rule 6: test the hand-kept list against its authority).

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isEntryPoint } from './entry-point'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const MAP_PATH = 'docs/rules-map.json'

type MapEntry = Readonly<{
  rule: string
  enforcedBy?: readonly string[]
  note?: string
  reviewOnly?: boolean
  why?: string
}>

const read = (root: string, path: string): string =>
  readFileSync(join(root, path), 'utf8')

/** The ids of the numbered rules in docs/rules.md. */
export function ruleIds(rulesText: string): string[] {
  return [...rulesText.matchAll(/^(\d+)\. /gmu)].map((match) => `rules:${match[1]}`)
}

/** The ids of the numbered leaf headings in docs/standards.md. */
export function standardIds(standardsText: string): string[] {
  const headings = [...standardsText.matchAll(/^(#{2,3}) (\d+(?:\.\d+)?)\.? /gmu)].map(
    (match) => ({
      level: match[1]?.length ?? 0,
      id: match[2] ?? '',
    }),
  )
  return headings
    .filter((heading, index) => heading.level === 3 || headings[index + 1]?.level !== 3)
    .map((heading) => `standards:${heading.id}`)
}

/** The lint configuration: oxlint.config.ts and the files (never folders) of eslint-rules/. */
function configText(root: string): string {
  const files = ['oxlint.config.ts']
  const folder = join(root, 'eslint-rules')
  if (existsSync(folder)) {
    for (const name of readdirSync(folder))
      if (statSync(join(folder, name)).isFile()) files.push(`eslint-rules/${name}`)
  }
  return files
    .map((file) => read(root, file))
    .map((text) => text.replace(/^[ \t]*\/\/.*$/gmu, ''))
    .join('\n')
}

const OFF_SEVERITY = /^(?:\[\s*)?(?:'(?:off|allow)'|"(?:off|allow)"|0\b)/u

/**
 * True when some entry `'<rule>': <value>` sets the rule to a severity other
 * than off. A value that is not a literal (a call that builds the options)
 * counts as set: the helper is in the same folder and always returns error.
 */
function ruleIsOn(configSource: string, rule: string): boolean {
  const escaped = rule.replace(/[.*+?^${}()|[\]\\/]/gu, '\\$&')
  const key = new RegExp(`['"]${escaped}['"]\\s*:\\s*`, 'gu')
  return [...configSource.matchAll(key)].some(
    (match) => !OFF_SEVERITY.test(configSource.slice(match.index + match[0].length)),
  )
}

function jobNames(root: string): Set<string> {
  const names = new Set<string>()
  const folder = '.github/workflows'
  for (const file of existsSync(join(root, folder))
    ? readdirSync(join(root, folder))
    : []) {
    const jobs = /^jobs:\n((?:(?: {2}.*)?\n)*)/mu.exec(read(root, `${folder}/${file}`))
    for (const match of jobs?.[1]?.matchAll(/^ {2}([\w-]+):\s*$/gmu) ?? []) {
      names.add(match[1] ?? '')
    }
  }
  return names
}

/** Why a target does not exist, or null when it does. */
function targetProblem(target: string, root: string, lookup: Lookup): string | null {
  const [kind, ...rest] = target.split(':')
  const name = rest.join(':')
  const exists: Record<string, () => boolean> = {
    lint: () => ruleIsOn(lookup.lint(), name),
    script: () => lookup.scripts().has(name),
    test: () => existsSync(join(root, name)),
    ci: () => lookup.jobs().has(name),
  }
  const found = exists[kind ?? '']
  if (found === undefined)
    return `${target}: unknown kind (use lint:, script:, test: or ci:)`
  return found() ? null : `${target}: does not exist`
}

type Lookup = Readonly<{
  lint: () => string
  scripts: () => Set<string>
  jobs: () => Set<string>
}>

function entryProblems(entry: MapEntry, root: string, lookup: Lookup): string[] {
  const targets = entry.enforcedBy ?? []
  const enforced = targets.length > 0
  if (enforced === (entry.reviewOnly === true)) {
    return ['needs either a non-empty enforcedBy or reviewOnly: true, not both']
  }
  if (!enforced && (entry.why ?? '').trim() === '') return ['reviewOnly needs a why']
  return targets.flatMap((target) => targetProblem(target, root, lookup) ?? [])
}

/** Everything wrong with the map, as readable lines. */
export function checkRulesMap(root: string = ROOT): string[] {
  const ids = [
    ...ruleIds(read(root, 'docs/rules.md')),
    ...standardIds(read(root, 'docs/standards.md')),
  ]
  const entries = (JSON.parse(read(root, MAP_PATH)) as { rules: MapEntry[] }).rules
  const manifest = JSON.parse(read(root, 'package.json')) as {
    scripts?: Record<string, string>
  }
  const lookup: Lookup = {
    lint: () => configText(root),
    scripts: () => new Set(Object.keys(manifest.scripts ?? {})),
    jobs: () => jobNames(root),
  }
  const problems: string[] = []
  const seen = new Set<string>()
  for (const entry of entries) {
    if (seen.has(entry.rule)) problems.push(`${entry.rule}: listed twice`)
    seen.add(entry.rule)
    if (!ids.includes(entry.rule))
      problems.push(`${entry.rule}: no such rule in the docs`)
    else
      problems.push(
        ...entryProblems(entry, root, lookup).map((p) => `${entry.rule}: ${p}`),
      )
  }
  for (const id of ids)
    if (!seen.has(id)) problems.push(`${id}: in the docs, missing from ${MAP_PATH}`)
  return problems
}

export function runRulesMapGate(root: string = ROOT): number {
  const problems = checkRulesMap(root)
  if (problems.length === 0) {
    process.stdout.write('[rules-map] ok\n')
    return 0
  }
  process.stderr.write(
    `[rules-map] FAILED — ${problems.length} problem(s):\n${problems.map((p) => `  ${p}`).join('\n')}\n\n` +
      `Add, change or remove the entry in ${MAP_PATH}. A rule nothing enforces is\n` +
      '`reviewOnly: true` with a `why`; do not list a check that does not exist.\n',
  )
  return 1
}

if (isEntryPoint(import.meta.url)) {
  process.exitCode = runRulesMapGate()
}
