import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from '@tanstack/react-router'
import { describe, expect, it, vi } from 'vitest'
import { RANGE_CONTROL_LABEL } from '#/components/ui/range-control'
import { GUEST_VOICE_CONTRACT, type GuestVoicePageRead } from '../contracts'
import { PROPERTY_ID } from './guest-voice-fixtures-build'
import {
  CHECK_IN_ALL_UNAVAILABLE,
  CHECK_IN_WAITING,
  HAMPTON_READ,
} from './guest-voice-fixtures-check-in'
import type { GuestVoiceGoalFacts } from './guest-voice-rating-goal-words'
import {
  PropertyGuestVoicePage,
  type GuestVoicePageContent,
  type GuestVoicePageView,
  type PropertyGuestVoicePageProps,
} from './property-guest-voice-page'
import { GUEST_VOICE_V2_RANGE_OPTIONS } from './property-guest-voice-ranges'
import { guestVoiceFailureText } from './property-guest-voice-state'

// The AI-off state offers the admin's button, which asks who may manage AI.
vi.mock('#/shared/hooks/usePermissions', () => ({
  usePermissions: () => ({ can: () => true }),
}))
vi.mock('#/shared/hooks/useCapabilities', () => ({
  useCapabilities: () => ({ has: () => true }),
}))

const GOAL: GuestVoiceGoalFacts = {
  mode: 'keep',
  target: 4.2,
  shows: null,
  status: 'waiting_for_google',
}
const RETRY = { onRetry: () => undefined, retrying: false } as const

/** A read as the route hands it over: always with the reader's recheck. */
const readOf = (
  read: GuestVoicePageRead,
  extra: Partial<GuestVoicePageView> = {},
): GuestVoicePageContent => ({ kind: 'read', view: { read, retry: RETRY, ...extra } })

