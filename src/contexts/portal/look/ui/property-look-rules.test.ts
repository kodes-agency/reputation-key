import { describe, expect, it } from 'vitest'
import { ServerFunctionError } from '#/shared/auth/server-function-error'
import { readLookContrast } from '#/shared/domain/portal-look-readout'
import {
  affectedPortals,
  describeLookStatus,
  customFieldOf,
  languageSetOf,
  lookDraftOf,
  lookInputOf,
  lookIsUnchanged,
  lookProblemOf,
  parseColourInput,
  readoutProblems,
  refusalOf,
  describeAffected,
  type AffectedPortalRow,
} from './property-look-rules'

const PROFILE = {
  displayName: 'Avela Resort',
  primaryColor: '#EAD6A8',
  backgroundColor: '#1B1410',
  backgroundMode: 'auto' as const,
  wordmark: 'AVELA' as string | null,
  defaultGuestLocales: ['en', 'bg'] as const,
}

const row = (
  name: string,
  publicationState: AffectedPortalRow['publicationState'],
  group: string | null = null,
): AffectedPortalRow => ({
  portalId: name.toLowerCase(),
  name,
  publicationState,
  group: group === null ? null : { id: group, name: group },
})

describe('parseColourInput', () => {
  it.each([
    ['#ead6a8', '#EAD6A8'],
    ['EAD6A8', '#EAD6A8'],
    ['  #ead6a8 ', '#EAD6A8'],
    ['#eda', '#EEDDAA'],
    ['fff', '#FFFFFF'],
  ])('reads %j as %s', (text, colour) => {
    expect(parseColourInput(text)).toBe(colour)
  })

  it.each(['', '#', '#12', '#12345', '#1234567', 'gold', '#GGGGGG'])(
    'does not read %j',
    (text) => {
      expect(parseColourInput(text)).toBeNull()
    },
  )
})

describe('lookDraftOf and lookInputOf', () => {
  it('starts from the saved profile, with no wordmark as an empty field', () => {
    expect(lookDraftOf(PROFILE)).toEqual({
      accent: '#EAD6A8',
      backgroundMode: 'auto',
      field: '#1B1410',
      wordmark: 'AVELA',
    })
    expect(lookDraftOf({ ...PROFILE, wordmark: null }).wordmark).toBe('')
  })

  it('sends the field only when the background is manual, and an empty wordmark as none', () => {
    const draft = lookDraftOf({ ...PROFILE, wordmark: null })

    expect(lookInputOf('p-1', draft)).toEqual({
      propertyId: 'p-1',
      accentColour: '#EAD6A8',
      backgroundMode: 'auto',
      wordmark: null,
    })
    expect(lookInputOf('p-1', { ...draft, backgroundMode: 'manual' })).toMatchObject({
      backgroundMode: 'manual',
      backgroundColour: '#1B1410',
    })
  })

  it('compares drafts by what would be written', () => {
    const saved = lookDraftOf(PROFILE)

    expect(lookIsUnchanged(saved, { ...saved })).toBe(true)
    expect(lookIsUnchanged(saved, { ...saved, accent: '#C8A45A' })).toBe(false)
    expect(lookIsUnchanged(saved, { ...saved, wordmark: ' AVELA ' })).toBe(true)
    // A background nobody uses does not make an edit while the mode is automatic.
    expect(lookIsUnchanged(saved, { ...saved, field: '#000000' })).toBe(true)
    expect(
      lookIsUnchanged(
        { ...saved, backgroundMode: 'manual' },
        { ...saved, backgroundMode: 'manual', field: '#000000' },
      ),
    ).toBe(false)
  })
})

describe('lookProblemOf', () => {
  const draft = lookDraftOf(PROFILE)

  it('finds nothing wrong with the board look', () => {
    expect(lookProblemOf(draft)).toBeNull()
  })

  it('names a field that light text cannot be read on, and a long wordmark', () => {
    expect(
      lookProblemOf({ ...draft, backgroundMode: 'manual', field: '#E8E8E8' }),
    ).toMatch(/background/i)
    expect(lookProblemOf({ ...draft, wordmark: 'A'.repeat(25) })).toMatch(/24/)
  })

  it('does not refuse an accent that is hard to see on its field: the page covers it', () => {
    // The default palette every Property starts with, and the legacy indigo.
    expect(lookProblemOf({ ...draft, accent: '#2563EB' })).toBeNull()
    expect(lookProblemOf({ ...draft, accent: '#6366F1' })).toBeNull()
    expect(lookProblemOf({ ...draft, accent: '#1A1A2E' })).toBeNull()
  })

  it('asks for six hex digits when a colour is not complete', () => {
    expect(lookProblemOf({ ...draft, accent: '#EAD' })).toMatch(/six hex digits/i)
  })
})

describe('customFieldOf', () => {
  const draft = lookDraftOf({ ...PROFILE, backgroundColor: '#FFFFFF' })

  it('seeds the custom background with the field the page paints, when the stored colour is light', () => {
    const seeded = customFieldOf(draft)

    expect(seeded).not.toBe('#FFFFFF')
    expect(
      lookProblemOf({ ...draft, backgroundMode: 'manual', field: seeded }),
    ).toBeNull()
  })

  it('keeps a stored colour that light text can be read on', () => {
    expect(customFieldOf({ ...draft, field: '#1B1410' })).toBe('#1B1410')
  })
})

