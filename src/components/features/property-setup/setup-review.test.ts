// The consent ceremony at the end of the setup review (merchant-ai-notice-2026-10-17.v1).
//
// Naming every Property in the call to action made one button line as long as
// the batch: twenty names ran it off the page. The button now only says what it
// does, "Enable AI features", for one Property or many, and the acknowledgement
// carries the names: one in its sentence, several as a list under it. These
// checks pin the markup (server-rendered, no DOM); the ticking and the save run
// in the Storybook project.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { MERCHANT_AI_NOTICE } from '#/contexts/identity/consent/merchant-ai-notice.contracts'
import type { PropertySetupPlan, SetupPropertyFacts } from './setup-plan'
import { SetupReview } from './setup-review'

function entry(name: string, ai: PropertySetupPlan['ai'] = 'enable'): PropertySetupPlan {
  return {
    propertyId: `property-${name.toLowerCase().replaceAll(' ', '-')}`,
    propertyName: name,
    displayName: null,
    language: null,
    managerIds: null,
    ai,
  }
}

/** A property every question was asked for, unless a field says otherwise. */
function fact(
  name: string,
  overrides: Partial<SetupPropertyFacts> = {},
): SetupPropertyFacts {
  return {
    propertyId: entry(name).propertyId,
    propertyName: name,
    publicDisplayName: name,
    publicDisplayNameConfirmed: false,
    countryCode: 'GB',
    replyLanguage: null,
    aiDecided: false,
    managerIds: [],
    eligibleManagerIds: ['user-1'],
    replyVoiceConfigured: false,
    ...overrides,
  }
}

const REPLY_VOICE = {
  useFirstName: true,
  signerName: '',
  signerTitle: '',
  contact: '',
  emojiMode: 'off',
} as const

/** A property whose every question got an answer. */
function answered(
  name: string,
  overrides: Partial<PropertySetupPlan> = {},
): PropertySetupPlan {
  return {
    ...entry(name, 'defer'),
    displayName: name,
    language: 'en-Latn',
    managerIds: ['user-1'],
    replyVoice: REPLY_VOICE,
    ...overrides,
  }
}

function render(
  properties: readonly PropertySetupPlan[],
  facts: readonly SetupPropertyFacts[] = [],
): string {
  return renderToStaticMarkup(
    createElement(SetupReview, {
      plan: {
        properties,
        aiCapabilities: properties.some((property) => property.ai === 'enable')
          ? ['review_analysis', 'reply_drafting', 'property_trends']
          : [],
      },
      facts,
      members: new Map(),
      notice: MERCHANT_AI_NOTICE,
      acknowledged: false,
      onAcknowledgedChange: () => undefined,
      saving: false,
      onBack: () => undefined,
      onSave: () => undefined,
    }),
  )
}

// Strips tags until none are left, so a tag split by a removed one cannot
// survive a single pass (CodeQL js/incomplete-multi-character-sanitization).
const textOf = (markup: string): string => {
  let text = markup
  let previous: string
  do {
    previous = text
    text = text.replace(/<[^>]+>/gu, '')
  } while (text !== previous)
  return text
}

/** The save button: the last button of the review, after Back. */
const saveButton = (html: string): string =>
  html.match(/<button[^>]*>.*?<\/button>/gu)?.at(-1) ?? ''

const saveButtonText = (html: string): string => textOf(saveButton(html))

function acknowledgement(html: string): string {
  return textOf(
    html.match(/<label[^>]*for="setup-ai-acknowledgement"[^>]*>(.*?)<\/label>/u)?.[1] ??
      '',
  )
}

function listedProperties(html: string): readonly string[] {
  const list = html.match(/<ul data-slot="consent-checkbox-list"[^>]*>(.*?)<\/ul>/u)
  return [...(list?.[1] ?? '').matchAll(/<li[^>]*>(.*?)<\/li>/gu)].map((item) =>
    textOf(item[1] ?? ''),
  )
}

/** What the checkbox's description reads of the list: one sentence. */
function spokenList(html: string): string {
  return textOf(
    html.match(/<span id="setup-ai-acknowledgement-listed"[^>]*>(.*?)<\/span>/u)?.[1] ??
      '',
  )
}

