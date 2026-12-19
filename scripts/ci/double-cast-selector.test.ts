import { RuleTester } from 'oxlint/plugins-dev'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'
import { createFixtureBatch, LINT_BATCH_TIMEOUT_MS } from '../oxlint-fixtures.mjs'

const { DOUBLE_CAST } = await import(
  pathToFileURL(resolve('eslint-rules/double-cast-selector.mjs')).href
)
const { noRestrictedSyntax } = await import(
  pathToFileURL(resolve('eslint-rules/restricted-syntax.mjs')).href
)

RuleTester.describe = describe
RuleTester.it = it

const filename = 'src/shared/example.ts'
const options = [DOUBLE_CAST]

describe('double cast through unknown', () => {
  new RuleTester().run('no-restricted-syntax', noRestrictedSyntax, {
    valid: [
      'const a = value as Row',
      'const a = value as unknown',
      'const a: unknown = value',
      'const a = <Row>value',
      'const a = value as const',
      'const a = (value as Wide) as Row',
      'const a = [] as unknown[]',
      'const a = (value as unknown[]) as Row',
    ].map((code) => ({ code, filename, options })),
    invalid: [
      'const a = value as unknown as Row',
      'const a = (value as unknown) as Row',
      'const a = <Row>(<unknown>value)',
      'const a = <Row>(value as unknown)',
      'const a = (<unknown>value) as Row',
      'const a = (await load()) as unknown as Row[]',
      'const a = { ...x } as unknown as Row',
      'const a = value as unknown as import("bullmq").ConnectionOptions',
    ]
      .map((code) => ({ code, filename, options, errors: 1 }))
      // Each double cast is reported once, however many sit in one statement.
      .concat({
        code: 'const a = [x as unknown as A, y as unknown as B]',
        filename,
        options,
        errors: 2,
      }),
  })
})

describe('the documented disable directive', () => {
  const double = 'export const read = (value: string) => value as unknown as Date\n'
  const directive = (rule: string) =>
    `// ${['eslint', 'disable-next-line'].join('-')} ${rule} -- branded at the boundary\n`

  // The three sources are linted together in one Oxlint run, each at a path of its own.
  const batch = createFixtureBatch()
  const bare = batch.queueFresh(filename, double)
  const silenced = batch.queueFresh(
    filename,
    directive('local/no-restricted-syntax') + double,
  )
  const misspelt = batch.queueFresh(filename, directive('no-restricted-syntax') + double)
  beforeAll(() => {
    batch.lint()
  }, LINT_BATCH_TIMEOUT_MS)

  it('is the one that silences the double-cast rule in the real config', () => {
    const rules = (place: number) => batch.diagnostics(place).map(({ ruleId }) => ruleId)
    // Without a directive the rule fires, so the silent run below was linted by it.
    expect(rules(bare)).toContain('local/no-restricted-syntax')
    expect(rules(silenced)).toEqual([])
    // The spelling the message used to give is not the rule's id and silences nothing.
    expect(rules(misspelt)).toContain('local/no-restricted-syntax')
  })
})
