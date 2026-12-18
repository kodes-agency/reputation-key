import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { type CompilerOptions, JsxEmit, ScriptTarget } from '@typescript/native/sync'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  findAsyncActionsWithoutPending,
  loadRepositoryProgram,
} from './check-async-button-actions'

const OPTIONS: CompilerOptions = {
  strict: true,
  noEmit: true,
  jsx: JsxEmit.Preserve,
  target: ScriptTarget.ES2022,
  lib: ['lib.es2022.d.ts'],
  types: [],
  skipLibCheck: true,
}

// A Button of the repository's shape: it takes `pending`, a plain control does not.
const PRELUDE = `
declare namespace JSX {
  interface IntrinsicElements { [tag: string]: unknown }
  interface ElementChildrenAttribute { children: unknown }
}
type Props = { pending?: boolean; asChild?: boolean; onClick?: () => unknown; children?: unknown }
declare function Button(props: Props): unknown
declare function MenuItem(props: Omit<Props, 'pending'>): unknown
declare const save: () => Promise<void>
declare const note: () => void
`

describe('async button actions use pending', () => {
  let root: string

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'repkey-async-button-'))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  function lines(jsx: string, path = 'src/screen.tsx'): number[] {
    const file = join(root, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, `${PRELUDE}\nexport const view = (\n${jsx}\n)\n`)
    return findAsyncActionsWithoutPending({
      root,
      rootNames: [file],
      options: OPTIONS,
    }).map((hit) => hit.line)
  }

  it('flags an async handler on a Button that is not pending', () => {
    expect(lines('<Button onClick={async () => { await save() }} />')).toHaveLength(1)
    expect(lines('<Button onClick={save} />')).toHaveLength(1)
    expect(lines('<Button onClick={() => save()} />')).toHaveLength(1)
  })

  it('accepts a Button given pending', () => {
    expect(lines('<Button pending={false} onClick={save} />')).toEqual([])
  })

  it('accepts a handler that returns nothing', () => {
    expect(lines('<Button onClick={note} />')).toEqual([])
    expect(lines('<Button onClick={() => void save()} />')).toEqual([])
  })

  it('ignores elements that take no pending prop', () => {
    expect(lines('<MenuItem onClick={save} />')).toEqual([])
    expect(lines('<button onClick={save} />')).toEqual([])
  })

  it('skips asChild and spread elements', () => {
    expect(lines('<Button asChild onClick={save} />')).toEqual([])
    expect(lines('<Button {...{}} onClick={save} />')).toEqual([])
  })

  it('reports the line of the element', () => {
    const found = lines('<div>\n<Button onClick={save} />\n</div>')
    expect(found).toEqual([PRELUDE.split('\n').length + 3])
  })

  it('leaves tests, stories and fixtures alone', () => {
    const jsx = '<Button onClick={save} />'
    expect(lines(jsx, 'src/screen.test.tsx')).toEqual([])
    expect(lines(jsx, 'src/screen.stories.tsx')).toEqual([])
    expect(lines(jsx, 'src/__fixtures__/screen.tsx')).toEqual([])
    expect(lines(jsx, 'scripts/screen.tsx')).toEqual([])
  })

  it('checks every project pnpm typecheck runs, on the base options', () => {
    // An empty program finds no hit, so a loader that lost files would pass.
    const root = resolve(import.meta.dirname, '../..')
    const input = loadRepositoryProgram(root)

    expect(input.rootNames).toContain(resolve(root, 'src/start.ts'))
    expect(input.rootNames).toContain(resolve(root, 'scripts/seed-e2e-user.ts'))
    expect(input.options.strict).toBe(true)
  })
})
