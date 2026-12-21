import { describe, expect, it } from 'vitest'
import {
  acceptedEditDistance,
  draftAction,
  isDraftRequestMeasurementEvent,
  type DraftEditMetric,
} from './draft-measurement'

const GENERATION = '5a000000-0000-4000-8000-000000000001'
const REPLY = '5a000000-0000-4000-8000-000000000002'
const metric = (change: Partial<DraftEditMetric> = {}): DraftEditMetric => ({
  generationId: GENERATION,
  replyId: REPLY,
  replyRevision: 6,
  distance: 0.01,
  ...change,
})
const plain = {
  admission: 'interactive',
  shorter: false,
  override: false,
  languageChanged: false,
  tone: false,
} as const

describe('draftAction', () => {
  it('keeps a background request background whatever the browser asked for', () => {
    expect(
      draftAction({ ...plain, admission: 'background', requested: 'try_again' }),
    ).toEqual({ intent: 'background', trigger: 'draft' })
  })

  it.each([
    ['a scenario override', { override: true }],
    ['an explicit language change', { languageChanged: true }],
  ])('counts %s as an explicit draft, never Try again', (_name, facts) => {
    expect(draftAction({ ...plain, ...facts, requested: 'try_again' })).toEqual({
      intent: 'explicit',
      trigger: 'draft',
    })
  })

  it('takes Shorter and tone from the request the server derived, not the claim', () => {
    expect(draftAction({ ...plain, shorter: true, requested: 'draft' })).toEqual({
      intent: 'explicit',
      trigger: 'shorter',
    })
    expect(draftAction({ ...plain, tone: true })).toEqual({
      intent: 'explicit',
      trigger: 'tone',
    })
    expect(draftAction({ ...plain, requested: 'shorter' })).toEqual({
      intent: 'explicit',
      trigger: 'draft',
    })
    expect(draftAction({ ...plain, requested: 'tone' })).toEqual({
      intent: 'explicit',
      trigger: 'draft',
    })
  })

  it('keeps a deliberate Try again and defaults to draft', () => {
    expect(draftAction({ ...plain, requested: 'try_again' }).trigger).toBe('try_again')
    expect(draftAction(plain).trigger).toBe('draft')
  })
})

describe('acceptedEditDistance', () => {
  const before = { id: REPLY, stateRevision: 6 }

  it('accepts a finite distance for the exact generation and predecessor pair', () => {
    expect(acceptedEditDistance(metric(), before, GENERATION)).toBe(0.01)
    expect(acceptedEditDistance(metric({ distance: 0 }), before, GENERATION)).toBe(0)
    expect(acceptedEditDistance(metric({ distance: 1 }), before, GENERATION)).toBe(1)
  })

  it.each([
    ['no metric', undefined],
    ['another generation', metric({ generationId: REPLY })],
    ['a null generation', metric({ generationId: null })],
    ['another reply', metric({ replyId: GENERATION })],
    ['a stale revision', metric({ replyRevision: 5 })],
    ['an unknown distance', metric({ distance: null })],
    ['a negative distance', metric({ distance: -0.1 })],
    ['a distance above one', metric({ distance: 1.01 })],
    ['NaN', metric({ distance: Number.NaN })],
    ['infinity', metric({ distance: Number.POSITIVE_INFINITY })],
  ])('leaves %s unknown', (_name, input) => {
    expect(acceptedEditDistance(input, before, GENERATION)).toBeNull()
  })

  it('has nothing to measure without a live assignment', () => {
    expect(acceptedEditDistance(metric(), before, null)).toBeNull()
  })
})

describe('isDraftRequestMeasurementEvent', () => {
  it('tells the v3 request-key event from the legacy generation event', () => {
    expect(
      isDraftRequestMeasurementEvent({
        version: 'v3',
        requestKey: GENERATION,
        event: 'undo',
      }),
    ).toBe(true)
    expect(
      isDraftRequestMeasurementEvent({
        generationId: GENERATION,
        baseReplyRevision: 1,
        event: 'shown',
      }),
    ).toBe(false)
  })
})
