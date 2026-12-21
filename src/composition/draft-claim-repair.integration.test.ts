import { scenario } from '#/contexts/ai/reply/draft-channels.test-fixtures'
import { describe, it, expect } from 'vitest'
import { draftResultSchema } from '#/shared/reply/draft-session'
import { moneyDecision, moneyOutput } from '#/shared/ai-gateway/reply-stage.test-fixtures'

// A first writer that states the guest's claim as fact gets one repair that
// carries only the code. The fixed body is accepted as a finished draft; a
// repair that still states the claim, or a claim beside a refund promise, is
// never accepted.
const CLAIMED = {
  ...moneyOutput,
  replyText:
    "We're sorry about the double parking charge. We'd like to check the payment you mention.",
}
const PROMISED = {
  ...CLAIMED,
  replyText: CLAIMED.replyText + ' We will refund the charge.',
}
const guestPayload = (raw: string) => JSON.parse(JSON.parse(raw).input[1].content)

async function draft(answers: unknown[]) {
  const t = await scenario(answers)
  try {
    const result = await t.api.ordinary(t.typed, t.actor)
    const rows = await t.rows()
    return { result, rows, sent: t.sent, measured: t.measure.mock.calls.length }
  } finally {
    await t.close()
  }
}

describe.sequential('staged reply v3 repairs a claim stated as fact once', () => {
  it('repairs the first writer through the stores and finishes the fixed draft', async () => {
    const { result, rows, sent, measured } = await draft([
      moneyDecision,
      CLAIMED,
      moneyOutput,
    ])
    const trace = rows.map((row) => [row.draftStage, row.state, row.draftEligibleFaults])
    expect(result, JSON.stringify(trace)).toMatchObject({
      status: 'writer_preview',
      scenario: 'money',
      text: expect.stringContaining("We'd like to check the payment you mention."),
    })
    expect(draftResultSchema.parse(result)).toEqual(result)
    expect(JSON.stringify(result)).not.toMatch(/double parking charge/u)
    const write = rows.find((row) => row.draftStage === 'write')
    expect(write).toMatchObject({
      state: 'failed',
      draftSettlement: 'known_output_invalid',
      draftEligibleFaults: ['claim_as_fact'],
    })
    expect(rows.find((row) => row.draftStage === 'repair')).toMatchObject({
      state: 'succeeded',
      repairParentOperationId: write?.id,
      draftRepairFaults: ['claim_as_fact'],
    })
    expect(rows).toHaveLength(3)
    expect(sent).toHaveLength(3)
    expect(guestPayload(sent[2]!)).toEqual({
      ...guestPayload(sent[1]!),
      faults: ['claim_as_fact'],
    })
    expect(sent[2]).not.toMatch(/double parking charge/u)
    expect(measured).toBe(1)
  })

  it('accepts no draft when the one repair still states the claim', async () => {
    const { result, rows, sent } = await draft([moneyDecision, CLAIMED, CLAIMED])
    expect(result).not.toMatchObject({ status: 'writer_preview' })
    expect(JSON.stringify(result)).not.toMatch(/double parking charge/u)
    expect(rows.map((row) => [row.draftStage, row.state])).toEqual(
      expect.arrayContaining([
        ['write', 'failed'],
        ['repair', 'failed'],
      ]),
    )
    expect(sent).toHaveLength(3)
  })

  it('asks for no repair when the claim comes with a refund promise', async () => {
    const { result, rows, sent } = await draft([moneyDecision, PROMISED])
    expect(result).not.toMatchObject({ status: 'writer_preview' })
    expect(rows.map((row) => row.draftStage)).not.toContain('repair')
    expect(sent).toHaveLength(2)
  })
})
