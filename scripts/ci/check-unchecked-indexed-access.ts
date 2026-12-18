// noUncheckedIndexedAccess ratchet (types-07).
//
// WHAT. Type-checks the repository once more with `noUncheckedIndexedAccess`
// on and counts the resulting diagnostics per file against
// unchecked-indexed-access.baseline.json. A file fails the gate when its count
// rises above its entry (a file without an entry may have none); counts that
// fall pass, and the gate asks for the entry to be lowered.
//
// WHY. tsconfig.json is `strict` but types `rows[0]`, `list[i]` and
// `record[key]` as `T`, not `T | undefined`, so reading the first row of an
// empty query result compiles and fails at runtime. Turning the flag on
// surfaced 552 errors in 155 files, too many for one change. The ratchet stops
// new ones while the baseline burns down. When it is empty, set the flag in
// tsconfig.json and delete this gate; until then the gate refuses to run on a
// tsconfig.json that already sets it.
//
// SCOPE. Every project `pnpm typecheck` runs, each compiled the way
// `pnpm typecheck` compiles it (the TypeScript 7 `tsc`), plus the flag. That is
// what the flag will cover once set in tsconfig.json. A file two projects
// compile (a script that imports `src/`) is counted once. Every diagnostic is
// attributed to the flag, which holds only while the projects are clean without
// it, so CI runs `pnpm typecheck` before this gate. Run typecheck first locally
// too.
//
// COST. One `tsc --noEmit` per project, about 5 s in all.
//
// UPDATING THE BASELINE. `pnpm check:unchecked-indexed-access --write-baseline`,
// then commit the JSON: when counts fell (the gate passes and asks for this), or
// a file with an entry moved. To fix a rise, guard the read (`?.`, `??`, an
// explicit check) rather than raising the entry.

import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { INVOKED_TYPESCRIPT_PROJECTS } from './check-typescript-project-coverage'
import { isEntryPoint } from './entry-point'
import {
  runRatchetGate,
  type RatchetChange,
  type RatchetCounts,
} from './ratchet-baseline'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const BASELINE_PATH = resolve(ROOT, 'scripts/ci/unchecked-indexed-access.baseline.json')
const WRITE_COMMAND = 'pnpm check:unchecked-indexed-access --write-baseline'
const FLAG = 'noUncheckedIndexedAccess'
const SHOWN_PER_FILE = 20
/** The package whose `tsc` `pnpm typecheck` runs (`typescript` itself still serves the 6.0 API). */
const COMPILER_PACKAGE = '@typescript/native'
/** Compiler output can run to megabytes when a project is badly broken. */
const MAX_OUTPUT_BYTES = 256 * 1024 * 1024

/** Repository path → `line:column TScode message` for each diagnostic. */
export type IndexDiagnostics = ReadonlyMap<string, readonly string[]>

const DIAGNOSTIC_LINE =
  /^(?<file>.+?)\((?<line>\d+),(?<column>\d+)\): error (?<code>TS\d+): (?<message>.*)$/
/** A message chain continues on lines indented under its diagnostic. */
const CONTINUATION_LINE = /^\s+\S/

function compilerPath(): string {
  const require = createRequire(import.meta.url)
  const manifestPath = require.resolve(`${COMPILER_PACKAGE}/package.json`)
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    bin?: { tsc?: string }
  }
  if (!manifest.bin?.tsc) throw new Error(`${COMPILER_PACKAGE} has no tsc executable`)
  return resolve(dirname(manifestPath), manifest.bin.tsc)
}

/** What one compiler run left behind. */
export type TscRun = Readonly<{
  args: readonly string[]
  status: number | null
  signal: string | null
  stdout: string
  stderr: string
}>

function runTsc(root: string, args: readonly string[]): TscRun {
  const result = spawnSync(process.execPath, [compilerPath(), ...args], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: MAX_OUTPUT_BYTES,
  })
  if (result.error) throw result.error
  const { status, signal, stdout, stderr } = result
  return { args, status, signal, stdout, stderr }
}

/**
 * The output of a run that finished. Exit 0 is clean and 1 or 2 report
 * diagnostics, all on stdout. A crash (a Go panic) writes to stderr, and can
 * exit 2 with the check unfinished, so stderr output fails the run.
 */
function finishedOutput(run: TscRun): string {
  if (run.status === null || run.status > 2 || run.stderr.trim() !== '') {
    throw new Error(
      `tsc ${run.args.join(' ')} exited with ${run.status ?? run.signal}: ${run.stderr}`,
    )
  }
  return run.stdout
}

function isRepositorySource(root: string, file: string): boolean {
  const path = relative(root, resolve(root, file))
  return (
    !path.startsWith('..') &&
    !isAbsolute(path) &&
    !path.endsWith('.d.ts') &&
    !path.split('/').includes('node_modules')
  )
}

/**
 * The repository diagnostics of one finished run of `tsc --pretty false`. A
 * line it cannot place is an error, and so is a failed run that reports no
 * diagnostic at all.
 */
