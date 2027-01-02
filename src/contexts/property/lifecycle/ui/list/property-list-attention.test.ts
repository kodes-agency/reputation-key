import { describe, expect, it } from 'vitest'
import {
  attentionQualifiers,
  googleLinkNotice,
  type PropertyAttention,
} from './property-list-view'

const attention = (overrides: Partial<PropertyAttention> = {}): PropertyAttention => ({
  total: 0,
  overdue: 0,
  oldestOverdueItemId: null,
  itemsToTriage: 0,
  escalated: 0,
  goalsBehindPace: 0,
  ...overrides,
})

describe('attention', () => {
  it('marks an escalation urgent and leaves the late replies to their own link', () => {
    expect(
      attentionQualifiers(
        attention({
          total: 7,
          overdue: 3,
          itemsToTriage: 6,
          escalated: 1,
          goalsBehindPace: 1,
        }),
      ),
    ).toEqual([
      { text: '1 escalated', urgent: true },
      { text: 'Portal goal below pace', urgent: false },
    ])
    expect(attentionQualifiers(attention({ total: 4, itemsToTriage: 4 }))).toEqual([])
  })

  it('says Portal goal below pace for one, and the count for two', () => {
    expect(attentionQualifiers(attention({ total: 1, goalsBehindPace: 1 }))).toEqual([
      { text: 'Portal goal below pace', urgent: false },
    ])
    expect(attentionQualifiers(attention({ total: 2, goalsBehindPace: 2 }))).toEqual([
      { text: '2 portal goals below pace', urgent: false },
    ])
  })

  it('the qualifier never says Google', () => {
    // A Property goal below pace is a Portal goal's: its words sit in the
    // attention column, never the "Google goal" one (P-7, PG-16).
    const said = [1, 2, 12].flatMap((goalsBehindPace) =>
      attentionQualifiers(attention({ total: goalsBehindPace, goalsBehindPace })).map(
        ({ text }) => text,
      ),
    )

    expect(said).toEqual([
      'Portal goal below pace',
      '2 portal goals below pace',
      '12 portal goals below pace',
    ])
    expect(said.filter((text) => /google|rating goal/iu.test(text))).toEqual([])
  })
})

describe('googleLinkNotice', () => {
  it('says nothing for a linked property and names what to do otherwise', () => {
    expect(googleLinkNotice('active')).toBeNull()
    expect(googleLinkNotice('unbound')).toBe('Google not linked')
    expect(googleLinkNotice('account_confirmation_required')).toBe(
      'Confirm the Google account',
    )
    expect(googleLinkNotice('disconnected')).toBe('Reconnect Google')
  })
})
