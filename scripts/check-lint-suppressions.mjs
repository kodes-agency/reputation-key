#!/usr/bin/env node
// The file-length, test-quality and component/server gates run as lint rules,
// so an inline disable would switch one off without a trace. This check fails
// on any such disable, including a bare one that silences every rule. Change
// the rule, the baseline or the code instead.
//
// It also fails on what would hide files from lint without a change to
// oxlint.config.ts: a nested config or an `.eslintignore` (Oxlint reads both,
// ESLint did not), and any source file Oxlint leaves out of the files it lists
// for `--debug=files` (a `.gitignore` match, a name Oxlint skips such as
// `app.min.js`, `range-min.tsx` or `price_min.ts`). Only what oxlint.config.ts
// ignores on purpose, the generated files, may be missing from that list.
//
// Directives are read the way Oxlint reads them, not the way ESLint did:
// - `eslint-` and `oxlint-` prefixes both work, in line and block comments;
// - the rule list ends at the first `--`, with or without a space before it;
// - rules are separated by commas or white space (`no-debugger max-lines`);
// - a native rule matches by its last `/` segment, so `foo/max-lines` and
//   `typescript/max-lines` disable `max-lines`;
// - white space is Rust's, which also counts U+0085 (NEL);
// - in a script, an HTML-like comment (`<!--`, `-->`) holds a directive too,
//   though the TypeScript parser reads one as a syntax error, not a comment.
// So the check does not parse the list. A disable whose rule list (the text
// before the reason) names max-lines, component-server or test-quality/ fails,
// whatever else it holds and however it is spelled.

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SyntaxKind } from '@typescript/native/ast'
import { getShebang, skipTrivia } from '@typescript/native/ast/scanner'
import { parseSource } from '../src/shared/architecture/parse-source.ts'

const SOURCE_FILE = /\.(?:[cm]?[jt]s|[jt]sx)$/u
// Generated output, exempt from the same gates in eslint-rules/file-length.mjs.
const GENERATED = /(?:^|\/)generated\/|(?:^|\/)routeTree\.gen\.ts$/u
const DIRECTIVE =
  /^[\s*]*(?:eslint|oxlint)-disable(?:-next-line|-line)?(?=\s|,|--|$)([^]*)$/u
const GUARDED_RULE = /max-lines|component-server|test-quality\//u
const COMMENT = new RegExp(String.raw`//[^\n\r\u2028\u2029]*|/\*[^]*?\*/`, 'gu')
const LINE_BREAK = new RegExp(String.raw`\r\n|[\n\r\u2028\u2029]`, 'gu')
// Read wherever it stands, even in a string: the comment form is never needed here.
const HTML_COMMENT = new RegExp(String.raw`(?:<!--|-->)([^\n\r\u2028\u2029]*)`, 'gu')

// Nodes whose text can hold `//` or `/*` that is not a comment. Each starts at
// its trivia, and only that part is read.
const TOKEN_KINDS = new Set([
  SyntaxKind.Identifier,
  SyntaxKind.PrivateIdentifier,
  SyntaxKind.StringLiteral,
  SyntaxKind.NumericLiteral,
  SyntaxKind.BigIntLiteral,
  SyntaxKind.RegularExpressionLiteral,
  SyntaxKind.NoSubstitutionTemplateLiteral,
  SyntaxKind.TemplateHead,
  SyntaxKind.TemplateMiddle,
  SyntaxKind.TemplateTail,
])
const JSX_TEXT_KINDS = new Set([SyntaxKind.JsxText, SyntaxKind.JsxTextAllWhiteSpaces])

/** Adds the comments in `text[from, to)`, a stretch of trivia and punctuation only. */
function scanComments(text, from, to, found) {
  for (const match of text.slice(from, to).matchAll(COMMENT)) {
    found.set(from + match.index, {
      pos: from + match.index,
      end: from + match.index + match[0].length,
    })
  }
}

function childrenOf(node) {
  const children = []
  node.forEachChild(
    (child) => {
      children.push(child)
    },
    (list) => {
      children.push(...list)
    },
  )
  return children.sort((left, right) => left.pos - right.pos)
}

/**
 * Adds the comments under `node`. A comment lies in the trivia in front of a
 * token or in a gap between a node's children, and the gaps hold nothing but
 * punctuation and keywords (every literal is a node of its own), so a plain
 * scan of those stretches cannot meet a string or a regex.
 */
function collectComments(text, node, found) {
  if (JSX_TEXT_KINDS.has(node.kind)) return
  if (TOKEN_KINDS.has(node.kind)) {
    scanComments(text, node.pos, skipTrivia(text, node.pos), found)
    return
  }
  let at = node.pos
  for (const child of childrenOf(node)) {
    scanComments(text, at, child.pos, found)
    collectComments(text, child, found)
    at = Math.max(at, child.end)
  }
  scanComments(text, at, node.end, found)
}

