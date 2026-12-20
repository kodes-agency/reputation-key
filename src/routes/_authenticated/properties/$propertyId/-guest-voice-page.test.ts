// What Guest voice draws for each state of the shared page reader: every answer
// reaches its own screen, a failed or incompatible read offers its retry (and reload
// guidance when only a fresh page can help), a view draws the display form of the
// accepted read, and a historic "All time" bookmark still picks the automatic dates.
import { describe, expect, it, vi } from 'vitest'
import {
  GUEST_VOICE_CONTRACT,
  type GuestVoicePageRead,
} from '#/contexts/ai/guest-voice/contracts'
import {
  CHECK_IN_PREPARING,
  CHECK_IN_SMALL,
  CHECK_IN_UNKNOWN_BREAKDOWN,
  CHECK_IN_WAITING,
  HAMPTON_READ,
} from '#/contexts/ai/guest-voice/ui/guest-voice-fixtures-check-in'
import type { GuestVoicePageReadState } from '#/contexts/ai/guest-voice/ui/guest-voice-reads'
import type { GuestVoiceDrawerHost } from '#/contexts/ai/guest-voice/ui/guest-voice-v2-body'
import type { RatingGoalCardView } from '#/contexts/reporting/rating-goals/contracts'
import {
  guestVoiceGoalOf,
  guestVoicePageContent,
  guestVoiceV2RangeOf,
} from './-guest-voice-page'

const retry = { onRetry: vi.fn(), retrying: false }
const drawer: GuestVoiceDrawerHost = {
  target: null,
  onTargetChange: vi.fn(),
  read: { status: 'pending' },
}

const DISABLED: GuestVoicePageRead = {
  contract: GUEST_VOICE_CONTRACT,
  status: 'disabled',
}
const FAILED: GuestVoicePageRead = {
  contract: GUEST_VOICE_CONTRACT,
  status: 'failed',
  reason: 'source',
}
const UNKNOWN_TOTAL: GuestVoicePageRead = {
  contract: GUEST_VOICE_CONTRACT,
  status: 'unknown_total',
}

type Ready = Extract<GuestVoicePageReadState, Readonly<{ status: 'ready' }>>

function ready(page: GuestVoicePageRead, answer: GuestVoicePageRead = page): Ready {
  return {
    status: 'ready',
    page,
    answer,
    readNumber: 3,
    busy: false,
    shownRange: 'auto',
    fetching: false,
    retry,
    recheck: vi.fn(),
  }
}

describe('guestVoicePageContent', () => {
  it('waits while nothing is accepted for the visit', () => {
    expect(guestVoicePageContent({ status: 'loading' })).toEqual({ kind: 'loading' })
  })

  it.each([false, true])(
    'offers the retry of a failed read, with reload guidance %s',
    (reload) => {
      const state = { status: 'failed', error: new Error('x'), reload, retry } as const
      expect(guestVoicePageContent(state)).toEqual({ kind: 'failed', retry, reload })
    },
  )

  it('says AI is off when it is, and nothing else', () => {
    expect(guestVoicePageContent(ready(DISABLED), { drawer })).toEqual({
      kind: 'disabled',
    })
  })

  it.each([
    ['failed', FAILED],
    ['unknown_total', UNKNOWN_TOTAL],
  ])('draws a %s answer with its retry and no detail', (_status, page) => {
    expect(guestVoicePageContent(ready(page), { drawer })).toEqual({
      kind: 'read',
      view: { read: page, retry, newerSearchRefusal: false },
    })
  })

  it.each([
    ['preparing', CHECK_IN_PREPARING],
    ['coverage_only', CHECK_IN_WAITING],
    ['not_enough_reviews', CHECK_IN_SMALL],
    ['ready', HAMPTON_READ],
  ])('draws a %s answer with the detail host', (status, page) => {
    expect(page.status).toBe(status)
    expect(
      guestVoicePageContent(ready(page), { drawer, newerSearchRefusal: true }),
    ).toEqual({
      kind: 'read',
      view: { read: page, retry, newerSearchRefusal: true, drawer },
    })
  })

  it('draws the display form of a stalled start, never the answer details are checked against', () => {
    const content = guestVoicePageContent(
      ready(CHECK_IN_UNKNOWN_BREAKDOWN, CHECK_IN_PREPARING),
    )
    expect(content).toMatchObject({
      kind: 'read',
      view: { read: CHECK_IN_UNKNOWN_BREAKDOWN },
    })
  })
})

describe('guestVoiceV2RangeOf', () => {
  it('reads a bookmark that still says "All time" as the automatic window', () => {
    expect(guestVoiceV2RangeOf('all')).toBe('auto')
  })

  it.each(['auto', '30d', '90d', '180d', '365d'] as const)('keeps %s', (range) => {
    expect(guestVoiceV2RangeOf(range)).toBe(range)
  })
})

describe('guestVoiceGoalOf', () => {
  const card = (over: Partial<RatingGoalCardView> = {}) =>
    ({
      state: 'active',
      mode: 'climb',
      target: 4.6,
      status: 'below_pace',
      google: {
        shows: 4.4,
        reviewCount: 120,
        asOf: '2026-10-30T06:00:00.000Z',
        current: true,
      },
      ...over,
    }) as RatingGoalCardView

  it('names an active goal by its target, Google’s number and its pace', () => {
    expect(guestVoiceGoalOf(card())).toEqual({
      mode: 'climb',
      target: 4.6,
      shows: 4.4,
      status: 'below_pace',
    })
  })

  it('names a goal Google shows no number for, without one', () => {
    expect(guestVoiceGoalOf(card({ google: null }))?.shows).toBeNull()
    expect(
      guestVoiceGoalOf(
        card({
          google: {
            shows: null,
            reviewCount: 0,
            asOf: '2026-10-30T06:00:00.000Z',
            current: false,
          },
        }),
      )?.shows,
    ).toBeNull()
  })

  it('names a keep goal as one', () => {
    expect(guestVoiceGoalOf(card({ mode: 'keep', status: 'holding' }))).toMatchObject({
      mode: 'keep',
      status: 'holding',
    })
  })

  it.each(['reached', 'ended'] as const)('says nothing of a goal that is %s', (state) => {
    expect(guestVoiceGoalOf(card({ state }))).toBeNull()
  })

  it('says nothing when the card could not be read', () => {
    expect(guestVoiceGoalOf(undefined)).toBeNull()
    expect(guestVoiceGoalOf(null)).toBeNull()
  })
})
