// Documentation reference gate (docs/rules.md, rule 34).
//
// WHAT. Reads the documents people and agents trust to describe the repository
// (README*, AGENTS.md, ARCHITECTURE.md, every CONTEXT.md, docs/** apart from
// EXCLUDED) and checks three kinds of reference in them:
//   (a) a repo path in backticks or a markdown link (src/, scripts/, docs/,
//       drizzle/, e2e/, .storybook/, .github/ or a relative link) must exist;
//       a glob must match a file;
//   (b) `pnpm <script>` must be a package.json script and `pnpm ops <command>`
//       a key of the table in scripts/ops/commands.ts;
//   (c) a backticked code symbol (`camelCase()`, `PascalCase`) in a
//       src/**/CONTEXT.md or docs/operations/** must appear as a word in src/,
//       scripts/ or e2e/.
//
// WHY. A document that names a file, command or function that is gone sends the
// next reader, human or agent, to a dead end, and nothing else notices.
//
// ESCAPE. `<!-- doc-ref-ignore: reason -->` on the same or the preceding line
// skips that line. The reason is required.

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isEntryPoint } from './entry-point'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))

/** Records by design: a reference here described the repository on its date. */
export const EXCLUDED: Readonly<Record<string, string>> = {
  'docs/adr/': 'decision records are historical and may name code that has moved on',
  'docs/operations/e2e-flake-register.md':
    'a dated register of flakes; its rows name specs that may since have been renamed',
}

const PATH_PREFIXES = [
  'src/',
  'scripts/',
  'docs/',
  'drizzle/',
  'e2e/',
  '.storybook/',
  '.github/',
]
const SKIPPED_FOLDERS = new Set([
  'node_modules',
  'dist',
  'coverage',
  'storybook-static',
  '.git',
])
const CODE_FILE = /\.(?:[cm]?[jt]sx?)$/u
const SYMBOL_SCOPE = /^(?:src\/.*CONTEXT\.md|docs\/operations\/.*\.md)$/u
// pnpm commands that are not package.json scripts.
const PNPM_BUILTINS = new Set([
  'add', 'approve-builds', 'audit', 'bin', 'cache', 'config', 'create', 'dedupe', 'deploy',
  'dlx', 'env', 'exec', 'fetch', 'help', 'i', 'import', 'init', 'install', 'link', 'list',
  'licenses', 'ls', 'outdated', 'pack', 'patch', 'prune', 'publish', 'rebuild', 'remove', 'rm', 'root',
  'run', 'self-update', 'store', 'up', 'update', 'why',
]) // prettier-ignore
const IGNORE = /<!--\s*doc-ref-ignore:\s*\S.*?-->/u

export type Finding = Readonly<{
  file: string
  line: number
  ref: string
  problem: string
}>

/** What the references are checked against. */
export type Context = Readonly<{
  root: string
  scripts: ReadonlySet<string>
  opsCommands: ReadonlySet<string>
  symbols: ReadonlySet<string>
}>

function walk(root: string, directory: string): string[] {
  return readdirSync(join(root, directory), { withFileTypes: true })
    .filter((entry) => !SKIPPED_FOLDERS.has(entry.name))
    .flatMap((entry) => {
      const path = directory === '' ? entry.name : `${directory}/${entry.name}`
      return entry.isDirectory() ? walk(root, path) : [path]
    })
}

const isExcluded = (file: string): boolean =>
  Object.keys(EXCLUDED).some((entry) => file === entry || file.startsWith(entry))

/** The documents this gate reads, as repository paths. */
export function listDocFiles(root: string): string[] {
  const files = walk(root, '').filter((file) => {
    if (isExcluded(file)) return false
    if (file.startsWith('docs/')) return file.endsWith('.md')
    if (file.startsWith('src/')) return file.endsWith('/CONTEXT.md')
    return /^(?:README[^/]*|AGENTS\.md|ARCHITECTURE\.md|CONTEXT\.md)$/u.test(file)
  })
  return files.sort()
}

/** The keys of the `pnpm ops` table, read from its source (scripts/ may not import scripts/ops). */
function operatorCommands(root: string): Set<string> {
  const path = join(root, 'scripts/ops/commands.ts')
  const source = existsSync(path) ? readFileSync(path, 'utf8') : ''
  const names = [...source.matchAll(/^\s+'?([a-z][\w-]*)'?:\s*\[/gmu)].map(
    (m) => m[1] ?? '',
  )
  return new Set(names)
}

export function buildContext(root: string): Context {
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
    scripts?: Record<string, string>
  }
  const symbols = new Set<string>()
  for (const folder of ['src', 'scripts', 'e2e']) {
    if (!existsSync(join(root, folder))) continue
    for (const file of walk(root, folder).filter((name) => CODE_FILE.test(name))) {
      const words = readFileSync(join(root, file), 'utf8').match(/[A-Za-z_$][\w$]*/gu)
      for (const word of words ?? []) symbols.add(word)
    }
  }
  return {
    root,
    scripts: new Set(Object.keys(manifest.scripts ?? {})),
    opsCommands: operatorCommands(root),
    symbols,
  }
}

function globToRegExp(glob: string): RegExp {
  const source = glob
    .replace(/[.+^${}()|[\]\\]/gu, '\\$&')
    .replace(/\/\*\*$/u, '/@@REST@@')
    .replace(/\*\*\/?/gu, '@@DEEP@@')
    .replace(/\*/gu, '[^/]*')
    .replace(/@@DEEP@@/gu, '(?:.*/)?')
    .replace(/@@REST@@/gu, '.*')
  return new RegExp(`^${source}$`, 'u')
}

