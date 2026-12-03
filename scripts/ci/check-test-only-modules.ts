// Test-only modules stay out of production folders.
//
// WHAT. Builds the import graph of the repository and fails when a module
// under `src/` is imported only by tests, stories, test fixtures, `e2e/` or
// `.storybook/`. A module like that is test support that grew up in a folder
// the product ships from: it counts as production code, is held to production
// rules, and hides behind the real code in review.
//
// WHY A GATE. Lint classifies a file by its path and the unused-code scan
// (fallow) counts a test import as a use, so a helper that only a story calls
// is neither unused nor wrong by any other check.
//
// FIXING A HIT. Move the module next to the story or test that uses it, into
// `.storybook/`, or rename it to a test-fixtures file name (a name that says what it
// is). If production should be using it, that is the finding: wire it in.
//
// EXEMPT. A module that is itself a test, a story or a test-fixtures file
// file, or named as test support already (`__fixtures__/`, `testing/`,
// `*-fixtures.ts`, `*.stories.*.ts`); routes, the worker entry and every path of `.fallowrc.json`'s `entry`
// and `dynamicallyLoaded` lists, which load without an importer. A module with
// no importer at all is dead code, which fallow reports, not this gate.
//
// SCOPE. Static, dynamic and type imports, `export ... from`, and the path of a
// `vi.mock`/`require` call, resolved the way `tsconfig.json` does (the `#/`
// alias, `bundler` resolution). Importers are every tracked TypeScript and
// JavaScript file; `scripts/` and `server/` count as production.

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { basename, dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { isEntryPoint } from './entry-point'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const SOURCE_FILES = ['*.ts', '*.tsx', '*.mts', '*.mjs', '*.js']
const TEST_NAME = /\.(?:test|spec|stories)\.[cm]?[jt]sx?$|\.test-fixtures\.[cm]?[jt]sx?$/
const TEST_FOLDER = /^(?:\.storybook|e2e)\//
// A module whose name or folder already says it is test support: a `fixture`,
// `harness`, `stories` or `story` word in the file name (`x-fixtures-large.ts`,
// `x.stories.play.ts`, `x-story.tsx`), a `.test-` segment (`x.test-contract.ts`),
// `__fixtures__/` and `testing/` folders, and the two folders that hold the
// repository's own policy checks, which only their tests run.
const TEST_SUPPORT_NAME =
  /(?:^|[.-])(?:fixtures?|harness|stories|story)(?:[.-]|$)|\.test-[^/]*$/
const TEST_SUPPORT_FOLDER =
  /(?:^|\/)(?:__fixtures__|testing)\/|^src\/shared\/(?:architecture|governance)\//
const ROUTES = /^src\/routes\//
const FIXED_ENTRIES = ['src/routeTree.gen.ts', 'src/worker/index.ts']

/** A file that is a test, a story, a test fixture, an e2e spec or Storybook's own. */
export function isTestSide(path: string): boolean {
  return TEST_NAME.test(path) || TEST_FOLDER.test(path)
}

/**
 * Modules a test imports and no production code does yet, each with the reason
 * it stays. An entry whose module gains a production importer, or a test-side
 * name, must be removed: the gate fails on a stale entry.
 */
export const UNWIRED_MODULES: Readonly<Record<string, string>> = {
  'src/contexts/feed/server/activity.ts':
    'Operational Action History server functions: built and tested, no route calls them yet',
  'src/contexts/guest/server/contact-requests.ts':
    'mounted only when contact requests launch (its own header says so)',
  'src/contexts/identity/rights/organization-export-contract.server.ts':
    'organization export: contract and tests exist, no export run imports it yet',
  'src/shared/ai-provider-control/anthropic/connector.ts':
    'the Anthropic provider is built and tested but the container registers only OpenAI',
  'src/shared/ai-provider-control/anthropic/local-fetch.ts':
    'part of the unregistered Anthropic provider',
  'src/shared/ai-provider-control/anthropic/provider-adapter.ts':
    'part of the unregistered Anthropic provider',
  'src/shared/dashboard/chart-buckets.ts':
    'grouping and axis labels for dashboard charts; no chart calls it, only its test',
}

export type TestOnlyModule = Readonly<{ module: string; importers: readonly string[] }>

export type GraphInput = Readonly<{
  root: string
  /** Repository-relative paths of every file that may import or be imported. */
  files: readonly string[]
  options: ts.CompilerOptions
  /** Repository-relative paths, or patterns with `*`, that load without an importer. */
  entries: readonly string[]
}>

function patternMatcher(patterns: readonly string[]): (path: string) => boolean {
  const expressions = patterns.map(
    (pattern) =>
      new RegExp(
        `^${pattern
          .split('*')
          .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
          .join('[^/]*')}$`,
      ),
  )
  return (path) => expressions.some((expression) => expression.test(path))
}

/** Every repository file each file imports, by repository-relative path. */
function importsOf(input: GraphInput, known: ReadonlySet<string>) {
  const host = ts.sys
  const cache = ts.createModuleResolutionCache(input.root, (name) => name, input.options)
  return (path: string): readonly string[] => {
    const text = readFileSync(resolve(input.root, path), 'utf8')
    const specifiers = ts.preProcessFile(text, true, true).importedFiles
    const from = resolve(input.root, path)
    return specifiers.flatMap(({ fileName }) => {
      const resolved = ts.resolveModuleName(
        fileName,
        from,
        input.options,
        host,
        cache,
      ).resolvedModule
      if (!resolved) return []
      const target = relative(input.root, resolved.resolvedFileName)
      return known.has(target) ? [target] : []
    })
  }
}

/** The `src/` modules that only test-side files import. */
export function findTestOnlyModules(input: GraphInput): readonly TestOnlyModule[] {
  const known = new Set(input.files)
  const importsFrom = importsOf(input, known)
  const importers = new Map<string, Set<string>>()
  for (const file of input.files) {
    for (const target of importsFrom(file)) {
      if (target === file) continue
      importers.set(target, (importers.get(target) ?? new Set()).add(file))
    }
  }
  const isEntry = patternMatcher([...FIXED_ENTRIES, ...input.entries])
  return input.files
    .filter(
      (file) =>
        file.startsWith('src/') &&
        !isTestSide(file) &&
        !TEST_SUPPORT_NAME.test(basename(file)) &&
        !TEST_SUPPORT_FOLDER.test(file) &&
        !ROUTES.test(file) &&
        !isEntry(file),
    )
    .flatMap((file) => {
      const who = [...(importers.get(file) ?? [])].sort()
      const testOnly = who.length > 0 && who.every(isTestSide)
      return testOnly ? [{ module: file, importers: who }] : []
    })
    .sort((a, b) => a.module.localeCompare(b.module))
}

function repositoryFiles(root: string): readonly string[] {
  return execFileSync('git', ['ls-files', '-z', '--', ...SOURCE_FILES], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
    .split('\0')
    .filter(
      (path) => path !== '' && existsSync(resolve(root, path)) && !path.endsWith('.d.ts'),
    )
}

function compilerOptions(root: string): ts.CompilerOptions {
  const configPath = resolve(root, 'tsconfig.json')
  const loaded = ts.readConfigFile(configPath, ts.sys.readFile)
  if (loaded.error) throw new Error(`tsconfig.json: ${loaded.error.messageText}`)
  return ts.parseJsonConfigFileContent(loaded.config, ts.sys, dirname(configPath)).options
}

/** Entry points: fallow's lists, and every `src/` file the bundler configs name. */
function loadEntries(root: string): readonly string[] {
  const config = JSON.parse(readFileSync(resolve(root, '.fallowrc.json'), 'utf8')) as {
    entry?: readonly string[]
    dynamicallyLoaded?: readonly string[]
  }
  const bundled = ['tsup.config.ts', 'vite.config.ts'].flatMap((file) =>
    [
      ...readFileSync(resolve(root, file), 'utf8').matchAll(
        /['"](src\/[^'"]+\.tsx?)['"]/g,
      ),
    ]
      .map((match) => match[1])
      .filter((path): path is string => path !== undefined),
  )
  return [...(config.entry ?? []), ...(config.dynamicallyLoaded ?? []), ...bundled]
}

/** Test-only modules that are neither explained in UNWIRED_MODULES nor stale entries. */
export function judge(
  hits: readonly TestOnlyModule[],
  unwired: Readonly<Record<string, string>> = UNWIRED_MODULES,
): Readonly<{ unexplained: readonly TestOnlyModule[]; stale: readonly string[] }> {
  const found = new Set(hits.map(({ module }) => module))
  return {
    unexplained: hits.filter(({ module }) => !(module in unwired)),
    stale: Object.keys(unwired).filter((module) => !found.has(module)),
  }
}

function describeHit({ module, importers }: TestOnlyModule): string {
  const shown = importers.slice(0, 3).join(', ')
  const more = importers.length > 3 ? `, +${importers.length - 3} more` : ''
  return `  ${module}\n    only imported by ${shown}${more}`
}

function main(): number {
  const hits = findTestOnlyModules({
    root: ROOT,
    files: repositoryFiles(ROOT),
    options: compilerOptions(ROOT),
    entries: loadEntries(ROOT),
  })
  const { unexplained, stale } = judge(hits)
  if (unexplained.length > 0) {
    console.error(
      `test-only-modules: ${unexplained.length} src module(s) are imported only by tests or stories\n\n` +
        `${unexplained.map(describeHit).join('\n')}\n\n` +
        'Move each next to the story or test that uses it, into .storybook/, or rename it\n' +
        'a test-fixtures name (x.test-fixtures.ts). If production should use it, wire it in; if it is built but\n' +
        'not wired yet, list it in UNWIRED_MODULES with the reason. See docs/standards.md.',
    )
  }
  if (stale.length > 0) {
    console.error(
      `test-only-modules: UNWIRED_MODULES lists ${stale.length} module(s) that are no longer test-only:\n` +
        `${stale.map((module) => `  ${module}`).join('\n')}\nRemove them from the list.`,
    )
  }
  if (unexplained.length + stale.length > 0) return 1
  console.log(
    `test-only-modules: no src module is imported only by tests or stories (${hits.length} built but unwired, listed)`,
  )
  return 0
}

if (isEntryPoint(import.meta.url)) {
  process.exitCode = main()
}
