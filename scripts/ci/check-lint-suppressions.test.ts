import { spawnSync, type SpawnSyncReturns } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { findGuardedDisables, findLintHiders } from '../check-lint-suppressions.mjs'

// Spelled in pieces so this file holds no disable directive of its own.
const directive = (body: string, tool = 'eslint') => [tool, 'disable'].join('-') + body
const NEL = '\u0085'

describe('guarded lint disables', () => {
  it.each(['eslint', 'oxlint'])('fails on a %s disable of a guarded rule', (tool) => {
    for (const source of [
      `// ${directive(' max-lines', tool)}`,
      `// ${directive('-next-line max-lines', tool)}`,
      `/* ${directive(' max-lines */', tool)}`,
      `// ${directive('-next-line test-quality/no-skip', tool)}`,
      `// ${directive(' source-policy/component-server', tool)}`,
      `// ${directive(' no-console, max-lines', tool)}`,
      `// ${directive(' max-lines -- too long', tool)}`,
      `/* ${directive(' no-console,\n max-lines */', tool)}`,
      `/* ${directive(' "max-lines" */', tool)}`,
      `/* ${directive(' */', tool)}`,
      `const a = 1 // ${directive('-line', tool)}`,
    ]) {
      expect(findGuardedDisables(`const x = 1\n${source}\n`), source).toHaveLength(1)
    }
  })

  // Oxlint reads a directive more loosely than ESLint did, and each form below
  // disabled max-lines with the old check printing OK.
  it.each([
    ['a plugin prefix on a native rule', ' eslint/max-lines'],
    ['another plugin prefix', ' foo/max-lines'],
    ['the typescript prefix', ' typescript/max-lines'],
    ['a scoped prefix', ' @eslint/max-lines'],
    ['a space-separated list', ' no-debugger max-lines'],
    ['a space-separated list after a plugin rule', ' max-lines local/no-foo'],
    [
      'a guarded rule after another rule, split by white space',
      ' no-debugger test-quality/checks',
    ],
    [
      'a guarded rule split by a comma and white space',
      ' no-debugger,\tsource-policy/component-server',
    ],
    ['a reason with no space before the dashes', ' max-lines-- reason'],
    ['a reason with no space on either side', ' max-lines--reason'],
    ['a rule with a quoted name', " 'max-lines'"],
    ['a trailing rule behind a long list', ' a, b c d max-lines'],
  ])('fails on %s', (_name, list) => {
    for (const tool of ['eslint', 'oxlint']) {
      for (const [open, close] of [
        ['/*', ' */'],
        ['//', ''],
      ] as const) {
        const source = `const x = 1\n${open} ${directive(list, tool)}${close}\n`
        expect(findGuardedDisables(source), source).toHaveLength(1)
      }
      const nextLine = `// ${directive(`-next-line${list}`, tool)}\nconst x = 1\n`
      expect(findGuardedDisables(nextLine), nextLine).toHaveLength(1)
    }
  })

  // Rust's white space, which Oxlint trims and splits by, holds U+0085 (NEL) and
  // JavaScript's \s does not: each of these disabled max-lines with the guard
  // printing OK.
  it.each([
    ['NEL before the keyword', `/*${NEL}${directive(' max-lines */')}`],
    ['NEL after the keyword', `/* ${directive(`${NEL}max-lines */`)}`],
    ['a bare disable ended by NEL', `/* ${directive(`${NEL}*/`)}`],
    ['NEL in a line comment', `//${NEL}${directive(' test-quality/checks')}`],
  ])('fails on %s', (_name, comment) => {
    expect(findGuardedDisables(`const x = 1\n${comment}\n`), comment).toHaveLength(1)
  })

  // Oxlint reads a directive in an HTML-like comment of a script; the TypeScript
  // parser sees a syntax error there and no comment at all.
  it.each([
    ['an opening HTML comment', `<!--${directive('')}`],
    ['an opening HTML comment and a guarded rule', `<!-- ${directive(' max-lines')}`],
    ['a closing HTML comment', `--> ${directive(' source-policy/component-server')}`],
  ])('fails on %s in a script', (_name, comment) => {
    const source = `${comment}\nvar unused = 1\n`
    for (const file of ['a.cjs', 'a.js', 'a.ts']) {
      expect(findGuardedDisables(source, file), `${file}: ${source}`).toHaveLength(1)
    }
  })

  it.each([
    ['another rule', `// ${directive('-next-line no-console')}`],
    ['another rule after NEL', `/*${NEL}${directive(' no-debugger */')}`],
    ['another rule in an HTML comment', `<!-- ${directive(' no-debugger')}`],
    [
      'another rule and an oxlint prefix',
      `// ${directive('-next-line no-console', 'oxlint')}`,
    ],
    ['other source-policy rule', `// ${directive(' source-policy/browser-server')}`],
    [
      'a list of unguarded rules',
      `/* ${directive(' no-console, no-debugger local/zod-v4 */')}`,
    ],
    [
      'guarded name only in the reason',
      `// ${directive(' no-console -- not max-lines')}`,
    ],
    [
      'guarded name only in a reason with no space before the dashes',
      `// ${directive(' no-console-- not max-lines')}`,
    ],
    ['an enable comment', `/* ${['eslint', 'enable'].join('-')} max-lines */`],
    ['text in a string', `const text = '// ${directive(' max-lines')}'`],
    ['text in a template', `const text = \`/* ${directive(' max-lines */')}\``],
    [
      'text in a regular expression',
      `const pattern = /\\/\\/ ${directive(' max-lines')}/u`,
    ],
    [
      'prose that mentions a directive',
      `// write ${directive('-next-line max-lines')} to skip it`,
    ],
  ])('allows %s', (_name, source) => {
    expect(findGuardedDisables(source)).toEqual([])
  })

  it('reads a directive in JSX but not JSX text', () => {
    const inJsx = `export const a = <div>{/* ${directive(' max-lines */')}}</div>\n`
    expect(findGuardedDisables(inJsx, 'a.tsx')).toHaveLength(1)
    const text = `export const a = <div>// ${directive(' max-lines')}</div>\n`
    expect(findGuardedDisables(text, 'a.tsx')).toEqual([])
  })

  it('reads a directive in a file with a hashbang', () => {
    const source = `#!/usr/bin/env node\n// ${directive(' max-lines')}\n`
    expect(findGuardedDisables(source, 'a.mjs')).toHaveLength(1)
  })

  it('reports the line of the directive', () => {
    expect(findGuardedDisables(`a\nb\n// ${directive(' max-lines')}\n`)[0]?.line).toBe(3)
  })
})