/** Whether a path, or a glob that matches at least one file, exists. */
function pathExists(root: string, path: string): boolean {
  if (!/[*?]/u.test(path)) return existsSync(join(root, path))
  const fixed = path.slice(0, path.search(/[*?]/u))
  const base = fixed.includes('/') ? fixed.slice(0, fixed.lastIndexOf('/')) : ''
  if (!existsSync(join(root, base))) return false
  const pattern = globToRegExp(path)
  return walk(root, base).some((file) => pattern.test(file))
}

/** A path as written in prose, cut back to the part that can be checked. */
function cleanPath(raw: string): string {
  const cut = raw.search(/[<{[…]|\.\.\.|NNNN|:\d|#|\s/u)
  const path = cut === -1 ? raw : raw.slice(0, cut)
  return path.replace(/[.,;:)]+$/u, '')
}

function pathFindings(line: string, file: string, context: Context): string[] {
  const refs: string[] = []
  // The label of a link to the web (a file kept at a git tag) names a path that is not here.
  const text = line.replace(/\[[^\]]*\]\(https?:[^)]*\)/gu, '')
  for (const match of text.matchAll(/`([^`\s]+)`/gu)) {
    const token = match[1] ?? ''
    if (PATH_PREFIXES.some((prefix) => token.startsWith(prefix))) refs.push(token)
  }
  for (const match of text.matchAll(/\]\(([^)\s]+)\)/gu)) {
    const target = match[1] ?? ''
    if (/^(?:[a-z]+:|#|\/)/iu.test(target)) continue
    refs.push(posix.normalize(posix.join(posix.dirname(file), target)))
  }
  return refs
    .filter((ref) => ref !== '')
    .flatMap((ref) => {
      const path = cleanPath(ref)
      // A placeholder cut the path back to a folder; only that folder is checked.
      return path === '' || pathExists(context.root, path.replace(/\/$/u, ''))
        ? []
        : [path]
    })
}

function pnpmFindings(text: string, context: Context): string[] {
  const problems: string[] = []
  for (const match of text.matchAll(
    /\bpnpm\s+((?:-[\w-]+\s+)*)(?:run\s+)?([a-z][\w:.-]*)(?:\s+([a-z][\w-]*))?/gu,
  )) {
    const [, , rawName = '', next = ''] = match
    const name = rawName.replace(/\.+$/u, '')
    const viaRun = /\brun\s/u.test(match[0])
    if (!viaRun && PNPM_BUILTINS.has(name)) continue
    if (!context.scripts.has(name)) {
      problems.push(`pnpm ${name}: not a package.json script`)
    } else if (name === 'ops' && next !== '' && !context.opsCommands.has(next)) {
      problems.push(`pnpm ops ${next}: not in the ops command table`)
    }
  }
  return problems
}

function symbolFindings(text: string, context: Context): string[] {
  const missing: string[] = []
  for (const match of text.matchAll(/`([A-Za-z_$][\w$]*)(\([^`]*\))?`/gu)) {
    const [, name = '', call] = match
    const camel = /^[a-z][a-z0-9]*[A-Z]/u.test(name)
    const pascal = /^[A-Z][a-z0-9]+[A-Z]/u.test(name)
    const checked = call === undefined ? pascal : camel || pascal
    if (checked && !context.symbols.has(name)) missing.push(name)
  }
  return missing
}

/** Every broken reference in one document. */
export function checkDocument(file: string, text: string, context: Context): Finding[] {
  const findings: Finding[] = []
  const lines = text.split('\n')
  let fenced = false
  lines.forEach((line, index) => {
    if (line.trimStart().startsWith('```')) fenced = !fenced
    const ignored = IGNORE.test(line) || IGNORE.test(lines[index - 1] ?? '')
    if (ignored) return
    const add = (ref: string, problem: string): number =>
      findings.push({ file, line: index + 1, ref, problem })
    for (const ref of pathFindings(line, file, context)) add(ref, 'path does not exist')
    // Outside a code block only a backticked `pnpm ...` is a command; prose may say "pnpm with".
    const commands = fenced
      ? [line]
      : [...line.matchAll(/`([^`]+)`/gu)].map((m) => m[1] ?? '')
    for (const problem of commands.flatMap((c) => pnpmFindings(c, context))) {
      add(problem, problem)
    }
    if (!fenced && SYMBOL_SCOPE.test(file)) {
      for (const name of symbolFindings(line, context)) {
        add(name, 'symbol not found in src/, scripts/ or e2e/')
      }
    }
  })
  return findings
}

export function checkDocReferences(root: string = ROOT): Finding[] {
  const context = buildContext(root)
  return listDocFiles(root).flatMap((file) =>
    checkDocument(file, readFileSync(join(root, file), 'utf8'), context),
  )
}

export function runDocReferenceGate(root: string = ROOT): number {
  const findings = checkDocReferences(root)
  if (findings.length === 0) {
    process.stdout.write('[doc-references] ok\n')
    return 0
  }
  const lines = findings.map((f) => `  ${f.file}:${f.line}  ${f.ref}  (${f.problem})`)
  process.stderr.write(
    `[doc-references] FAILED — ${findings.length} broken reference(s):\n${lines.join('\n')}\n\n` +
      'Fix the document to describe what the code does now. For a true false positive,\n' +
      'add `<!-- doc-ref-ignore: reason -->` on the same or the preceding line.\n',
  )
  return 1
}

if (isEntryPoint(import.meta.url)) {
  process.exitCode = runDocReferenceGate()
}
