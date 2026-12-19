import { beforeAll, describe, expect, it } from 'vitest'
import {
  createFixtureBatch,
  LINT_BATCH_TIMEOUT_MS,
} from '../../../scripts/oxlint-fixtures.mjs'

const RULE_ID = 'local/zod-v4'

// Every fixture goes to Oxlint in one run: `fixture` queues one while the file
// is collected, at a numbered sibling of the path when an earlier one holds it.
const batch = createFixtureBatch()
const fixture = (code: string) =>
  batch.queueFresh('src/shared/architecture/zod-v4-fixture.ts', code)

beforeAll(() => {
  batch.lint()
}, LINT_BATCH_TIMEOUT_MS)

// diagnostics throws when the batch was not linted, and the helper throws when
// a fixture was not linted, so an empty list means the file was linted and the
// rule did not fire.
const ruleMessages = (place: number) =>
  batch.diagnostics(place).filter(({ ruleId }) => ruleId === RULE_ID)

describe('Zod v4 lint rule', () => {
  const packageRoot = fixture("import { z } from 'zod'")
  it('rejects the ambiguous package-root import', () => {
    const messages = ruleMessages(packageRoot)

    expect(messages).toHaveLength(1)
    expect(messages[0]).toMatchObject({ line: 1, ruleId: RULE_ID })
  })

  const legacy = fixture(`
      export { z } from 'zod/v3'
      const runtime = require('zod')
      const lazy = import('zod/v3')
    `)
  it('rejects legacy re-exports and runtime module loads', () => {
    const messages = ruleMessages(legacy)

    expect(messages.map(({ line }) => line)).toEqual([2, 3, 4])
  })

  const deprecated = fixture(`
      import zodDefault, { z as schema } from 'zod/v4'
      import * as zodNamespace from 'zod/v4'
      const id = schema.string().uuid()
      const instant = schema.string().datetime({ offset: true })
      const url = zodDefault.string().url()
      const email = zodNamespace.string().email()
    `)
  it('rejects deprecated string format methods', () => {
    const messages = ruleMessages(deprecated)

    expect(messages.map(({ line }) => line)).toEqual([4, 5, 6, 7])
  })

  const current = fixture(`
      import { z } from 'zod/v4'
      const id = z.uuid()
      const instant = z.iso.datetime({ offset: true })
    `)
  it('accepts explicit v4 imports and current format schemas', () => {
    const messages = ruleMessages(current)

    expect(messages).toEqual([])
  })

  const commented = fixture(`
      // import { z } from 'zod'
      const migrationNote = "replace z.string().uuid()"
    `)
  it('does not treat comments or string literals as code', () => {
    const messages = ruleMessages(commented)

    expect(messages).toEqual([])
  })
})