describe('what hides files from lint', () => {
  const clean = {
    files: ['oxlint.config.ts', 'src/a.ts'],
    linted: ['oxlint.config.ts', 'src/a.ts'],
    hasEslintIgnore: false,
  }

  it('finds nothing in a tree with the one root config', () => {
    expect(findLintHiders(clean)).toEqual([])
  })

  it.each([
    'src/nested/.oxlintrc.json',
    'src/nested/.oxlintrc.jsonc',
    '.oxlintrc.json',
    'src/nested/oxlint.config.ts',
    'src/nested/oxlint.config.mjs',
    'oxlint.config.js',
  ])('finds the second config %s', (file) => {
    expect(
      findLintHiders({
        ...clean,
        files: [...clean.files, file],
        linted: [...clean.linted, file],
      }),
    ).toEqual([expect.stringContaining(file)])
  })

  it('finds an .eslintignore, tracked or only on disk', () => {
    expect(
      findLintHiders({ ...clean, files: [...clean.files, '.eslintignore'] }),
    ).toEqual([expect.stringContaining('.eslintignore')])
    expect(findLintHiders({ ...clean, hasEslintIgnore: true })).toEqual([
      expect.stringContaining('.eslintignore'),
    ])
  })

  it('finds each source file Oxlint does not list, and not other or generated files', () => {
    const unlisted = ['lib/app.min.js', 'src/range-min.tsx', 'src/price_min.ts']
    expect(
      findLintHiders({
        ...clean,
        files: [
          ...clean.files,
          ...unlisted,
          'lib/app.min.css',
          'notes.txt',
          'src/routeTree.gen.ts',
          'src/shared/generated/schema.ts',
        ],
      }),
    ).toEqual(unlisted.map((file) => `${file}: Oxlint does not lint this file`))
  })

  it('finds every source file when Oxlint lists none', () => {
    expect(findLintHiders({ ...clean, linted: [] })).toEqual([
      expect.stringContaining('oxlint.config.ts'),
      expect.stringContaining('src/a.ts'),
    ])
  })
})

