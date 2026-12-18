import { Linter } from 'eslint'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

const { DOUBLE_CAST } = await import(
  pathToFileURL(resolve('eslint-rules/double-cast-selector.mjs')).href
)

function hits(code: string): number {
  return new Linter()
    .verify(
      code,
      [
        {
          files: ['**/*.ts'],
          languageOptions: { parser: tseslint.parser },
          rules: { 'no-restricted-syntax': ['error', DOUBLE_CAST] },
        },
      ],
      { filename: 'src/shared/example.ts' },
    )
    .filter(({ ruleId }) => ruleId === 'no-restricted-syntax').length
}

describe('double cast through unknown', () => {
  it.each([
    'const a = value as unknown as Row',
    'const a = (value as unknown) as Row',
    'const a = <Row>(<unknown>value)',
    'const a = <Row>(value as unknown)',
    'const a = (<unknown>value) as Row',
    'const a = (await load()) as unknown as Row[]',
    'const a = { ...x } as unknown as Row',
    'const a = value as unknown as import("bullmq").ConnectionOptions',
  ])('flags %s', (code) => {
    expect(hits(code)).toBe(1)
  })

  it.each([
    'const a = value as Row',
    'const a = value as unknown',
    'const a: unknown = value',
    'const a = <Row>value',
    'const a = value as const',
    'const a = (value as Wide) as Row',
    'const a = [] as unknown[]',
    'const a = (value as unknown[]) as Row',
  ])('allows %s', (code) => {
    expect(hits(code)).toBe(0)
  })

  it('reports each double cast once', () => {
    expect(hits('const a = [x as unknown as A, y as unknown as B]')).toBe(2)
  })

  it('is silenced by a disable comment with a reason', () => {
    const code = [
      '// eslint-disable-next-line local/no-restricted-syntax -- branded at the boundary',
      'const a = value as unknown as Row',
    ].join('\n')
    expect(hits(code)).toBe(0)
  })
})
