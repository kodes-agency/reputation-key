import { describe, expect, it } from 'vitest'
import type {
  MissingPortalText,
  ReviewCheck,
} from '#/contexts/portal/application/portal-management-contracts'
import { phraseText } from '#/contexts/portal/workspace/ui/portal-history-phrase'
import {
  describeFixerLine,
  describeReviewCheck,
  summarizePassedChecks,
} from './portal-review-checks'

const check = (over: Partial<ReviewCheck> & Pick<ReviewCheck, 'code' | 'status'>) =>
  ({ locale: null, keys: [], ...over }) satisfies ReviewCheck

const linkLabel = (linkId: string, label: string | null): MissingPortalText => ({
  key: `link:${linkId}`,
  kind: 'link_label',
  linkId,
  linkLabel: label,
  blocksPublish: false,
})

const described = (
  input: ReviewCheck,
  missing: ReadonlyArray<MissingPortalText> = [],
  fallbackLocale: 'en' | 'bg' = 'en',
) => {
  const line = describeReviewCheck(input, { missing, fallbackLocale })
  return {
    ...line,
    title: phraseText(line.title),
    detail: line.detail === null ? null : phraseText(line.detail),
  }
}

describe('describeReviewCheck: warnings', () => {
  it('names the links left out of this version and explains how to include them', () => {
    const line = described(
      check({ code: 'omitted_links', status: 'warning', omittedLabels: ['Spa', 'Menu'] }),
    )
    expect(line).toMatchObject({
      title: '2 customer links will be left out',
      detail: '‘Spa’ and ‘Menu’ need approved addresses.',
      note: 'Change the addresses in Customer links, then publish to include these links.',
      fix: { tab: 'page', section: 'linktree' },
      fixer: 'portal_managers',
    })
  })

  it('can warn about a link without showing a private label', () => {
    const line = described(
      check({ code: 'omitted_links', status: 'warning', omittedLabels: [null] }),
    )
    expect(line.title).toBe('1 customer link will be left out')
    expect(line.detail).toBe('This link needs an approved address.')
    expect(line.note).toBe(
      'Change the address in Customer links, then publish to include this link.',
    )
    expect(line.fixer).toBe('portal_managers')
  })

  it('counts hidden labels alongside the links it can name', () => {
    const line = described(
      check({
        code: 'omitted_links',
        status: 'warning',
        omittedLabels: [null, 'Spa', null],
      }),
    )
    expect(line.detail).toBe('‘Spa’ and 2 other links need approved addresses.')
  })

  it('says what one missing link label means for that language’s guests', () => {
    const line = described(
      check({ code: 'copied_text', status: 'warning', locale: 'de', keys: ['link:a1'] }),
      [linkLabel('a1', 'Olive Terrace menu')],
    )

    expect(line).toMatchObject({
      status: 'warning',
      title: 'Deutsch · 1 label missing.',
      detail: 'German customers see ‘Olive Terrace menu’ in English.',
      note: 'You can publish without it.',
    })
  })

  it('counts several kinds of text together and names the first few', () => {
    const line = described(
      check({
        code: 'copied_text',
        status: 'warning',
        locale: 'es',
        keys: ['title', 'shortDescription'],
      }),
    )

    expect(line.title).toBe('Español · 2 texts missing.')
    expect(line.detail).toBe(
      'Spanish customers see the welcome line and the link preview in English.',
    )
  })

  it('does not list every text when many are missing', () => {
    const keys = ['link:a', 'link:b', 'link:c', 'link:d'] as const
    const line = described(
      check({ code: 'copied_text', status: 'warning', locale: 'it', keys: [...keys] }),
      keys.map((key) => linkLabel(key.slice(5), key.slice(5).toUpperCase())),
    )

    expect(line.title).toBe('Italiano · 4 labels missing.')
    expect(line.detail).toBe('Italian customers see 4 labels in English.')
  })

  it('falls back to a plain word for a link label it cannot name', () => {
    const line = described(
      check({
        code: 'copied_text',
        status: 'warning',
        locale: 'de',
        keys: ['link:gone'],
      }),
    )

    expect(line.detail).toBe('German customers see a link label in English.')
  })

  it('names the fallback language the guests read instead', () => {
    const line = described(
      check({ code: 'copied_text', status: 'warning', locale: 'en', keys: ['title'] }),
      [],
      'bg',
    )

    expect(line.detail).toBe('English customers see the welcome line in Bulgarian.')
  })
})