describe('the command', () => {
  const script = resolve('scripts/check-lint-suppressions.mjs')

  /**
   * A throwaway git repository holding `files`, with the command run in it, by
   * path (default: through a symlink in the repository, as `pnpm lint` may).
   */
  function inRepository(
    files: Record<string, string>,
    check: (run: (path?: string) => SpawnSyncReturns<string>, directory: string) => void,
    { ignored = [] }: { ignored?: string[] } = {},
  ) {
    const directory = mkdtempSync(join(tmpdir(), 'lint suppressions '))
    try {
      expect(spawnSync('git', ['init', '--quiet', directory]).status).toBe(0)
      writeFileSync(
        join(directory, '.gitignore'),
        `${[...ignored, 'check.mjs'].join('\n')}\n`,
      )
      for (const [name, text] of Object.entries(files)) {
        mkdirSync(dirname(join(directory, name)), { recursive: true })
        writeFileSync(join(directory, name), text)
      }
      expect(spawnSync('git', ['add', '-f', '-A'], { cwd: directory }).status).toBe(0)
      const link = join(directory, 'check.mjs')
      symlinkSync(script, link)
      check(
        (path = link) =>
          spawnSync(process.execPath, [path], { cwd: directory, encoding: 'utf8' }),
        directory,
      )
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  }

  const root = {
    'oxlint.config.ts': 'export default {}\n',
    'fixture.ts': 'export const value = 1\n',
  }

  it('passes on a clean tree, through a symlink as well', () => {
    inRepository(root, (run) => {
      expect(run().status).toBe(0)
      expect(run(script).status).toBe(0)
    })
  })

  it.each([
    'max-lines',
    'test-quality/checks',
    'source-policy/component-server',
    'no-debugger max-lines',
    'foo/max-lines',
    'max-lines-- reason',
  ])('fails on a planted %s disable, including through a symlink', (rule) => {
    inRepository(
      {
        ...root,
        'fixture.ts': `/* ${directive(` ${rule} */`)}\nexport const value = 1\n`,
      },
      (run) => {
        for (const path of [script, undefined]) {
          const result = run(path)
          expect(result.status).toBe(1)
          expect(result.stderr).toContain('fixture.ts:1')
        }
      },
    )
  })

  it.each([
    [
      'a nested .oxlintrc.json',
      { 'src/.oxlintrc.json': '{"rules":{}}' },
      'src/.oxlintrc.json',
    ],
    [
      'a nested oxlint config module',
      { 'src/oxlint.config.ts': 'export default {}\n' },
      'src/oxlint.config.ts',
    ],
    ['an .eslintignore', { '.eslintignore': 'e2e/\n' }, '.eslintignore'],
    ['a .min. source file', { 'lib/app.min.js': 'debugger\n' }, 'lib/app.min.js'],
    ['a -min. source file', { 'src/range-min.tsx': 'debugger\n' }, 'src/range-min.tsx'],
    ['a _min. source file', { 'src/price_min.ts': 'debugger\n' }, 'src/price_min.ts'],
    [
      'a -min. test file',
      { 'src/rating-min.test.ts': 'debugger\n' },
      'src/rating-min.test.ts',
    ],
  ])('fails on %s', (_name, extra, named) => {
    inRepository({ ...root, ...extra }, (run) => {
      const result = run()
      expect(result.status).toBe(1)
      expect(result.stderr).toContain(named)
    })
  })

  it('fails on a tracked source file that .gitignore matches', () => {
    inRepository(
      { ...root, 'coverage/report.ts': 'export {}\n' },
      (run) => {
        const result = run()
        expect(result.status).toBe(1)
        expect(result.stderr).toContain('coverage/report.ts')
      },
      { ignored: ['coverage/'] },
    )
  })

  it('fails on an .eslintignore that git does not list', () => {
    inRepository(
      root,
      (run, directory) => {
        expect(run().status).toBe(0)
        writeFileSync(join(directory, '.eslintignore'), 'e2e/\n')
        const result = run()
        expect(result.status).toBe(1)
        expect(result.stderr).toContain('.eslintignore')
      },
      { ignored: ['.eslintignore'] },
    )
  })
})
