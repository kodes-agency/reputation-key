import { describe, expect, it } from 'vitest'
import type { PortalReview } from '#/contexts/portal/application/portal-management-contracts'
import { changeMixOf, describeMix, hasOtherEdits } from './property-look-batch-changes'

type Change = PortalReview['changes'][number]

const edit = (area: 'look' | 'links' | 'welcome_text' | 'display_name'): Change => ({
  type: 'edit',
  kind: area === 'look' ? 'property_brand_profile' : 'portal_links',
  subject:
    area === 'look'
      ? { area: 'look', facet: 'accent' }
      : area === 'links'
        ? { area: 'links' }
        : area === 'welcome_text'
          ? { area: 'welcome_text', locale: 'en' }
          : { area: 'display_name' },
  propertyWide: area !== 'links',
  actor: null,
  occurredAt: '2026-10-01T09:00:00.000Z',
  previousText: null,
  newText: null,
  editCount: 1,
})

/** An edit to one portal's own look, recorded on the portal and not on the property. */
const portalLookEdit = (
  facet:
    | 'layout'
    | 'question'
    | 'accent'
    | 'field'
    | 'wordmark'
    | 'logo'
    | 'photo'
    | null,
): Change => ({
  type: 'edit',
  kind: 'portal_configuration',
  subject: { area: 'portal_look', facet },
  propertyWide: false,
  actor: null,
  occurredAt: '2026-10-01T09:00:00.000Z',
  previousText: null,
  newText: null,
  editCount: 1,
})

const unrecorded = (kind: 'property_brand_profile' | 'portal_links'): Change => ({
  type: 'unrecorded',
  kind,
  actor: null,
  occurredAt: '2026-10-01T09:00:00.000Z',
})

describe('changeMixOf', () => {
  it('keeps the review warning without counting the omitted edit as published', () => {
    const link = edit('links')
    if (link.type !== 'edit') throw new Error('Expected a link edit')
    const warning = '1 customer link will be left out'
    const mix = changeMixOf([edit('look'), { ...link, omitted: true }], warning)
    expect(mix.other).toBe(0)
    expect(mix.omissionWarning).toBe(warning)
    expect(describeMix(mix, false)).toBeNull()
  })

  it('counts edits to the property look apart from every other saved edit', () => {
    expect(
      changeMixOf([
        edit('look'),
        edit('look'),
        edit('links'),
        edit('welcome_text'),
        edit('display_name'),
      ]),
    ).toEqual({ look: 2, other: 3, hasUnlisted: false })
  })

  it('counts a portal’s own look edit as another draft edit: it is not what this page changed', () => {
    for (const facet of [
      'layout',
      'question',
      'accent',
      'field',
      'wordmark',
      'logo',
      'photo',
      null,
    ] as const) {
      expect(changeMixOf([portalLookEdit(facet)])).toEqual({
        look: 0,
        other: 1,
        hasUnlisted: false,
      })
    }
    // Beside the property look's own edit it is the other edit that is named.
    expect(changeMixOf([edit('look'), portalLookEdit('photo')])).toEqual({
      look: 1,
      other: 1,
      hasUnlisted: false,
    })
  })

  it('leaves a portal with its own look edit unticked, and says what ticking it publishes', () => {
    const mix = changeMixOf([portalLookEdit('accent')])

    expect(hasOtherEdits(mix)).toBe(true)
    expect(describeMix(mix, false)).toBe('also publishes 1 other draft edit')
  })

  it('keeps an unrecorded brand profile or link edit out of the default selection', () => {
    expect(
      changeMixOf([unrecorded('property_brand_profile'), unrecorded('portal_links')]),
    ).toEqual({ look: 0, other: 2, hasUnlisted: false })
  })

  it('requires an explicit choice to move guests off the earlier design', () => {
    const mix = changeMixOf([edit('look'), { type: 'earlier_design' }])
    expect(hasOtherEdits(mix)).toBe(true)
    expect(describeMix(mix, false)).toContain('moves customers to the new page design')
    expect(describeMix(mix, false)).not.toContain('the look only')
  })

  it('keeps the design move and Google destination distinct from the count of saved edits', () => {
    expect(
      changeMixOf([
        { type: 'earlier_design' },
        { type: 'google_destination_moved' },
        { type: 'no_visible_change' },
      ]),
    ).toEqual({
      look: 0,
      other: 0,
      hasUnlisted: false,
      leavesEarlierDesign: true,
      googleDestinationMoved: true,
    })
    const mixed = changeMixOf([
      edit('look'),
      edit('links'),
      { type: 'google_destination_moved' },
    ])
    expect(describeMix(mixed, false)).toBe(
      'also publishes a changed Google review link and 1 other draft edit',
    )
  })

  it('notes a draft that differs in ways the list cannot name', () => {
    expect(changeMixOf([{ type: 'unlisted' }])).toEqual({
      look: 0,
      other: 0,
      hasUnlisted: true,
    })
  })
})

describe('hasOtherEdits and describeMix', () => {
  it('has other edits when any are counted or cannot be listed', () => {
    expect(hasOtherEdits({ look: 1, other: 0, hasUnlisted: false })).toBe(false)
    expect(hasOtherEdits({ look: 1, other: 1, hasUnlisted: false })).toBe(true)
    expect(hasOtherEdits({ look: 1, other: 0, hasUnlisted: true })).toBe(true)
  })

  it('says "at least" when the list cannot be trusted to be whole', () => {
    expect(describeMix({ look: 1, other: 3, hasUnlisted: true }, false)).toBe(
      'also publishes at least 3 other draft edits',
    )
    expect(describeMix({ look: 1, other: 3, hasUnlisted: false }, true)).toBe(
      'also publishes at least 3 other draft edits',
    )
  })

  it('says nothing about edits when there are none to name', () => {
    expect(describeMix({ look: 0, other: 0, hasUnlisted: false }, false)).toBeNull()
  })
})