describe('describeReviewCheck: blocked', () => {
  it.each([
    ['label', 'a link label', 'linktree', 'portal_managers'],
    ['linktreeTitle', 'the customer links heading', 'linktree', 'portal_managers'],
    ['title', 'the welcome line', 'welcome', 'portal_managers'],
    ['wordmark', 'the short name', 'look', 'account_admin'],
    ['heroAlt', 'the photo description', 'look', 'account_admin'],
  ] as const)(
    'points a private %s at the right editor section',
    (privateField, field, section, fixer) => {
      const line = described(
        check({ code: 'personal_portal_name_private', status: 'blocked', privateField }),
      )
      expect(line).toMatchObject({
        title: 'A staff name appears in ' + field,
        detail:
          'Remove any word that matches part of the staff name, even if it is an ordinary word.',
        fix: { tab: 'page', section },
        fixer,
      })
    },
  )

  it('says what publishing needs in the fallback language', () => {
    const line = described(
      check({
        code: 'primary_text',
        status: 'blocked',
        locale: 'en',
        keys: ['title', 'link:a1'],
      }),
      [linkLabel('a1', 'Spa')],
    )

    expect(line).toMatchObject({
      status: 'blocked',
      title: 'English · 2 texts missing.',
      detail: 'Publishing needs the welcome line and the label for ‘Spa’ in English.',
      note: null,
    })
  })

  it('names each gate and where it is fixed', () => {
    expect(
      described(check({ code: 'responsible_manager', status: 'blocked' })),
    ).toMatchObject({
      title: 'No one is responsible for this portal',
      fix: { tab: 'page', section: 'responsible' },
    })
    expect(described(check({ code: 'public_address', status: 'blocked' }))).toMatchObject(
      {
        title: 'No working code',
        fix: { tab: 'share' },
      },
    )
    expect(
      described(check({ code: 'google_destination', status: 'blocked' })),
    ).toMatchObject({ title: 'No verified Google link', fix: null })
    expect(
      described(check({ code: 'property_available', status: 'blocked' })),
    ).toMatchObject({ title: 'The property is unavailable', fix: null })
    expect(described(check({ code: 'time_zone', status: 'blocked' }))).toMatchObject({
      title: 'The property’s time zone is not valid',
      fix: null,
    })
  })

  it('says a language with no guest wording yet cannot be published, and points at Languages', () => {
    expect(
      described(check({ code: 'language_packs', status: 'blocked', locale: 'fr' })),
    ).toMatchObject({
      title: 'Français has no customer wording yet',
      detail: 'Remove it from the portal’s languages to publish.',
      fix: { tab: 'page', section: 'languages' },
    })
  })
})

describe('describeReviewCheck: passed', () => {
  it('has a plain statement for each gate', () => {
    const titles = (
      [
        'property_available',
        'google_destination',
        'responsible_manager',
        'public_address',
        'primary_text',
        'language_packs',
        'time_zone',
      ] as const
    ).map((code) => described(check({ code, status: 'passed' })).title)

    expect(titles).toEqual([
      'The property is active',
      'Google link verified',
      'A manager is responsible',
      'The address works',
      'Every required text is written',
      'Every language is ready',
      'The property’s time zone is valid',
    ])
  })
})

describe('summarizePassedChecks', () => {
  const passed = (code: ReviewCheck['code']) => check({ code, status: 'passed' })

  it('counts the checks and names the first two', () => {
    const summary = summarizePassedChecks(
      [passed('google_destination'), passed('public_address'), passed('time_zone')].map(
        (c) => describeReviewCheck(c, { missing: [], fallbackLocale: 'en' }),
      ),
    )

    expect(summary).toBe(
      '3 checks passed · Google link verified, the address works and more',
    )
  })

  it('does not say "and more" when everything is named', () => {
    const summary = summarizePassedChecks(
      [passed('google_destination'), passed('public_address')].map((c) =>
        describeReviewCheck(c, { missing: [], fallbackLocale: 'en' }),
      ),
    )

    expect(summary).toBe('2 checks passed · Google link verified and the address works')
  })

  it('says one check passed in the singular and nothing for none', () => {
    expect(
      summarizePassedChecks([
        describeReviewCheck(passed('time_zone'), { missing: [], fallbackLocale: 'en' }),
      ]),
    ).toBe('1 check passed · the property’s time zone is valid')
    expect(summarizePassedChecks([])).toBeNull()
  })
})

