import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  EXCLUDED,
  buildContext,
  checkDocReferences,
  checkDocument,
  listDocFiles,
} from './check-doc-references'

const REPO = resolve(import.meta.dirname, '../..')
const made: string[] = []

/** A small checkout: one script, one source file and one operator command table. */
function checkout(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'doc-refs-'))
  made.push(root)
  const all: Record<string, string> = {
    'package.json': JSON.stringify({ scripts: { 'check:layout': 'x', ops: 'y' } }),
    'src/shared/clock.ts':
      'export function startOfDay() {}\nexport type PortalLink = {}\n',
    'scripts/ops/commands.ts':
      "export const COMMANDS = Object.freeze({\n  work: ['scripts/ops/work.ts'],\n  'db-roles': ['x'],\n})\n",
    ...files,
  }
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

function problems(file: string, text: string, files: Record<string, string> = {}) {
  const root = checkout({ [file]: text, ...files })
  return checkDocument(file, text, buildContext(root)).map((f) => f.ref)
}

afterEach(() => {
  for (const root of made.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('doc references: paths', () => {
  it('passes a path that exists, with a line number or a link anchor', () => {
    expect(
      problems('README.md', 'See `src/shared/clock.ts:12` and `src/shared/`.'),
    ).toEqual([])
    expect(problems('docs/a.md', '[clock](../src/shared/clock.ts#x)')).toEqual([])
  })

  it('fails a path that does not exist', () => {
    expect(problems('README.md', 'See `src/shared/gone.ts`.')).toEqual([
      'src/shared/gone.ts',
    ])
  })

  it('fails a relative link to a missing file but not a web link', () => {
    expect(
      problems('docs/a.md', '[x](./gone.md) [y](https://example.com/gone.md)'),
    ).toEqual(['docs/gone.md'])
  })

  it('accepts a glob that matches a file and fails one that matches none', () => {
    expect(problems('README.md', '`src/shared/*.ts` `src/**`')).toEqual([])
    expect(problems('README.md', '`src/shared/*.sql`')).toEqual(['src/shared/*.sql'])
  })

  it('does not read the label of a link to the web as a path', () => {
    expect(
      problems(
        'README.md',
        '[`docs/old.md`](https://github.com/o/r/blob/tag/docs/old.md)',
      ),
    ).toEqual([])
  })
})

describe('doc references: pnpm commands', () => {
  it('passes a script, a builtin and a known operator command', () => {
    expect(
      problems(
        'README.md',
        '`pnpm check:layout --write-baseline` `pnpm install` `pnpm ops work`',
      ),
    ).toEqual([])
  })

  it('fails an unknown script and an unknown operator command', () => {
    expect(problems('README.md', '`pnpm db:push`')).toEqual([
      'pnpm db:push: not a package.json script',
    ])
    expect(problems('README.md', '`pnpm ops nope`')).toEqual([
      'pnpm ops nope: not in the ops command table',
    ])
  })

  it('reads a command in a code block and ignores prose', () => {
    expect(problems('README.md', 'pnpm with care\n```sh\npnpm gone\n```')).toEqual([
      'pnpm gone: not a package.json script',
    ])
  })
})

describe('doc references: symbols', () => {
  const scoped = 'src/contexts/CONTEXT.md'

  it('passes a symbol the code defines', () => {
    expect(problems(scoped, '`startOfDay()` returns a `PortalLink`.')).toEqual([])
  })

  it('fails a call or a type that no code names', () => {
    expect(problems(scoped, '`endOfDay()` and `PortalGone`')).toEqual([
      'endOfDay',
      'PortalGone',
    ])
  })

  it('leaves plain words, bare camelCase and documents outside the scope alone', () => {
    expect(problems(scoped, '`portal` `reviewId` `Portal`')).toEqual([])
    expect(problems('README.md', '`endOfDay()`')).toEqual([])
  })
})

describe('doc references: ignore comment', () => {
  it('skips a line with a reason, on the line or the one before', () => {
    const ignore = '<!-- doc-ref-ignore: forbidden example -->'
    expect(problems('README.md', `\`pnpm db:push\` ${ignore}`)).toEqual([])
    expect(problems('README.md', `${ignore}\n\`pnpm db:push\``)).toEqual([])
  })

  it('does not skip a comment without a reason', () => {
    expect(problems('README.md', '`pnpm db:push` <!-- doc-ref-ignore: -->')).toHaveLength(
      1,
    )
  })
})

describe('doc references: which documents are read', () => {
  it('reads README, CONTEXT and docs but not decision records or excluded registers', () => {
    const root = checkout({
      'README.md': '',
      'docs/adr/0001-x.md': '',
      'docs/guide.md': '',
      'docs/operations/e2e-flake-register.md': '',
      'src/contexts/CONTEXT.md': '',
      'src/contexts/a.md': '',
    })
    expect(listDocFiles(root)).toEqual([
      'README.md',
      'docs/guide.md',
      'src/contexts/CONTEXT.md',
    ])
  })

  it('gives every exclusion a reason', () => {
    for (const reason of Object.values(EXCLUDED))
      expect(reason.length).toBeGreaterThan(10)
  })

  it('fails a whole checkout with one broken reference and passes without it', () => {
    const bad = checkout({ 'README.md': '`src/shared/gone.ts`' })
    const good = checkout({ 'README.md': '`src/shared/clock.ts`' })
    expect(checkDocReferences(bad)).toHaveLength(1)
    expect(checkDocReferences(good)).toEqual([])
  })
})

describe('doc references: this repository', () => {
  it('has no broken reference', () => {
    expect(checkDocReferences(REPO)).toEqual([])
  })
})