describe('SetupReview consent', () => {
  it('names the one Property in the acknowledgement and none on the button', () => {
    const html = render([entry('Harbour Inn')])

    expect(saveButtonText(html)).toBe('Enable AI features')
    expect(acknowledgement(html)).toBe(
      'I have read this notice and agree to this data use for Harbour Inn on behalf of my organization.',
    )
    expect(html).not.toContain('setup-ai-acknowledgement-listed')
    expect(html).not.toContain('consent-checkbox-list')
  })

  it('lists every Property the consent covers under the acknowledgement, in order', () => {
    const names = Array.from({ length: 24 }, (_, index) => `Sample Property ${index + 1}`)
    const html = render([
      ...names.map((name) => entry(name)),
      entry('Deferred Place', 'defer'),
    ])

    expect(saveButtonText(html)).toBe('Enable AI features')
    expect(acknowledgement(html)).toBe(
      'I have read this notice and agree to this data use on behalf of my organization for these 24 properties:',
    )
    expect(listedProperties(html)).toEqual(names)
    // The names are the checkbox's description, ahead of its line of help, and
    // a listener hears where each one ends.
    expect(html).toContain(
      'aria-describedby="setup-ai-acknowledgement-listed setup-ai-acknowledgement-description"',
    )
    expect(spokenList(html)).toBe(`${names.join(', ')}.`)
  })

  it('lets a long name wrap rather than widen the page', () => {
    const long = `Property${'Name'.repeat(30)}`
    const html = render([entry(long), entry('Harbour Inn')])

    expect(listedProperties(html)).toEqual([long, 'Harbour Inn'])
    expect(html).toMatch(/<li class="[^"]*wrap-anywhere[^"]*">Property(?:Name)+<\/li>/u)
    // The button keeps the base button's single line: its words never grow.
    expect(saveButtonText(html)).toBe('Enable AI features')
  })

  it('asks for no consent when nothing turns AI on', () => {
    const html = render([entry('Harbour Inn', 'defer')])

    expect(saveButtonText(html)).toBe('Save setup')
    expect(html).not.toContain('setup-ai-acknowledgement')
  })
})

const CLOSING = 'Skipped questions stay on each property’s setup list.'

const times = (text: string, part: string): number => text.split(part).length - 1

/** The values of the answers list, in order. */
const values = (html: string): readonly string[] =>
  [...html.matchAll(/<dd[^>]*>(.*?)<\/dd>/gu)].map((item) => textOf(item[1] ?? ''))

describe('SetupReview answers', () => {
  it('prints an answer shared by every property once, above the properties', () => {
    const html = render(
      [answered('Harbour Inn'), answered('Pine House')],
      [fact('Harbour Inn'), fact('Pine House')],
    )
    const text = textOf(html)

    expect(html).not.toContain('<table')
    expect(text).toContain('For all 2 properties')
    expect(times(text, 'English')).toBe(1)
    expect(text.indexOf('English')).toBeGreaterThan(text.indexOf('For all 2 properties'))
    expect(text.indexOf('English')).toBeLessThan(text.indexOf('Harbour Inn'))
    expect(values(html)).toContain('Harbour Inn')
    expect(values(html)).toContain('Pine House')
    expect(text).not.toContain(CLOSING)
  })

  it('prints the shared language once for 24 properties', () => {
    const names = Array.from({ length: 24 }, (_, index) => `Sample Property ${index + 1}`)
    const text = textOf(
      render(
        names.map((name) => answered(name)),
        names.map((name) => fact(name)),
      ),
    )

    expect(text).toContain('For all 24 properties')
    expect(times(text, 'English')).toBe(1)
  })

  it('keeps an answer in the rows when another property left it out', () => {
    const html = render(
      [answered('Harbour Inn'), answered('Pine House', { language: null })],
      [fact('Harbour Inn'), fact('Pine House', { replyLanguage: 'en-Latn' })],
    )

    expect(textOf(html).indexOf('English')).toBeGreaterThan(
      textOf(html).indexOf('Harbour Inn'),
    )
  })

  it('leaves out what is not an answer of this person, without a closing sentence', () => {
    const untouched = (name: string): PropertySetupPlan => entry(name, null)
    const html = render(
      [untouched('Harbour Inn'), untouched('Pine House')],
      [
        fact('Harbour Inn', {
          publicDisplayNameConfirmed: true,
          replyLanguage: 'en-Latn',
          managerIds: ['user-1'],
          aiNeedsGoogle: true,
          aiDecided: true,
          replyVoiceConfigured: true,
        }),
        fact('Pine House', {
          publicDisplayNameConfirmed: true,
          replyLanguage: 'en-Latn',
          eligibleManagerIds: [],
          aiDecided: true,
          replyVoiceConfigured: true,
        }),
      ],
    )
    const text = textOf(html)

    for (const left of [
      'Already set',
      'Already decided',
      'Skipped',
      'Nobody eligible yet',
      'Connect Google first',
    ]) {
      expect(text).not.toContain(left)
    }
    expect(text).toContain('Harbour Inn and Pine House: nothing changes.')
  })

  it('says skipped questions stay on the setup list, and says Skipped nowhere else', () => {
    const html = render(
      [answered('Harbour Inn', { language: null }), answered('Pine House')],
      [fact('Harbour Inn'), fact('Pine House')],
    )
    const text = textOf(html)

    expect(text).toContain(CLOSING)
    expect(times(text, 'Skipped')).toBe(1)
  })

  it('leaves out a skipped reply voice, which then follows the account', () => {
    const skippedVoice = { replyVoice: null }
    const html = render(
      [answered('Harbour Inn', skippedVoice), answered('Pine House', skippedVoice)],
      [fact('Harbour Inn'), fact('Pine House')],
    )
    const withLanguage = render(
      [answered('Harbour Inn', { ...skippedVoice, language: null })],
      [fact('Harbour Inn')],
    )

    expect(textOf(html)).not.toContain(CLOSING)
    expect(textOf(html)).not.toContain('Reply voice')
    expect(textOf(withLanguage)).toContain(CLOSING)
    expect(textOf(withLanguage)).not.toContain('Reply voice')
  })

  it('does not point to the setup list for a skipped public display name', () => {
    const html = render(
      [answered('Harbour Inn', { displayName: null })],
      [fact('Harbour Inn')],
    )

    expect(textOf(html)).not.toContain('Skipped')
    expect(textOf(html)).not.toContain('Public display name')
    expect(textOf(html)).not.toContain('For all')
  })

  it('names the properties with nothing of their own in one line', () => {
    const shared = { displayName: null }
    const html = render(
      [answered('Harbour Inn', shared), answered('Pine House', shared)],
      [
        fact('Harbour Inn', { publicDisplayNameConfirmed: true }),
        fact('Pine House', { publicDisplayNameConfirmed: true }),
      ],
    )

    expect(textOf(html)).toContain('Harbour Inn and Pine House: the same as above.')
  })

  it('points above to the shared answers only, never to another property’s own', () => {
    const html = render(
      [
        answered('Harbour Inn', { inboxHistory: '12_months' }),
        { ...entry('Pine House', 'defer'), replyVoice: REPLY_VOICE },
      ],
      [
        fact('Harbour Inn', { inboxHistoryChosen: false }),
        // Connected again: its name, language and Inbox start are already set.
        fact('Pine House', {
          publicDisplayNameConfirmed: true,
          replyLanguage: 'en-Latn',
          inboxHistoryChosen: true,
        }),
      ],
    )

    const text = textOf(html)
    const sameAsAbove = text.indexOf('Pine House: the same as above.')
    expect(sameAsAbove).toBeGreaterThan(text.indexOf('Not now'))
    expect(sameAsAbove).toBeLessThan(text.indexOf('Last 12 months'))
  })
})