function renderPage(
  content: GuestVoicePageContent,
  props: Partial<PropertyGuestVoicePageProps> = {},
) {
  const router = createRouter({
    routeTree: createRootRoute(),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  return renderToStaticMarkup(
    createElement(RouterContextProvider, {
      router,
      children: createElement(PropertyGuestVoicePage, {
        propertyId: PROPERTY_ID,
        propertyName: 'Hotel',
        range: 'auto',
        onRangeChange: () => undefined,
        ratingGoal: GOAL,
        content,
        ...props,
      }),
    }),
  )
}

/** Where the busy region under the header opens: the start of its tag. */
const bodyStart = (markup: string) =>
  markup.lastIndexOf('<', markup.indexOf('space-y-5 transition-opacity'))

/** The header's goal line and range actions, apart from the body under them. */
function partsOf(markup: string) {
  const bodyAt = bodyStart(markup)
  const header = markup.slice(0, bodyAt)
  const actionsAt = header.indexOf('data-slot="page-header-actions"')
  return {
    meta: /<p data-slot="page-header-meta"[^>]*>[\s\S]*?<\/p>/u.exec(header)?.[0] ?? null,
    actions: actionsAt < 0 ? null : header.slice(actionsAt),
    body: markup.slice(bodyAt),
  }
}

const textOf = (markup: string) =>
  markup
    .replace(/<[^>]+>/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()

const STATES: readonly (readonly [string, GuestVoicePageContent])[] = [
  ['loading', { kind: 'loading' }],
  ['counts only', readOf(CHECK_IN_WAITING)],
  ['all unavailable', readOf(CHECK_IN_ALL_UNAVAILABLE)],
  ['settled', readOf(HAMPTON_READ)],
  ['failed', { kind: 'failed', retry: RETRY }],
  ['unknown total', readOf({ contract: GUEST_VOICE_CONTRACT, status: 'unknown_total' })],
  [
    'scope changed',
    readOf({ contract: GUEST_VOICE_CONTRACT, status: 'failed', reason: 'scope_changed' }),
  ],
]

describe('the header through every answer', () => {
  it('keeps the same range control and goal in place for every state with a range', () => {
    const [first, ...rest] = STATES.map(([, content]) => partsOf(renderPage(content)))
    expect(first?.actions).toContain(`aria-label="${RANGE_CONTROL_LABEL}"`)
    expect(first?.meta).toContain('Your goal 4.2★')
    for (const parts of rest) {
      expect(parts.actions).toBe(first?.actions)
      expect(parts.meta).toBe(first?.meta)
    }
  })

  it('offers no range to a property with analysis off, but keeps its goal', () => {
    for (const content of [
      { kind: 'disabled' },
      readOf({ contract: GUEST_VOICE_CONTRACT, status: 'disabled' }),
    ] satisfies GuestVoicePageContent[]) {
      const markup = renderPage(content)
      const parts = partsOf(markup)
      expect(parts.actions).toBeNull()
      expect(markup).not.toContain(RANGE_CONTROL_LABEL)
      expect(parts.meta).toContain('Your goal 4.2★')
      expect(textOf(parts.body)).toContain('AI analysis is off for this property')
    }
  })

  it('takes the goal from the page, so a loading or failed read does not drop it', () => {
    const fromView = renderPage(readOf(HAMPTON_READ, { ratingGoal: GOAL }), {
      ratingGoal: undefined,
    })
    expect(partsOf(fromView).meta).toBe(partsOf(renderPage({ kind: 'loading' })).meta)
    expect(partsOf(renderPage({ kind: 'loading' }, { ratingGoal: null })).meta).toBeNull()
  })

  it('opens a historic All time link on the automatic range, the only ones offered', () => {
    expect(GUEST_VOICE_V2_RANGE_OPTIONS.map((option) => option.value)).toEqual([
      'auto',
      '30d',
      '90d',
      '180d',
      '365d',
    ])
    const actions = partsOf(renderPage({ kind: 'loading' })).actions ?? ''
    expect(textOf(actions)).toContain('Automatic period')
    expect(actions).toContain('role="combobox"')
    expect(actions).not.toContain('role="radiogroup"')
    expect(actions).not.toContain('All time')
  })

  it('marks the range being read while the previous figures stay, dimmed and still', () => {
    const settled = partsOf(renderPage(readOf(HAMPTON_READ)))
    const pending = partsOf(
      renderPage(readOf(HAMPTON_READ), { pendingRange: '30d', busy: true }),
    )
    expect(settled.actions).not.toContain('animate-spin')
    expect(pending.actions).toContain('animate-spin')
    expect(pending.body).toContain('aria-busy="true"')
    expect(settled.body).not.toContain('aria-busy="true"')
  })
})

describe('the body of each state', () => {
  it('holds the place of a read not yet answered without announcing it', () => {
    const { body } = partsOf(renderPage({ kind: 'loading' }))
    expect(body).toContain('aria-hidden="true"')
    expect(textOf(body)).toBe('')
    expect(body).not.toContain('role="progressbar"')
  })

  it('says a failed read can be tried again while the range stays usable', () => {
    const markup = renderPage({ kind: 'failed', retry: RETRY })
    const { actions, body } = partsOf(markup)
    expect(body).toContain('role="alert"')
    expect(textOf(body)).toContain('Customer voice couldn’t be loaded.')
    expect(textOf(body)).toContain('Try again')
    expect(actions).toContain('role="combobox"')
    expect(actions).not.toMatch(/<button[^>]*\sdisabled=""/u)
  })

  it('names a failure the server bounded, and a total too large to count', () => {
    const failed = renderPage(
      readOf({ contract: GUEST_VOICE_CONTRACT, status: 'failed', reason: 'calendar' }),
    )
    expect(textOf(partsOf(failed).body)).toContain(
      'The property’s calendar couldn’t be read, so no dates could be counted.',
    )
    const unknown = renderPage(
      readOf({ contract: GUEST_VOICE_CONTRACT, status: 'unknown_total' }),
    )
    expect(textOf(partsOf(unknown).body)).toContain(
      'Too many reviews to count in one read',
    )
  })

  it('says a scope change without blaming access or the figures, and offers a retry', () => {
    const markup = renderPage(
      readOf({
        contract: GUEST_VOICE_CONTRACT,
        status: 'failed',
        reason: 'scope_changed',
      }),
    )
    const { actions, body } = partsOf(markup)
    const text = textOf(body)
    expect(guestVoiceFailureText('scope_changed')).toBe(
      'These figures or your access changed while we were checking them.',
    )
    expect(text).toContain(
      'Customer voice couldn’t be loaded. These figures or your access changed while we were checking them. Try again, or choose another time range.',
    )
    expect(text).not.toMatch(/Access to this property changed/u)
    expect(body).toContain('role="alert"')
    // "Try again" is a button of its own, inside the alert.
    expect(body).toMatch(/<button[^>]*>(?:(?!<\/button>)[\s\S])*Try again/u)
    expect(actions).toContain('role="combobox"')
  })

  it('shows How we count only beside a read with a period', () => {
    const header = (content: GuestVoicePageContent) => {
      const markup = renderPage(content)
      return markup.slice(0, bodyStart(markup))
    }
    expect(textOf(header(readOf(CHECK_IN_WAITING)))).toContain('How we count')
    expect(textOf(header({ kind: 'loading' }))).not.toContain('How we count')
    expect(textOf(header({ kind: 'failed', retry: RETRY }))).not.toContain('How we count')
  })
})