export function diagnosticsOfRun(root: string, run: TscRun): Map<string, Set<string>> {
  const perFile = new Map<string, Set<string>>()
  let reported = 0
  let current: { file: string; text: string } | undefined
  const flush = (): void => {
    if (!current || !isRepositorySource(root, current.file)) return
    const path = relative(root, resolve(root, current.file))
    perFile.set(path, (perFile.get(path) ?? new Set()).add(current.text))
  }
  for (const line of finishedOutput(run).split(/\r?\n/)) {
    if (line.trim() === '') continue
    const match = DIAGNOSTIC_LINE.exec(line)?.groups
    if (match?.file?.endsWith('.json')) {
      throw new Error(`tsc could not set the project up: ${line}`)
    }
    if (match) {
      flush()
      reported += 1
      current = {
        file: match.file ?? '',
        text: `${match.line}:${match.column} ${match.code} ${match.message}`,
      }
    } else if (current && CONTINUATION_LINE.test(line)) {
      current = { ...current, text: `${current.text} ${line.trim()}` }
    } else {
      throw new Error(`unexpected tsc output (a setup error?): ${line}`)
    }
  }
  flush()
  if (run.status !== 0 && reported === 0) {
    throw new Error(
      `tsc ${run.args.join(' ')} exited with ${run.status} but reported nothing`,
    )
  }
  return perFile
}

/** Diagnostics of each project compiled with `flags`, merged per repository file. */
export function collectDiagnostics(
  root: string,
  projects: readonly string[],
  flags: readonly string[],
): IndexDiagnostics {
  const merged = new Map<string, Set<string>>()
  for (const project of projects) {
    const run = runTsc(root, ['-p', project, '--noEmit', '--pretty', 'false', ...flags])
    for (const [file, found] of diagnosticsOfRun(root, run)) {
      merged.set(file, new Set([...(merged.get(file) ?? []), ...found]))
    }
  }
  return new Map(
    [...merged]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([file, found]) => [file, [...found].sort(byPosition)]),
  )
}

function byPosition(a: string, b: string): number {
  const [aLine = 0, aColumn = 0] = a.split(' ', 1)[0]?.split(':').map(Number) ?? []
  const [bLine = 0, bColumn = 0] = b.split(' ', 1)[0]?.split(':').map(Number) ?? []
  return aLine - bLine || aColumn - bColumn || a.localeCompare(b)
}

export function collectUncheckedIndexDiagnostics(
  root: string,
  projects: readonly string[] = INVOKED_TYPESCRIPT_PROJECTS,
): IndexDiagnostics {
  return collectDiagnostics(root, projects, [`--${FLAG}`])
}

/** The compiler options `tsc` resolves for a project, `extends` applied. */
export function compilerOptionsOf(
  root: string,
  project: string,
): Record<string, unknown> {
  const shown = JSON.parse(
    finishedOutput(runTsc(root, ['-p', project, '--showConfig'])),
  ) as {
    compilerOptions?: Record<string, unknown>
  }
  return shown.compilerOptions ?? {}
}

export function countsOf(diagnostics: IndexDiagnostics): RatchetCounts {
  return Object.fromEntries([...diagnostics].map(([path, found]) => [path, found.length]))
}

function explainRegressions(
  regressions: readonly RatchetChange[],
  diagnostics: IndexDiagnostics,
): string {
  const listed = regressions.map(({ file, baseline, current }) => {
    const found = diagnostics.get(file) ?? []
    const shown = found.slice(0, SHOWN_PER_FILE).map((line) => `    ${file}:${line}`)
    const more =
      found.length > SHOWN_PER_FILE ? [`    … ${found.length - SHOWN_PER_FILE} more`] : []
    return [`  ${file}: ${baseline} → ${current}`, ...shown, ...more].join('\n')
  })
  return (
    `${listed.join('\n')}\n\n` +
    'With noUncheckedIndexedAccess on, these reads may be undefined. Each file\n' +
    'above lists all its diagnostics, old and new; guard the new reads (`?.`,\n' +
    '`??`, an explicit check). Rewrite the baseline only when a file moved:\n' +
    `  ${WRITE_COMMAND}`
  )
}

function main(args: readonly string[]): number {
  const startedAt = performance.now()
  const setBy = INVOKED_TYPESCRIPT_PROJECTS.filter(
    (project) => compilerOptionsOf(ROOT, project)[FLAG] !== undefined,
  )
  if (setBy.length > 0) {
    console.error(
      `[unchecked-indexed-access] ${setBy.join(', ')} already set ${FLAG}. ` +
        'The flag now covers every file, so delete this gate and its baseline.',
    )
    return 1
  }
  const diagnostics = collectUncheckedIndexDiagnostics(ROOT)
  const current = countsOf(diagnostics)
  const total = Object.values(current).reduce((sum, count) => sum + count, 0)
  const seconds = ((performance.now() - startedAt) / 1000).toFixed(0)
  return runRatchetGate(
    {
      name: 'unchecked-indexed-access',
      baselinePath: BASELINE_PATH,
      writeCommand: WRITE_COMMAND,
      summary: `${total} diagnostic(s) in ${diagnostics.size} file(s), none above the baseline (${seconds}s)`,
      explainRegressions: (regressions) => explainRegressions(regressions, diagnostics),
    },
    current,
    args,
  )
}

if (isEntryPoint(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2))
}
