import { describe, expect, it } from 'vitest'
import type {
  PortalHistoryDetail,
  PortalHistoryEntry,
} from '#/contexts/portal/application/portal-management-contracts'
import { phraseText, plain, type Phrase } from './portal-history-phrase'
import { describeHistoryEntry } from './portal-history-line'

const entry = (
  detail: PortalHistoryDetail,
  actor: PortalHistoryEntry['actor'] = { userId: 'u1', displayName: 'Elena Petrova' },
): PortalHistoryEntry => ({
  key: 'key',
  category: 'edits',
  occurredAt: '2026-09-30T08:05:00.000Z',
  actor,
  detail,
})

const line = (
  detail: PortalHistoryDetail,
  actor?: PortalHistoryEntry['actor'],
  versionSummary: Phrase | null = null,
  timeZone = 'UTC',
) => {
  const described = describeHistoryEntry(entry(detail, actor), {
    portalName: 'Pool & Terrace',
    versionSummary,
    timeZone,
    now: new Date('2026-09-30T09:00:00.000Z'),
  })
  return {
    ...described,
    action: phraseText(described.action),
    detail: described.detail === null ? null : phraseText(described.detail),
  }
}

const edited = (
  subject: Extract<PortalHistoryDetail, { kind: 'page_edited' }>['subject'],
  over: Partial<Extract<PortalHistoryDetail, { kind: 'page_edited' }>> = {},
): PortalHistoryDetail => ({
  kind: 'page_edited',
  subject,
  propertyWide: false,
  previousText: null,
  newText: null,
  editCount: 1,
  ...over,
})

describe('describeHistoryEntry: publishing', () => {
  it('says who published a version and what it added', () => {
    expect(
      line({ kind: 'version_published', version: 5 }, undefined, [
        plain('added Deutsch'),
      ]),
    ).toMatchObject({
      glyph: 'published',
      actor: 'Elena Petrova',
      action: 'published version 5',
      detail: 'added Deutsch',
    })
  })

  it('says who made a version live again', () => {
    expect(line({ kind: 'version_restored', version: 4 })).toMatchObject({
      glyph: 'restored',
      action: 'made version 4 live again',
      detail: null,
    })
  })

  it('names a publisher the directory cannot name as someone', () => {
    expect(
      line(
        { kind: 'version_published', version: 2 },
        { userId: 'u9', displayName: null },
      ),
    ).toMatchObject({ actor: 'Someone' })
  })

  it('says who created the portal, or that it was created when nobody is recorded', () => {
    expect(line({ kind: 'portal_created' })).toMatchObject({
      glyph: 'created',
      actor: 'Elena Petrova',
      action: 'created Pool & Terrace',
    })
    expect(line({ kind: 'portal_created' }, null)).toMatchObject({
      actor: null,
      action: 'Pool & Terrace was created',
    })
  })
})