describe('who fixes a check', () => {
  it.each([
    ['primary_text', ['title'], 'account_admin', 'welcome'],
    ['primary_text', ['shortDescription'], 'account_admin', 'welcome'],
    ['primary_text', ['link:a1', 'title'], 'account_admin', 'welcome'],
    ['primary_text', ['link:a1'], 'portal_managers', 'linktree'],
    ['copied_text', ['title'], 'account_admin', 'languages'],
    ['copied_text', ['shortDescription'], 'account_admin', 'languages'],
    ['copied_text', ['heroAlt'], 'account_admin', 'look'],
    ['copied_text', ['link:a1', 'shortDescription'], 'account_admin', 'languages'],
    ['copied_text', ['link:a1', 'heroAlt'], 'account_admin', 'languages'],
    ['copied_text', ['link:a1', 'link:a2'], 'portal_managers', 'languages'],
  ] as const)('points %s for %j to %s in %s', (code, keys, fixer, section) => {
    const status = code === 'primary_text' ? 'blocked' : 'warning'
    expect(described(check({ code, status, locale: 'de', keys }))).toMatchObject({
      fix: { tab: 'page', section },
      fixer,
    })
  })

  it.each([{ keys: ['heroAlt'] }, { keys: ['heroAlt', 'title'] }] as const)(
    'explains where to add German to the shared photo when only English is offered by default ($keys)',
    ({ keys }) => {
      const line = described(
        check({ code: 'copied_text', status: 'warning', locale: 'de', keys }),
      )
      expect(line.note).toContain('You can still publish')
      expect(line.note).toContain('photo description is in Appearance')
      expect(line.note).toContain('Property look')
      expect(line.note).toContain('No German field?')
      expect(line.note).toContain('“Languages offered by default”')
    },
  )

  it('explains where the photo description is when the language is not known', () => {
    const line = described(
      check({ code: 'copied_text', status: 'warning', locale: null, keys: ['heroAlt'] }),
    )
    expect(line.note).toContain(
      'No field for this language? Add it under “Languages offered by default”.',
    )
  })

  const fixerOf = (
    code: ReviewCheck['code'],
    status: ReviewCheck['status'] = 'blocked',
  ) =>
    describeReviewCheck(check({ code, status, locale: 'de' }), {
      missing: [],
      fallbackLocale: 'en',
    }).fixer

  it('leaves the portal-level checks to the portal’s managers', () => {
    for (const code of [
      'responsible_manager',
      'public_address',
      'language_packs',
    ] as const) {
      expect(fixerOf(code)).toBe('portal_managers')
    }
  })

  it('leaves the property-level gates to an account admin, whoever manages the portal', () => {
    for (const code of [
      'google_destination',
      'property_available',
      'time_zone',
    ] as const) {
      expect(fixerOf(code)).toBe('account_admin')
    }
  })

  it('has no fixer for a check that passed', () => {
    expect(fixerOf('google_destination', 'passed')).toBeNull()
  })
})

describe('describeFixerLine', () => {
  it('names the responsible managers for a portal-level check', () => {
    expect(describeFixerLine('portal_managers', 'you or Georgi Ivanov')).toBe(
      'Who can fix: you or Georgi Ivanov',
    )
    expect(describeFixerLine('portal_managers', null)).toBeNull()
  })

  it('never names the portal’s managers for a property-level gate', () => {
    expect(describeFixerLine('account_admin', 'you or Georgi Ivanov')).toBe(
      'An account admin can fix this',
    )
    expect(describeFixerLine('account_admin', null)).toBe('An account admin can fix this')
  })

  it('says nothing for a check that passed', () => {
    expect(describeFixerLine(null, 'you')).toBeNull()
  })
})
