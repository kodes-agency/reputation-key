import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  type CompilerOptions,
  ModuleKind,
  ModuleResolutionKind,
} from '@typescript/native/sync'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  findTestOnlyModules,
  isTestSide,
  judge,
  UNWIRED_MODULES,
} from './check-test-only-modules'

const optionsAt = (root: string): CompilerOptions => ({
  moduleResolution: ModuleResolutionKind.Bundler,
  module: ModuleKind.ESNext,
  allowImportingTsExtensions: true,
  paths: { '#/*': [join(root, 'src/*')] },
})

describe('test-only modules', () => {
  let root: string

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'repkey-test-only-'))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  function hits(files: Readonly<Record<string, string>>, entries: string[] = []) {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), text)
    }
    return findTestOnlyModules({
      root,
      files: Object.keys(files),
      options: optionsAt(root),
      entries,
    }).map(({ module }) => module)
  }

  it('flags a module that only a test imports', () => {
    expect(
      hits({
        'src/a/helper.ts': 'export const helper = 1\n',
        'src/a/helper.test.ts': "import { helper } from './helper'\nvoid helper\n",
      }),
    ).toEqual(['src/a/helper.ts'])
  })

  it('flags a module that only a story or Storybook imports, by relative path or alias', () => {
    expect(
      hits({
        'src/a/data.ts': 'export const data = 1\n',
        'src/a/page.stories.tsx': "import { data } from '#/a/data'\nvoid data\n",
        'src/b/more.ts': 'export const more = 1\n',
        '.storybook/preview.ts': "import { more } from '../src/b/more'\nvoid more\n",
      }),
    ).toEqual(['src/a/data.ts', 'src/b/more.ts'])
  })

  it('counts dynamic and type-only imports as importers', () => {
    expect(
      hits({
        'src/a/lazy.ts': 'export const lazy = 1\n',
        'src/a/types.ts': 'export type Shape = number\n',
        'src/a/use.ts':
          "import type { Shape } from './types'\nexport const load = () => import('./lazy')\nexport type S = Shape\n",
      }),
    ).toEqual([])
  })

  it.each([
    ['require()', "const x = require('./x')\nvoid x\n"],
    ['import = require()', "import x = require('./x')\nvoid x\n"],
    ['export ... from', "export { a } from './x'\n"],
    ['import type', "export type T = import('./x').T\n"],
    ['declare module', "export {}\ndeclare module './x' {}\n"],
    ['no-substitution template', 'const x = require(`./x`)\nvoid x\n'],
  ])('flags a module whose only importer is a test using %s', (_name, text) => {
    expect(
      hits({
        'src/a/x.ts': 'export const a = 1\nexport type T = number\n',
        'src/a/x.test.ts': text,
      }),
    ).toEqual(['src/a/x.ts'])
  })

  it('passes a module with one production importer beside its tests', () => {
    expect(
      hits({
        'src/a/shared.ts': 'export const shared = 1\n',
        'src/a/shared.test.ts': "import { shared } from './shared'\nvoid shared\n",
        'src/a/use.ts':
          "import { shared } from './shared'\nexport const value = shared\n",
        'scripts/tool.ts': "import { value } from '../src/a/use'\nvoid value\n",
      }),
    ).toEqual([])
  })

  it('counts scripts and server files as production importers', () => {
    expect(
      hits({
        'src/a/job.ts': 'export const job = 1\n',
        'scripts/run.ts': "import { job } from '../src/a/job'\nvoid job\n",
      }),
    ).toEqual([])
  })

  it('leaves test-side modules, named test support and test-support folders alone', () => {
    const user = (name: string) => `import * as x from '${name}'\nvoid x\n`
    expect(
      hits({
        'src/a/rows.test-fixtures.ts': 'export const rows = 1\n',
        'src/a/rows-fixtures-large.ts': 'export const large = 1\n',
        'src/a/page.stories.play.ts': 'export const play = 1\n',
        'src/a/form-harness.ts': 'export const form = 1\n',
        'src/a/testing/world.ts': 'export const world = 1\n',
        'src/a/__fixtures__/stand-in.ts': 'export const stand = 1\n',
        'src/shared/architecture/policy.ts': 'export const policy = 1\n',
        'src/a/all.test.ts': [
          './rows.test-fixtures',
          './rows-fixtures-large',
          './page.stories.play',
          './form-harness',
          './testing/world',
          './__fixtures__/stand-in',
          '../shared/architecture/policy',
        ]
          .map(user)
          .join(''),
      }),
    ).toEqual([])
  })

  it('leaves routes, listed entries and modules nobody imports alone', () => {
    expect(
      hits(
        {
          'src/routes/page.tsx': 'export const page = 1\n',
          'src/routes/page.test.tsx': "import { page } from './page'\nvoid page\n",
          'src/a/entry.ts': 'export const entry = 1\n',
          'src/a/entry.test.ts': "import { entry } from './entry'\nvoid entry\n",
          'src/a/orphan.ts': 'export const orphan = 1\n',
        },
        ['src/a/entry.ts'],
      ),
    ).toEqual([])
  })

  it('ignores a module importing itself', () => {
    expect(hits({ 'src/a/self.ts': "import './self'\nexport const self = 1\n" })).toEqual(
      [],
    )
  })
})

describe('test-side files', () => {
  it.each([
    'src/a/x.test.ts',
    'src/a/x.integration.test.tsx',
    'src/a/x.stories.tsx',
    'src/a/x.test-fixtures.ts',
    '.storybook/preview.tsx',
    'e2e/inbox.spec.ts',
  ])('%s is test-side', (path) => {
    expect(isTestSide(path)).toBe(true)
  })

  it.each(['src/a/x.ts', 'scripts/ci/x.ts', 'server/plugins/x.ts'])(
    '%s is production',
    (path) => {
      expect(isTestSide(path)).toBe(false)
    },
  )
})

describe('unwired modules list', () => {
  const hit = (module: string) => ({ module, importers: ['src/a.test.ts'] })

  it('explains a listed module and reports an unlisted one', () => {
    const [listed] = Object.keys(UNWIRED_MODULES)
    expect(listed).toBeDefined()
    const { unexplained } = judge([hit(listed ?? ''), hit('src/new.ts')])
    expect(unexplained.map(({ module }) => module)).toEqual(['src/new.ts'])
  })

  it('reports a listed module that is no longer test-only', () => {
    expect(judge([], { 'src/gone.ts': 'wired now' }).stale).toEqual(['src/gone.ts'])
  })

  it('gives every entry a reason', () => {
    for (const reason of Object.values(UNWIRED_MODULES)) {
      expect(reason.length).toBeGreaterThan(10)
    }
  })
})
