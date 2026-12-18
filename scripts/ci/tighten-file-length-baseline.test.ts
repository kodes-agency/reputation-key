import { spawnSync, type SpawnSyncReturns } from 'node:child_process'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tightenCeilings } from './tighten-file-length-baseline'

describe('tightening file-length ceilings', () => {
  it('lowers a ceiling to the current size', () => {
    expect(tightenCeilings({ 'a.ts': 1524 }, { 'a.ts': 900 })).toEqual({ 'a.ts': 900 })
  })

  it('never raises a ceiling', () => {
    expect(tightenCeilings({ 'a.ts': 900 }, { 'a.ts': 1200 })).toEqual({ 'a.ts': 900 })
  })

  it('drops a file that is back under the common limit', () => {
    expect(tightenCeilings({ 'a.ts': 1524 }, { 'a.ts': 2 })).toEqual({})
    expect(tightenCeilings({ 'a.ts': 1524 }, { 'a.ts': 800 })).toEqual({})
  })

  it('drops a file that no longer exists', () => {
    expect(tightenCeilings({ 'gone.ts': 1000 }, {})).toEqual({})
  })

  const code = (count: number) =>
    Array.from({ length: count }, (_, i) => `export const value${i} = ${i}\n`).join('')

  /** A project folder with the baseline and the files, and the tightener run in it. */
  function inProject(
    baseline: Record<string, number>,
    files: Record<string, string>,
    check: (project: {
      baselinePath: string
      run: () => SpawnSyncReturns<string>
    }) => void,
  ) {
    const directory = mkdtempSync(join(tmpdir(), 'file length '))
    try {
      mkdirSync(join(directory, 'scripts/ci'), { recursive: true })
      symlinkSync(resolve('node_modules'), join(directory, 'node_modules'))
      const baselinePath = join(directory, 'scripts/ci/file-length.baseline.json')
      writeFileSync(baselinePath, JSON.stringify(baseline))
      for (const [name, text] of Object.entries(files)) {
        writeFileSync(join(directory, name), text)
      }
      const link = join(directory, 'tighten.ts')
      symlinkSync(resolve('scripts/ci/tighten-file-length-baseline.ts'), link)
      const run = () =>
        spawnSync(process.execPath, ['--import', 'tsx', link], {
          cwd: directory,
          encoding: 'utf8',
        })
      check({ baselinePath, run })
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  }

  it('rewrites current Oxlint counts through a symlink without raising a ceiling', () => {
    inProject(
      {
        'shrunk.ts': 1000,
        'grown.ts': 900,
        'small.ts': 1000,
        'empty.ts': 1000,
        'gone.ts': 1000,
      },
      {
        'shrunk.ts': `// comment\n\n${code(850)}`,
        'grown.ts': code(950),
        'small.ts': code(2),
        'empty.ts': '// comment only\n\n',
      },
      ({ baselinePath, run }) => {
        const result = run()
        expect(result.stderr).toBe('')
        expect(result.status).toBe(0)
        expect(result.stdout).toContain('[file-length]')
        const expected = { 'grown.ts': 900, 'shrunk.ts': 850 }
        expect(JSON.parse(readFileSync(baselinePath, 'utf8'))).toEqual(expected)
        expect(run().status).toBe(0)
        expect(JSON.parse(readFileSync(baselinePath, 'utf8'))).toEqual(expected)
      },
    )
  })

  it('counts a file whose eslint-disable directive tries to switch the rule off', () => {
    inProject(
      { 'hidden.ts': 1000 },
      { 'hidden.ts': `/* ${['eslint', 'disable'].join('-')} max-lines */\n${code(850)}` },
      ({ baselinePath, run }) => {
        expect(run().status).toBe(0)
        expect(JSON.parse(readFileSync(baselinePath, 'utf8'))).toEqual({
          'hidden.ts': 850,
        })
      },
    )
  })

  it('refuses a file with an oxlint-disable directive, which Oxlint always honours', () => {
    inProject(
      { 'hidden.ts': 1000 },
      { 'hidden.ts': `/* ${['oxlint', 'disable'].join('-')} max-lines */\n${code(850)}` },
      ({ baselinePath, run }) => {
        const result = run()
        expect(result.status).toBe(1)
        expect(result.stderr).toContain('cannot count the lines of hidden.ts')
        expect(JSON.parse(readFileSync(baselinePath, 'utf8'))).toEqual({
          'hidden.ts': 1000,
        })
      },
    )
  })

  it('fails, and leaves the baseline alone, on a file it cannot count', () => {
    inProject(
      { 'broken.ts': 1000 },
      { 'broken.ts': 'const = ;\n' },
      ({ baselinePath, run }) => {
        const result = run()
        expect(result.status).toBe(1)
        expect(result.stderr).toContain('cannot count the lines of broken.ts')
        expect(JSON.parse(readFileSync(baselinePath, 'utf8'))).toEqual({
          'broken.ts': 1000,
        })
      },
    )
  })
})
