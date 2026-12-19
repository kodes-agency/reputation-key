import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { lintSources } from '../oxlint-fixtures.mjs'

const BAD = {
  file: 'src/shared/oxlint-fixture-bad.ts',
  source: 'var a = 1\nexport { a }\n',
}
const GOOD = { file: 'src/shared/oxlint-fixture-good.ts', source: 'export const a = 1\n' }

describe('lintSources', () => {
  it('reports a rule on a bad fixture and nothing on a clean one, linted together', () => {
    const [bad, good] = lintSources([BAD, GOOD])
    expect(bad?.map(({ ruleId }) => ruleId)).toContain('no-var')
    expect(bad?.find(({ ruleId }) => ruleId === 'no-var')).toMatchObject({
      severity: 'error',
      line: 1,
    })
    expect(good).toEqual([])
  })

  it('names plugin rules as plugin/rule', () => {
    const [messages] = lintSources([
      {
        file: 'src/contexts/guest/rights/oxlint-fixture.server.ts',
        source: "import '#/contexts/identity/domain/errors'\n",
      },
    ])
    expect(messages?.map(({ ruleId }) => ruleId)).toEqual(
      expect.arrayContaining([
        'local/cross-context-public-api',
        'boundaries/dependencies',
      ]),
    )
  })

  it('lints two sources of one path separately, in the order given', () => {
    const results = lintSources([
      { file: BAD.file, source: 'var a = 1\nexport { a }\n' },
      { file: BAD.file, source: 'export const a = 1\n' },
      { file: BAD.file, source: 'debugger\n' },
    ])
    expect(results.map((messages) => messages.map(({ ruleId }) => ruleId))).toEqual([
      ['no-var'],
      [],
      ['no-debugger'],
    ])
  })

  it('does not keep a fixture from one call in the next', () => {
    lintSources([BAD])
    expect(lintSources([{ file: BAD.file, source: 'export const a = 1\n' }])).toEqual([
      [],
    ])
  })

  it('returns an unused disable directive under its own id', () => {
    const [messages] = lintSources([
      {
        file: GOOD.file,
        source: '// eslint-disable-next-line no-debugger\nexport const a = 1\n',
      },
    ])
    expect(messages?.map(({ ruleId }) => ruleId)).toEqual(['unused-disable-directive'])
  })

  it('fails on a fixture at an ignored path, which would otherwise read as clean', () => {
    expect(() =>
      lintSources([{ file: 'src/routeTree.gen.ts', source: 'debugger\n' }]),
    ).toThrow(/linted 0 of 1 fixtures/u)
    expect(() =>
      lintSources([GOOD, { file: 'dist/oxlint-fixture.ts', source: '\n' }]),
    ).toThrow(/linted 1 of 2 fixtures/u)
  })

  it('fails on a fixture that does not parse, which no rule reports on', () => {
    expect(() => lintSources([{ file: GOOD.file, source: 'const = ;\n' }])).toThrow(
      /names no rule/u,
    )
  })

  it('fails when the config cannot load its plugin', () => {
    const directory = mkdtempSync(join(tmpdir(), 'oxlint fixtures config '))
    try {
      const config = join(directory, 'oxlintrc.json')
      writeFileSync(config, JSON.stringify({ jsPlugins: ['./missing-plugin.mjs'] }))
      expect(() => lintSources([GOOD], { config })).toThrow(/no JSON report/u)
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  /** Lints one clean file in a process of its own, which clears orphaned copies first. */
  const lintInNewProcess = () => {
    const helper = new URL('../oxlint-fixtures.mjs', import.meta.url).href
    return spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { lintSource } from ${JSON.stringify(helper)}\nlintSource('scripts/oxlint-fixture.mjs', 'export const a = 1\\n')`,
      ],
      { encoding: 'utf8' },
    )
  }
  // A finished process's id, as a worker stopped by the test runner leaves behind.
  const endedPid = () => spawnSync(process.execPath, ['-e', '']).pid

  it('removes the copy of a process that ended without running its exit handler', () => {
    const orphan = join(tmpdir(), `oxlint-fixtures-${endedPid()}-orphan`)
    mkdirSync(orphan, { recursive: true })
    try {
      const run = lintInNewProcess()
      expect(run.stderr).toBe('')
      expect(run.status).toBe(0)
      expect(existsSync(orphan)).toBe(false)
    } finally {
      rmSync(orphan, { recursive: true, force: true })
    }
  })

  it('lints all the same when an orphaned copy cannot be removed', () => {
    // A read-only folder stands in for a copy that belongs to another user.
    const orphan = join(tmpdir(), `oxlint-fixtures-${endedPid()}-foreign`)
    const locked = join(orphan, 'locked')
    mkdirSync(locked, { recursive: true })
    writeFileSync(join(locked, 'file'), '')
    chmodSync(locked, 0o555)
    try {
      const run = lintInNewProcess()
      expect(run.stderr).toBe('')
      expect(run.status).toBe(0)
    } finally {
      chmodSync(locked, 0o755)
      rmSync(orphan, { recursive: true, force: true })
    }
  })

  it.each(['/etc/passwd', '../outside.ts'])('refuses the path %s', (file) => {
    expect(() => lintSources([{ file, source: '' }])).toThrow(/inside the repository/u)
  })
})
