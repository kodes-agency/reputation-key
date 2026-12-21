import {
  scenario,
  type DraftScenario,
} from '#/contexts/ai/reply/draft-channels.test-fixtures'
import { eq } from 'drizzle-orm'
import { describe, it, expect } from 'vitest'
import { draftResultSchema } from '#/shared/reply/draft-session'
import { properties } from '#/shared/db/schema'

// A pest the guest reports beside the work done on it is the work only at a
// business whose Google primary category says it removes pests. Anywhere else
// the classifier's praise answer is a cue conflict and no writer is sent.
const KITCHEN =
  'They got rid of the roaches in our kitchen in one visit. The technician was on time and polite.'
const PEST = 'Pest control service'
const praise = {
  case: 'praise',
  primary: [1],
  primaryTopic: null,
  secondary: [{ kind: 'praise', refs: [2], topic: null }],
  pointCoverage: 'complete',
  seriousRefs: [],
  disputeRefs: [],
  problemRefs: [],
  praiseRefs: [1, 2],
  uncertainty: 'clear',
  avoidSpans: [],
}
const reply = {
  languageCode: 'en-Latn',
  mainPoint: [1],
  replyText:
    'Thank you for trusting our team with your kitchen. We are glad the visit went smoothly.',
}

function setCategory(t: DraftScenario, category: string | null) {
  return t.db
    .update(properties)
    .set({
      googlePrimaryCategory: category,
      googlePrimaryCategoryUpdatedAt: category ? new Date() : null,
    })
    .where(eq(properties.id, t.f.property))
}

/** `afterClassifierSent` runs once the classifier request has left. */
async function draftAt(
  category: string | null,
  afterClassifierSent?: (t: DraftScenario) => Promise<unknown>,
) {
  const t = await scenario([praise, reply], { text: KITCHEN })
  try {
    await setCategory(t, category)
    if (afterClassifierSent)
      t.transmitted.mockImplementation(async (n) => {
        if (n === 1) await afterClassifierSent(t)
      })
    const result = await t.api.ordinary(await t.read(), t.actor)
    const rows = await t.rows()
    return {
      result,
      sent: t.sent,
      stages: rows.map((row) => [row.draftStage, row.state]),
    }
  } finally {
    await t.close()
  }
}

describe.sequential('staged reply v3 at a pest-control business', () => {
  it('writes and finishes a draft after a pest praise answer when the Google primary category removes pests', async () => {
    const { result, stages, sent } = await draftAt(PEST)
    expect(stages, JSON.stringify(result)).toEqual(
      expect.arrayContaining([
        ['classify', 'succeeded'],
        ['write', 'succeeded'],
      ]),
    )
    expect(stages).toHaveLength(2)
    expect(result).toMatchObject({
      status: 'writer_preview',
      scenario: 'praise',
      text: expect.stringContaining(reply.replyText),
      credential: expect.stringMatching(/^rv1\.writer-preview-v1\./u),
    })
    expect(draftResultSchema.parse(result)).toEqual(result)
    expect(sent).toHaveLength(2)
    expect(sent.join('\n')).not.toMatch(/pestControl|Pest control service/u)
  })

  it.each([['Hotel'], [null]])(
    'refuses the same answer before any writer for the category %s',
    async (category) => {
      const { result, stages, sent } = await draftAt(category)
      expect(result).toMatchObject({ status: 'unavailable' })
      expect(stages).toEqual([['classify', 'failed']])
      expect(sent).toHaveLength(1)
    },
  )

  it.each([['Hotel'], ['Termite control service'], [null]])(
    'closes the written request when the category changes to %s after the classifier was sent',
    async (next) => {
      const { result, stages, sent } = await draftAt(PEST, (t) => setCategory(t, next))
      expect(result).toMatchObject({ status: 'unavailable' })
      expect(stages).not.toContainEqual(['write', expect.anything()])
      expect(sent).toHaveLength(1)
    },
  )

  it('still writes when the same category is saved again after the classifier was sent', async () => {
    const { result, sent } = await draftAt(PEST, (t) => setCategory(t, PEST))
    expect(result).toMatchObject({ status: 'writer_preview', scenario: 'praise' })
    expect(sent).toHaveLength(2)
  })
})