/** Every comment of `source`, as the offsets it spans; the dialect follows `fileName`. */
function commentsOf(fileName, source) {
  // A hashbang is trivia to the compiler; blank it so no `//` in it reads as a comment.
  const shebang = getShebang(source) ?? ''
  const text = ' '.repeat(shebang.length) + source.slice(shebang.length)
  const found = new Map()
  collectComments(text, parseSource(fileName, text), found)
  return [...found.values()].sort((left, right) => left.pos - right.pos)
}

const lineOf = (source, offset) =>
  (source.slice(0, offset).match(LINE_BREAK) ?? []).length + 1

/**
 * The disable directives in `source` that touch a guarded rule (or every rule),
 * as line numbers and text. `fileName` picks the dialect (JSX in `.tsx`).
 */
export function findGuardedDisables(source, fileName = 'source.tsx') {
  if (!/(?:eslint|oxlint)-disable/u.test(source)) return []
  const comments = commentsOf(fileName, source).map(({ pos, end }) => {
    const text = source.slice(pos, end)
    return { pos, text, body: text.startsWith('//') ? text.slice(2) : text.slice(2, -2) }
  })
  const htmlComments = [...source.matchAll(HTML_COMMENT)].map((match) => ({
    pos: match.index,
    text: match[0],
    body: match[1] ?? '',
  }))
  return [...comments, ...htmlComments].flatMap(({ pos, text, body }) => {
    const match = DIRECTIVE.exec(body.replaceAll('\u0085', ' '))
    if (!match) return []
    const rules = (match[1] ?? '').split('--')[0] ?? ''
    if (rules.trim() !== '' && !GUARDED_RULE.test(rules)) return []
    return [{ line: lineOf(source, pos), text }]
  })
}

const CONFIG_FILE = /^(?:\.oxlintrc\.jsonc?|oxlint\.config\.[cm]?[jt]s)$/u
const ROOT_CONFIG = 'oxlint.config.ts'
const OXLINT = fileURLToPath(new URL('../node_modules/.bin/oxlint', import.meta.url))

/**
 * What would hide files from lint, given every file in the repository
 * (`files`, tracked or not yet ignored), the files Oxlint lists for
 * `--debug=files` (`linted`) and whether a root `.eslintignore` exists.
 */
export function findLintHiders({ files, linted, hasEslintIgnore }) {
  const lintedFiles = new Set(linted)
  const problems = []
  for (const file of files) {
    const name = basename(file)
    if (CONFIG_FILE.test(name) && file !== ROOT_CONFIG) {
      problems.push(
        `${file}: a nested Oxlint config replaces ${ROOT_CONFIG} for its folder`,
      )
    }
    if (name === '.eslintignore') {
      problems.push(`${file}: Oxlint reads .eslintignore, which ESLint 10 did not`)
    }
    if (SOURCE_FILE.test(file) && !GENERATED.test(file) && !lintedFiles.has(file)) {
      problems.push(`${file}: Oxlint does not lint this file`)
    }
  }
  if (hasEslintIgnore && !files.includes('.eslintignore')) {
    problems.push('.eslintignore: Oxlint reads it, though git does not list it')
  }
  return problems
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0')
    .filter(Boolean)
}

/** The files Oxlint would lint here, as `pnpm lint` runs it; it lints none of them. */
function lintedFiles() {
  return execFileSync(OXLINT, ['--disable-nested-config', '--debug=files'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  }).split(/\r?\n/u)
}

function trackedFiles() {
  return git('ls-files', '-z').filter(
    (file) => SOURCE_FILE.test(file) && !GENERATED.test(file),
  )
}

function report(heading, lines) {
  process.stderr.write(`[lint-suppressions] FAILED — ${heading}:\n${lines.join('\n')}\n`)
}

function main() {
  const disables = trackedFiles().flatMap((file) =>
    findGuardedDisables(readFileSync(file, 'utf8'), file).map(
      ({ line, text }) => `  ${file}:${line}  ${text}`,
    ),
  )
  const hiders = findLintHiders({
    files: git('ls-files', '-co', '--exclude-standard', '-z'),
    linted: lintedFiles(),
    hasEslintIgnore: existsSync('.eslintignore'),
  })
  if (disables.length > 0) {
    report(
      'inline disable of max-lines, test-quality/* or source-policy/component-server (or of every rule)',
      disables,
    )
  }
  if (hiders.length > 0) {
    report(
      'something hides files from lint without a change to oxlint.config.ts',
      hiders.map((problem) => `  ${problem}`),
    )
  }
  if (disables.length > 0 || hiders.length > 0) process.exit(1)
  process.stdout.write(
    '[lint-suppressions] OK — no inline disable of a guarded gate, nothing hides a file from lint\n',
  )
}

const startedScript = process.argv[1]
if (
  startedScript !== undefined &&
  realpathSync(startedScript) === realpathSync(fileURLToPath(import.meta.url))
)
  main()
