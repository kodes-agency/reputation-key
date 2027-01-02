// The selects of the notification settings and of the Profile format card, as the
// server sends them: each names its saved choice before any code has loaded.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type {
  ConfigurableNotificationCategory,
  EffectiveNotificationSettings,
} from '#/contexts/feed/public-api'
import { selectValues } from '#/shared/testing/select-values'
import { mockAction } from '../../../../../.storybook/mocks/mock-action'
import { NotificationFormattingForm } from './notification-formatting-form'
import { NotificationsCategoryRow } from './notifications-category-row'

function category(name: ConfigurableNotificationCategory, maxRating?: 2) {
  const saved = { enabled: true, cadence: 'daily', maxRating } as const
  return selectValues(
    renderToStaticMarkup(
      createElement(NotificationsCategoryRow, {
        category: name,
        label: 'Category',
        description: 'What it sends.',
        inApp: saved,
        email: saved,
        emailAllowed: true,
        inherited: 'In-app and email',
        setDifferently: [],
        ownHere: false,
        propertyInView: '',
        savePreference: async () => true,
        applyToAll: async () => undefined,
        reviewReset: vi.fn(),
      }),
    ),
  )
}

function format(locale: string) {
  const settings: EffectiveNotificationSettings = {
    locale,
    timezone: 'Europe/Sofia',
    timezoneSource: 'user',
    quietHoursStart: null,
    quietHoursEnd: null,
    urgentBypassEnabled: false,
  }
  return selectValues(
    renderToStaticMarkup(
      createElement(NotificationFormattingForm, {
        settings,
        updateUserSettings: mockAction(async () => settings),
      }),
    ),
  )
}

describe('the notification selects in server markup', () => {
  it('names the saved email timing', () => {
    expect(category('arrivals')).toEqual(['Daily at 08:00'])
  })

  it('names how low a rating each channel reports, then the email timing', () => {
    expect(category('low_ratings', 2)).toEqual([
      '2★ or lower2 stars or lower',
      '2★ or lower2 stars or lower',
      'Daily at 08:00',
    ])
  })

  it('names the saved date format, also one that is no longer offered', () => {
    expect(format('en-GB')).toEqual(['English (UK)'])
    expect(format('fr')).toEqual(['fr'])
  })
})
