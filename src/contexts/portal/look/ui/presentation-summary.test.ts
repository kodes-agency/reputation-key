import { describe, expect, it } from 'vitest'
import { lookChanges } from './presentation-summary'

describe('lookChanges', () => {
  it('lists the parts of the look that differ in a fixed order', () => {
    expect(
      lookChanges({
        photo: 'replaced',
        logo: 'added',
        wordmark: { live: 'AVELA', draft: 'AVELA RESORT' },
        fieldColour: { live: '#101820', draft: '#1C1408' },
        accentColour: { live: '#2563EB', draft: '#EAD6A8' },
      }),
    ).toEqual([
      { field: 'Accent color', live: '#2563EB', draft: '#EAD6A8', isColor: true },
      { field: 'Background color', live: '#101820', draft: '#1C1408', isColor: true },
      { field: 'Wordmark', live: 'AVELA', draft: 'AVELA RESORT', isColor: false },
      { field: 'Logo', change: 'Added' },
      { field: 'Photo', change: 'Replaced' },
    ])
  })

  it('lists nothing when the look is the same', () => {
    expect(lookChanges(undefined)).toEqual([])
  })

  it('reads None on the side without a wordmark', () => {
    expect(lookChanges({ wordmark: { live: null, draft: 'AVELA' } })).toEqual([
      { field: 'Wordmark', live: 'None', draft: 'AVELA', isColor: false },
    ])
    expect(lookChanges({ wordmark: { live: 'AVELA', draft: null } })).toEqual([
      { field: 'Wordmark', live: 'AVELA', draft: 'None', isColor: false },
    ])
  })

  it('says when an image was removed, and when only the position of the photo changed', () => {
    expect(lookChanges({ logo: 'removed', photo: 'moved' })).toEqual([
      { field: 'Logo', change: 'Removed' },
      { field: 'Photo', change: 'Position changed' },
    ])
  })
})
