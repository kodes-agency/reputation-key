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
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { LINT_BATCH_TIMEOUT_MS, lintSources } from '../oxlint-fixtures.mjs'

const BAD = {
  file: 'src/shared/oxlint-fixture-bad.ts',
  source: 'var a = 1\nexport { a }\n',
}
const GOOD = { file: 'src/shared/oxlint-fixture-good.ts', source: 'export const a = 1\n' }
const GUEST_SERVER = {
  file: 'src/contexts/guest/rights/oxlint-fixture.server.ts',
  source: "import '#/contexts/identity/domain/errors'\n",
}
const UNUSED_DIRECTIVE = {
  file: 'src/shared/oxlint-fixture-unused.ts',
  source: '// eslint-disable-next-line no-debugger\nexport const a = 1\n',
}
// One path with three sources: the helper lints them in three runs, in this order.
const SAME_PATH = [
  BAD,
  { file: BAD.file, source: 'export const a = 1\n' },
  { file: BAD.file, source: 'debugger\n' },
]

describe('lintSources', () => {
  // The fixtures of the first four tests go in one call, which is also three
  // runs: the first holds every path once, the other two the later sources of BAD.file.
  const ruleIdsOf = (messages: readonly { ruleId: string }[] | undefined) =>
    messages?.map(({ ruleId }) => ruleId)
  let results: ReturnType<typeof lintSources> = []
  beforeAll(() => {
    results = lintSources([
      BAD,
      GOOD,
      GUEST_SERVER,
      UNUSED_DIRECTIVE,
      ...SAME_PATH.slice(1),
    ])
  }, LINT_BATCH_TIMEOUT_MS)

  it('reports a rule on a bad fixture and nothing on a clean one, linted together', () => {
    const [bad, good] = results
    expect(ruleIdsOf(bad)).toContain('no-var')
    expect(bad?.find(({ ruleId }) => ruleId === 'no-var')).toMatchObject({
      severity: 'error',
      line: 1,
    })
    expect(good).toEqual([])
  })

  it('names plugin rules as plugin/rule', () => {
    expect(ruleIdsOf(results[2])).toEqual(
      expect.arrayContaining([
        'local/cross-context-public-api',
        'boundaries/dependencies',
      ]),
    )
  })

  it('lints two sources of one path separately, in the order given', () => {
    expect([results[0], results[4], results[5]].map(ruleIdsOf)).toEqual([
      ['no-var'],
      [],
      ['no-debugger'],
    ])
  })

  it(
    'does not keep a fixture from one call in the next',
    () => {
      // The call above wrote BAD.file; this one writes a clean source at the same path.
      expect(lintSources([{ file: BAD.file, source: 'export const a = 1\n' }])).toEqual([
        [],
      ])
    },
    LINT_BATCH_TIMEOUT_MS,
  )

  it('returns an unused disable directive under its own id', () => {
    expect(ruleIdsOf(results[3])).toEqual(['unused-disable-directive'])
  })

  it(
    'fails on a fixture at an ignored path, which would otherwise read as clean',
    () => {
      expect(() =>
        lintSources([{ file: 'src/routeTree.gen.ts', source: 'debugger\n' }]),
      ).toThrow(/linted 0 of 1 fixtures/u)
      expect(() =>
        lintSources([GOOD, { file: 'dist/oxlint-fixture.ts', source: '\n' }]),
      ).toThrow(/linted 1 of 2 fixtures/u)
    },
    LINT_BATCH_TIMEOUT_MS,
  )

  it(
    'fails on a fixture that does not parse, which no rule reports on',
    () => {
      expect(() => lintSources([{ file: GOOD.file, source: 'const = ;\n' }])).toThrow(
        /names no rule/u,
      )
    },
    LINT_BATCH_TIMEOUT_MS,
  )

  it(
    'fails when the config cannot load its plugin',
    () => {
      const directory = mkdtempSync(join(tmpdir(), 'oxlint fixtures config '))
      try {
        const config = join(directory, 'oxlintrc.json')
        writeFileSync(config, JSON.stringify({ jsPlugins: ['./missing-plugin.mjs'] }))
        expect(() => lintSources([GOOD], { config })).toThrow(/no JSON report/u)
      } finally {
        rmSync(directory, { recursive: true, force: true })
      }
    },
    LINT_BATCH_TIMEOUT_MS,
  )

  /** Lints one clean file in a process of its own, which clears orphaned copies first. */
  const lintInNewProcess = () => {
    const helper = new URL('../oxlint-fixtures.mjs', import.meta.url).href
    return spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { lintSources } from ${JSON.stringify(helper)}\nlintSources([{ file: 'scripts/oxlint-fixture.mjs', source: 'export const a = 1\\n' }])`,
      ],
      { encoding: 'utf8' },
    )
  }
  // A finished process's id, as a worker stopped by the test runner leaves behind.
  const endedPid = () => spawnSync(process.execPath, ['-e', '']).pid

  // Both folders are planted before one new process lints, and the process
  // answers both tests: it clears the copy it can remove, and it lints all the
  // same past the copy it cannot. A random suffix keeps the names unpredictable.
  describe('with orphaned copies', () => {
    let removable = ''
    let foreign = ''
    let locked = ''
    let run: ReturnType<typeof lintInNewProcess> | undefined

    beforeAll(() => {
      removable = mkdtempSync(join(tmpdir(), `oxlint-fixtures-${endedPid()}-orphan-`))
      // A read-only folder stands in for a copy that belongs to another user.
      foreign = mkdtempSync(join(tmpdir(), `oxlint-fixtures-${endedPid()}-foreign-`))
      locked = join(foreign, 'locked')
      mkdirSync(locked)
      writeFileSync(join(locked, 'file'), '')
      chmodSync(locked, 0o555)
      run = lintInNewProcess()
    }, LINT_BATCH_TIMEOUT_MS)

    afterAll(() => {
      if (existsSync(locked)) chmodSync(locked, 0o755)
      for (const folder of [removable, foreign]) {
        if (folder !== '') rmSync(folder, { recursive: true, force: true })
      }
    })

    it('removes the copy of a process that ended without running its exit handler', () => {
      expect(run?.stderr).toBe('')
      expect(run?.status).toBe(0)
      expect(existsSync(removable)).toBe(false)
    })

    it('lints all the same when an orphaned copy cannot be removed', () => {
      expect(run?.stderr).toBe('')
      expect(run?.status).toBe(0)
    })
  })

  it.each(['/etc/passwd', '../outside.ts'])('refuses the path %s', (file) => {
    expect(() => lintSources([{ file, source: '' }])).toThrow(/inside the repository/u)
  })
})
