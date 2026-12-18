import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  collectDiagnostics,
  collectUncheckedIndexDiagnostics,
  compilerOptionsOf,
  countsOf,
  diagnosticsOfRun,
  type TscRun,
} from './check-unchecked-indexed-access'
import { INVOKED_TYPESCRIPT_PROJECTS } from './check-typescript-project-coverage'
import { compareWithBaseline, parseBaseline, serializeBaseline } from './ratchet-baseline'

const ROOT = resolve(import.meta.dirname, '../..')

// Small and self-contained: no repository types, only the ES2022 lib.
const FIXTURE_OPTIONS = {
  strict: true,
  noEmit: true,
  target: 'es2022',
  lib: ['es2022'],
  types: [],
  skipLibCheck: true,
}

const UNGUARDED = 'export const firstX = (rows: { x: number }[]): number => rows[0].x\n'
const GUARDED =
  'export const firstX = (rows: { x: number }[]): number | undefined => rows[0]?.x\n'

function writeProject(
  root: string,
  name: string,
  files: readonly string[],
  options: Record<string, unknown> = FIXTURE_OPTIONS,
): void {
  writeFileSync(join(root, name), JSON.stringify({ compilerOptions: options, files }))
}

describe('noUncheckedIndexedAccess ratchet', () => {
  let root: string

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'repkey-unchecked-index-'))
    writeFileSync(join(root, 'unguarded.ts'), UNGUARDED)
    writeFileSync(join(root, 'guarded.ts'), GUARDED)
    writeProject(root, 'tsconfig.json', ['unguarded.ts', 'guarded.ts'])
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('fails an unguarded arr[0].x that no baseline entry covers', () => {
    const diagnostics = collectUncheckedIndexDiagnostics(root, ['tsconfig.json'])

    const column = UNGUARDED.indexOf('rows[0]') + 1
    expect([...diagnostics]).toEqual([
      ['unguarded.ts', [`1:${column} TS2532 Object is possibly 'undefined'.`]],
    ])
    expect(compareWithBaseline({}, countsOf(diagnostics)).regressions).toEqual([
      { file: 'unguarded.ts', baseline: 0, current: 1 },
    ])
  })

  it('passes the same read once the baseline records it', () => {
    const current = countsOf(collectUncheckedIndexDiagnostics(root, ['tsconfig.json']))

    expect(compareWithBaseline({ 'unguarded.ts': 1 }, current)).toEqual({
      regressions: [],
      improvements: [],
    })
  })

  it('counts only what the flag adds: the fixture is clean without it', () => {
    expect([...collectDiagnostics(root, ['tsconfig.json'], [])]).toEqual([])
  })

  it('counts a file once when two projects compile it', () => {
    writeProject(root, 'tsconfig.other.json', ['unguarded.ts'])

    const diagnostics = collectUncheckedIndexDiagnostics(root, [
      'tsconfig.json',
      'tsconfig.other.json',
    ])

    expect(countsOf(diagnostics)).toEqual({ 'unguarded.ts': 1 })
  })

  it('stops on a project tsc cannot set up instead of counting its error', () => {
    writeProject(root, 'tsconfig.json', ['unguarded.ts'], {
      ...FIXTURE_OPTIONS,
      notACompilerOption: true,
    })

    expect(() => collectUncheckedIndexDiagnostics(root, ['tsconfig.json'])).toThrow(
      /could not set the project up/,
    )
  })

  it('stops when the compiler crashes part-way, whatever it printed before', () => {
    const crashed: TscRun = {
      args: ['-p', 'tsconfig.json'],
      status: 2,
      signal: null,
      stdout: "unguarded.ts(1,58): error TS2532: Object is possibly 'undefined'.\n",
      stderr: 'panic: runtime error: index out of range\n',
    }

    expect(() => diagnosticsOfRun(root, crashed)).toThrow(/panic: runtime error/)
  })

  it('stops on a failed run that reports no diagnostic', () => {
    const silent: TscRun = {
      args: ['-p', 'tsconfig.json'],
      status: 2,
      signal: null,
      stdout: '',
      stderr: '',
    }

    expect(() => diagnosticsOfRun(root, silent)).toThrow(
      /exited with 2 but reported nothing/,
    )
  })

  it('checks strict projects that do not set the flag yet', () => {
    // The gate adds the flag itself. Once a project sets it, delete the gate.
    for (const project of INVOKED_TYPESCRIPT_PROJECTS) {
      const options = compilerOptionsOf(ROOT, project)

      expect(options.strict, project).toBe(true)
      expect(options.noUncheckedIndexedAccess, project).toBeUndefined()
    }
  })

  it('keeps the committed baseline in its generated form', () => {
    // A hand edit or a merge of two baselines must still be exactly what
    // --write-baseline would produce, or the next rewrite diffs noisily.
    const bytes = readFileSync(
      resolve(ROOT, 'scripts/ci/unchecked-indexed-access.baseline.json'),
      'utf8',
    )

    expect(serializeBaseline(parseBaseline(bytes))).toBe(bytes)
  })
})