describe('refusalOf', () => {
  it('is the server sentence for a 4xx refusal, and nothing for a failure that a retry could fix', () => {
    expect(
      refusalOf(
        new ServerFunctionError('PortalError', 'Portals are switched off', 'x', 403),
      ),
    ).toBe('Portals are switched off')
    expect(
      refusalOf(new ServerFunctionError('InternalError', 'boom', 'internal', 500)),
    ).toBeNull()
    expect(refusalOf(new Error('offline'))).toBeNull()
    expect(refusalOf(null)).toBeNull()
  })
})

describe('readoutProblems', () => {
  const problemsOf = (accent: string, backgroundColour?: string) => {
    const readout = readLookContrast({
      accent,
      backgroundMode: backgroundColour ? 'manual' : 'auto',
      backgroundColour: backgroundColour ?? '#FFFFFF',
    })
    if (!readout) throw new Error('expected a readout')
    return readoutProblems(readout)
  }

  it('finds nothing wrong with a look a guest can read', () => {
    expect(problemsOf('#EAD6A8')).toEqual({ accent: null, lines: [] })
  })

  it('says an accent that is too dark is drawn light, and nothing else', () => {
    expect(problemsOf('#2563EB')).toEqual({
      accent:
        'This accent is too dark for the background, so customers see a light button and light stars instead.',
      lines: [],
    })
  })

  it('blames a light background, not a light accent that it also hides', () => {
    expect(problemsOf('#FFE08A', '#FFFFFF')).toEqual({
      accent: null,
      lines: ['Text can’t be read on this background. Choose a darker one.'],
    })
  })

  it('says when the text on the button is hard to read', () => {
    const readable = { ratio: 7, minimum: 4.5, isReadable: true }

    expect(
      readoutProblems({
        field: '#000000',
        buttonText: { ratio: 2, minimum: 4.5, isReadable: false },
        smallText: readable,
        accentOnField: readable,
        isAllReadable: false,
      }),
    ).toEqual({
      accent: null,
      lines: ['Button text is hard to read in this color. Choose another accent.'],
    })
  })
})

describe('affectedPortals', () => {
  it('counts live and draft portals and leaves out archived and switched-off ones', () => {
    const result = affectedPortals([
      row('Reception', 'published'),
      row('Pool', 'published'),
      row('Bar', 'draft'),
      row('Old', 'archived'),
      row('Paused', 'disabled'),
    ])

    expect(result.live.map((entry) => entry.name)).toEqual(['Reception', 'Pool'])
    expect(result.drafts.map((entry) => entry.name)).toEqual(['Bar'])
    expect(result.listed.map((entry) => entry.name)).toEqual(['Reception', 'Pool', 'Bar'])
  })

  it('describes them as the board does', () => {
    const two = affectedPortals([
      row('A', 'published'),
      row('B', 'published'),
      row('C', 'draft'),
    ])

    expect(describeAffected(two)).toBe('2 live · 1 draft')
    expect(describeAffected(affectedPortals([row('A', 'published')]))).toBe('1 live')
    expect(describeAffected(affectedPortals([row('A', 'draft')]))).toBe('1 draft')
    expect(describeAffected(affectedPortals([]))).toBe('No portals yet')
  })
})

describe('describeLookStatus', () => {
  const none = affectedPortals([])
  const five = affectedPortals(
    ['A', 'B', 'C', 'D', 'E'].map((name) => row(name, 'published')),
  )

  it('says how many live portals use the look, and whether the edits are saved', () => {
    expect(describeLookStatus({ status: 'saved' }, five).text).toBe(
      'Saved as a draft · 5 live portals use this look',
    )
    expect(describeLookStatus({ status: 'idle' }, five).text).toBe(
      '5 live portals use this look',
    )
    expect(
      describeLookStatus({ status: 'saved' }, affectedPortals([row('A', 'published')]))
        .text,
    ).toBe('Saved as a draft · 1 live portal uses this look')
    expect(describeLookStatus({ status: 'saved' }, none).text).toBe(
      'Saved as a draft · no live portal uses this look yet',
    )
  })

  it('shows saving, a refused edit with its reason, and a failed one with a retry', () => {
    expect(describeLookStatus({ status: 'saving' }, five)).toMatchObject({
      text: 'Saving…',
      tone: 'busy',
    })
    expect(describeLookStatus({ status: 'pending' }, five).tone).toBe('busy')
    expect(
      describeLookStatus({ status: 'invalid', reason: 'Too long' }, five),
    ).toMatchObject({
      text: 'Not saved · Too long',
      tone: 'warn',
      canRetry: false,
    })
    expect(describeLookStatus({ status: 'error' }, five)).toMatchObject({
      text: 'Not saved',
      tone: 'warn',
      canRetry: true,
    })
  })

  it('shows the server reason for a refused save and offers no retry, which cannot fix it', () => {
    expect(
      describeLookStatus(
        { status: 'error', reason: 'Portals are switched off here' },
        five,
      ),
    ).toMatchObject({
      text: 'Not saved · Portals are switched off here',
      tone: 'warn',
      canRetry: false,
    })
  })
})

describe('languageSetOf', () => {
  it('splits the ordered list into the fallback and the others', () => {
    expect(languageSetOf(['bg', 'en'])).toEqual({ primary: 'bg', additional: ['en'] })
    expect(languageSetOf(['en'])).toEqual({ primary: 'en', additional: [] })
  })
})