describe('SetupReview Inbox start', () => {
  const asked = (name: string): SetupPropertyFacts =>
    fact(name, { inboxHistoryChosen: false })
  /** What the list shows beside "Inbox start", in order. */
  const inboxStarts = (html: string): readonly string[] =>
    [...html.matchAll(/<dt[^>]*>Inbox start<\/dt>\s*<dd[^>]*>(.*?)<\/dd>/gu)].map(
      (item) => textOf(item[1] ?? ''),
    )

  it('shows the chosen start once for several properties with the same one', () => {
    const html = render(
      [
        answered('Harbour Inn', { inboxHistory: '12_months' }),
        answered('Pine House', { inboxHistory: '12_months' }),
      ],
      [asked('Harbour Inn'), asked('Pine House')],
    )
    const text = textOf(html)

    expect(inboxStarts(html)).toEqual(['Last 12 months'])
    expect(text.indexOf('Last 12 months')).toBeGreaterThan(
      text.indexOf('For all 2 properties'),
    )
    expect(text.indexOf('Last 12 months')).toBeLessThan(text.indexOf('Harbour Inn'))
    expect(text).not.toContain('Already set')
    expect(html).not.toContain('<table')
  })

  it('shows each start with its property where they differ, after the name', () => {
    const html = render(
      [
        answered('Harbour Inn', { inboxHistory: '3_months' }),
        answered('Pine House', { inboxHistory: 'all' }),
      ],
      [asked('Harbour Inn'), asked('Pine House')],
    )

    expect(inboxStarts(html)).toEqual(['Last 3 months', 'All reviews'])
    expect(textOf(html)).toContain('Public display nameHarbour InnInbox start')
  })

  it('says nothing about it for a property that was not asked', () => {
    const html = render(
      [answered('Harbour Inn'), answered('Pine House')],
      [fact('Harbour Inn'), fact('Pine House', { inboxHistoryChosen: true })],
    )

    expect(textOf(html)).not.toContain('Inbox start')
  })

  it('shows the 30 days that apply after a skip, without the closing sentence', () => {
    const html = render([answered('Harbour Inn')], [asked('Harbour Inn')])

    expect(inboxStarts(html)).toEqual(['Last 30 days'])
    expect(textOf(html)).not.toContain(CLOSING)
  })

  it('can save a plan that only says where the Inbox starts', () => {
    const html = render(
      [{ ...entry('Harbour Inn', null), inboxHistory: 'all' }],
      [asked('Harbour Inn')],
    )

    expect(textOf(html)).not.toContain('Nothing to save')
    expect(saveButton(html)).not.toContain('disabled=""')
  })

  it('says where each question can be answered when every one was skipped', () => {
    const html = render([entry('Harbour Inn', null)], [asked('Harbour Inn')])

    expect(textOf(html)).toContain(
      'Every question was skipped. Go back to answer them, or finish later: review alerts on the Team page, everything else in each property’s settings.',
    )
    expect(saveButton(html)).toContain('disabled=""')
  })
})
