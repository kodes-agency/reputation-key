import { describe, expect, it } from 'vitest'
import type { ReplyLibraryDto } from '#/contexts/reputation/library/contracts'
import type {
  ScenarioComparison,
  ScenarioPreview,
  ScenarioResult,
} from '#/contexts/reputation/library/scenario-voice.contracts'
import { BUILTIN_REPLY_VOICE, resolveVoice } from '#/shared/reply-library/reply-voice'
import { EMPTY_SCENARIO_STATE } from '#/shared/reply-library/scenario-settings'
import { previewCommand } from './reply-scenario-model'
import {
  afterApply,
  afterPreview,
  heldReview,
  reviewCurrent,
} from './reply-scenario-session'

const comparison: ScenarioComparison = {
  impacts: [],
  examples: [],
  changed: true,
  facts: { propertyName: 'Harbor Hotel', languageTag: 'en-Latn' },
}
const preview: ScenarioPreview = previewCommand({
  propertyId: '10000000-0000-4000-8000-000000000101',
  versions: { account: 7, property: 3 },
  changes: {
    rows: [
      {
        scenario: 'praise',
        language: 'all',
        topic: 'base',
        set: { closing: { action: 'omit' } },
        reset: [],
      },
    ],
    details: [],
  },
})

function library(result?: ScenarioResult): ReplyLibraryDto {
  return {
    voice: resolveVoice(BUILTIN_REPLY_VOICE, null, null),
    voiceVersion: { account: 7, property: 3 },
    templates: [],
    supportedLanguages: ['en-Latn'],
    canManage: true,
    scenarioState: EMPTY_SCENARIO_STATE,
    ...(result === undefined ? {} : { scenarioResult: result }),
  }
}

describe('preview', () => {
  it('opens a review bound to the previewed patch', () => {
    const session = afterPreview(
      preview,
      library({ status: 'preview', confirmation: 'v1.token', comparison }),
    )
    const review = heldReview(session)
    expect(session.step).toBe('reviewing')
    expect(review?.comparison).toBe(comparison)
    expect(review && reviewCurrent(review, preview)).toBe(true)
  })

  it('makes a review stale once the patch or versions change', () => {
    const session = afterPreview(
      preview,
      library({ status: 'preview', confirmation: 'v1.token', comparison }),
    )
    const review = heldReview(session)
    const moved = { ...preview, expectedPropertyVersion: 4 }
    expect(review && reviewCurrent(review, moved)).toBe(false)
  })

  it('also checks the public name and full tag even without a voice version change', () => {
    const result = afterPreview(
      preview,
      library({ status: 'preview', confirmation: 'v1.token', comparison }),
    )
    const review = heldReview(result)
    if (!review) throw new Error('Expected a review')
    expect(reviewCurrent(review, preview, comparison.facts)).toBe(true)
    expect(
      reviewCurrent(review, preview, {
        ...comparison.facts,
        languageTag: 'en-Latn-GB',
      }),
    ).toBe(false)
    expect(
      reviewCurrent(review, preview, {
        ...comparison.facts,
        propertyName: 'Harbor Inn',
      }),
    ).toBe(false)
  })

  it('keeps editing with the refreshed comparison on a conflict', () => {
    const session = afterPreview(
      preview,
      library({ status: 'conflict', message: 'Settings changed.', comparison }),
    )
    expect(session).toEqual({
      step: 'editing',
      notice: { tone: 'warning', message: 'Settings changed.', comparison },
    })
  })

  it('never treats a missing answer as a preview', () => {
    expect(afterPreview(preview, library())).toMatchObject({
      step: 'editing',
      notice: { tone: 'error' },
    })
  })

  it('never treats a saved answer to a preview as a review', () => {
    expect(afterPreview(preview, library({ status: 'saved' })).step).toBe('editing')
  })
})

describe('apply', () => {
  it('reports saved and unchanged separately', () => {
    expect(afterApply(library({ status: 'saved' }))).toEqual({
      step: 'saved',
      unchanged: false,
    })
    expect(afterApply(library({ status: 'unchanged' }))).toEqual({
      step: 'saved',
      unchanged: true,
    })
  })

  it('returns to editing on a refusal so the admin can review again', () => {
    expect(
      afterApply(library({ status: 'invalid', message: 'Choose a signer.' })),
    ).toEqual({ step: 'editing', notice: { tone: 'error', message: 'Choose a signer.' } })
  })

  it('does not claim a save without an answer', () => {
    expect(afterApply(library()).step).toBe('editing')
  })
})