describe('describeHistoryEntry: page edits', () => {
  it('quotes the wording before and after in the guests language', () => {
    const described = describeHistoryEntry(
      entry(
        edited(
          { area: 'portal_text', locale: 'es' },
          { previousText: 'Zona de piscina', newText: 'Piscina y terraza' },
        ),
      ),
      {
        portalName: 'P',
        versionSummary: null,
        timeZone: 'UTC',
        now: new Date('2026-09-30T09:00:00.000Z'),
      },
    )

    expect(phraseText(described.action)).toBe('reworded the Spanish wording of the page')
    expect(phraseText(described.detail ?? [])).toBe(
      '‘Zona de piscina’ → ‘Piscina y terraza’',
    )
    expect(described.detail?.[0]).toMatchObject({ lang: 'es' })
  })

  it('names the welcome line of a language', () => {
    expect(line(edited({ area: 'welcome_text', locale: 'es' }))).toMatchObject({
      action: 'reworded the Spanish welcome line',
    })
    expect(line(edited({ area: 'welcome_text', locale: null }))).toMatchObject({
      action: 'reworded the welcome line',
    })
  })

  it('names a renamed tile by its old and new name', () => {
    expect(
      line(
        edited(
          { area: 'link', linkId: 'l1', change: 'updated' },
          { previousText: 'Dinner menu', newText: 'Olive Terrace menu' },
        ),
        { userId: 'u2', displayName: 'Georgi Ivanov' },
      ),
    ).toMatchObject({
      actor: 'Georgi Ivanov',
      action: 'renamed ‘Dinner menu’ to ‘Olive Terrace menu’',
      detail: null,
    })
  })

  it('names an added and a removed tile', () => {
    expect(
      line(
        edited(
          { area: 'link', linkId: 'l1', change: 'created' },
          { newText: 'Getting here' },
        ),
      ),
    ).toMatchObject({ action: 'added ‘Getting here’' })
    expect(
      line(
        edited(
          { area: 'link', linkId: 'l1', change: 'deleted' },
          { previousText: 'Spa' },
        ),
      ),
    ).toMatchObject({ action: 'removed ‘Spa’' })
    expect(line(edited({ area: 'link', linkId: 'l1', change: 'created' }))).toMatchObject(
      {
        action: 'added a tile',
      },
    )
  })

  it('says a tile was reworded in a language, with the wording', () => {
    expect(
      line(
        edited(
          { area: 'link_text', linkId: 'l1', locale: 'bg' },
          { previousText: 'Меню', newText: 'Менюто' },
        ),
      ),
    ).toMatchObject({
      action: 'reworded a tile in Bulgarian',
      detail: '‘Меню’ → ‘Менюто’',
    })
  })

  it('names the page setting that changed', () => {
    expect(line(edited({ area: 'page_settings', field: 'hero_image' }))).toMatchObject({
      action: 'changed the hero photo',
    })
    expect(line(edited({ area: 'page_settings', field: null }))).toMatchObject({
      action: 'changed the page settings',
    })
  })

  it('names a look facet and says a property-wide change was made on the property look', () => {
    expect(
      line(edited({ area: 'look', facet: 'accent' }, { propertyWide: true })),
    ).toMatchObject({
      action: 'changed the accent color',
      detail: 'on the property look',
    })
  })

  it('says the property look’s photo description was changed on the property look too', () => {
    expect(
      line(edited({ area: 'look', facet: 'photo' }, { propertyWide: true })),
    ).toMatchObject({ action: 'changed the photo', detail: 'on the property look' })
  })

  it('keeps saying "for every portal" for the property’s other changes, which really are every portal’s', () => {
    expect(
      line(
        edited(
          { area: 'welcome_text', locale: 'en' },
          { propertyWide: true, previousText: 'a', newText: 'b' },
        ),
      ),
    ).toMatchObject({ detail: '‘a’ → ‘b’\u00a0· for every portal of this property' })
    expect(line(edited({ area: 'display_name' }, { propertyWide: true }))).toMatchObject({
      action: 'renamed the property’s public name',
      detail: 'for every portal of this property',
    })
    expect(line(edited({ area: 'profile' }, { propertyWide: true }))).toMatchObject({
      detail: 'for every portal of this property',
    })
  })

  it('names the photo and the logo apart, and still reads the older images facet', () => {
    expect(line(edited({ area: 'look', facet: 'photo' }))).toMatchObject({
      action: 'changed the photo',
    })
    expect(line(edited({ area: 'look', facet: 'logo' }))).toMatchObject({
      action: 'changed the logo',
    })
    expect(line(edited({ area: 'look', facet: 'wordmark' }))).toMatchObject({
      action: 'changed the short name',
    })
    expect(line(edited({ area: 'look', facet: 'images' }))).toMatchObject({
      action: 'changed the logo or photo',
    })
  })

  it('says a portal’s own look edit was made to this portal, with no wording', () => {
    expect(
      line(
        edited(
          { area: 'portal_look', facet: 'accent' },
          { previousText: 'ignored', newText: 'ignored' },
        ),
      ),
    ).toMatchObject({ action: 'changed this portal’s accent color', detail: null })
    expect(line(edited({ area: 'portal_look', facet: null }))).toMatchObject({
      action: 'changed this portal’s look',
    })
  })

  it('words each part of a portal’s own look as the editor names it', () => {
    const action = (facet: 'accent' | 'field' | 'wordmark' | 'logo' | 'photo') =>
      line(edited({ area: 'portal_look', facet })).action

    expect(action('photo')).toBe('changed this portal’s photo')
    expect(action('accent')).toBe('changed this portal’s accent color')
    expect(action('field')).toBe('changed this portal’s background color')
    expect(action('logo')).toBe('changed this portal’s logo')
    expect(action('wordmark')).toBe('changed this portal’s short name')
  })

  it('does not add the property-wide suffix to a portal’s own look, which belongs to the portal alone', () => {
    expect(
      line(edited({ area: 'portal_look', facet: 'photo' }, { editCount: 3 })),
    ).toMatchObject({ action: 'changed this portal’s photo', detail: null })
  })

  it('shows only the first and last wording of saves folded into one entry', () => {
    expect(
      line(
        edited(
          { area: 'welcome_text', locale: 'en' },
          { editCount: 3, previousText: 'a', newText: 'b' },
        ),
      ),
    ).toMatchObject({ detail: '‘a’ → ‘b’' })
  })

  it('attributes an edit nobody made to the system', () => {
    expect(
      line(edited({ area: 'destination', destinationId: null }), null),
    ).toMatchObject({ actor: 'The system', action: 'changed an approved destination' })
  })

  it('words every remaining part of the page', () => {
    const action = (subject: Parameters<typeof edited>[0]) => line(edited(subject)).action

    expect(action({ area: 'link_section_title', locale: 'de' })).toBe(
      'reworded the German customer links title',
    )
    expect(action({ area: 'link_section_switch' })).toBe(
      'changed whether customer links show',
    )
    expect(action({ area: 'links_reordered', categoryId: 'c' })).toBe(
      'reordered the tiles',
    )
    expect(action({ area: 'categories_reordered' })).toBe('reordered the tiles')
    expect(action({ area: 'category', categoryId: 'c', change: 'renamed' })).toBe(
      'renamed a group of links',
    )
    expect(action({ area: 'links' })).toBe('changed the links')
    expect(action({ area: 'display_name' })).toBe('renamed the property’s public name')
    expect(action({ area: 'profile' })).toBe('changed the property’s look')
  })
})
