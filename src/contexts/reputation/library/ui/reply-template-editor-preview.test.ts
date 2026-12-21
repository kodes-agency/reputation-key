import { describe, expect, it, vi } from 'vitest'
import { BUILTIN_REPLY_VOICE, resolveVoice } from '#/shared/reply-library/reply-voice'
import {
  BODY_PREVIEW_NOTES,
  bodyPreviewSegments,
  ratingWordingPicker,
  starRangeAfter,
  starRangeWords,
  templateBodyFields,
  templateBodyPreview,
  templateEditorFindings,
} from './reply-template-editor-preview'

// The reviewed rating catalogue is its owner's; this stand-in keeps its contract.
const NEUTRAL_EN = 'Thank you for your rating.'
const REGRET_EN = 'We are sorry to see this rating.'
const NEUTRAL_ES = 'Gracias por su calificación.'
vi.mock('#/shared/reply-library/local-replies', () => {
  const choices = (languageGroup: string, starsMin: number, starsMax: number) => {
    if (languageGroup === 'en-Latn') {
      return starsMax <= 2 ? [NEUTRAL_EN, REGRET_EN] : [NEUTRAL_EN]
    }
    if (languageGroup === 'es-Latn' && starsMin >= 3) return [NEUTRAL_ES]
    return []
  }
  return {
    ratingWordingChoices: choices,
    ratingWordingAllowed: (
      body: string,
      languageGroup: string,
      starsMin: number,
      starsMax: number,
    ) => choices(languageGroup, starsMin, starsMax).includes(body.trim()),
  }
})

const voice = resolveVoice(
  BUILTIN_REPLY_VOICE,
  {
    overriddenFields: ['visitWordKey', 'contact', 'signerName', 'emojiMode', 'emojiSet'],
    visitWordKey: 'stay',
    contact: 'manager@example.test',
    signerName: 'Ana Ruiz',
    emojiMode: 'positive',
    emojiSet: ['✨'],
  },
  null,
)
const privateVoice = resolveVoice(
  BUILTIN_REPLY_VOICE,
  { overriddenFields: ['privacyMode'], privacyMode: true },
  null,
)

describe('body preview', () => {
  it('still previews the full framed template in the legacy editor', () => {
    const preview = templateBodyPreview({
      body: 'Thank you for your {visit_word}.',
      languageGroup: 'en-Latn',
      reviewKind: 'text',
      voice,
      legacy: { propertyName: 'Harbor House', rating: 5 },
    })
    expect(preview.text).toContain('Maria')
    expect(preview.text).toContain('Thank you for your stay.')
    expect(preview.text).toContain('Harbor House')
    expect(preview.note).toBe('')
  })

  it('keeps safe custom rating-only wording editable in the legacy editor', () => {
    const result = templateEditorFindings({
      wordings: [{ key: '1', en: 'We appreciate your five stars.', es: '' }],
      starsMin: 5,
      starsMax: 5,
      reviewKind: 'rating_only',
      privacyMode: false,
      legacy: true,
    })
    expect(result.blocks).toEqual([])
  })

  it('shows a written template as the body Inbox loads, with no outer parts', () => {
    const preview = templateBodyPreview({
      body: 'Thank you for your {visit_word}. {staff_name} was glad to help.',
      languageGroup: 'en-Latn',
      reviewKind: 'text',
      voice,
    })
    expect(preview).toEqual({
      text: 'Thank you for your stay. {staff_name} was glad to help.',
      unfinished: ['{staff_name}'],
      note: 'Inbox loads just this body. You can edit the reply before sending.',
    })
    expect(preview.text).not.toMatch(/Hi |manager@example\.test|Ana Ruiz|✨/u)
  })

  it('never puts a sample guest name into the body', () => {
    const preview = templateBodyPreview({
      body: 'We loved hosting you.',
      languageGroup: 'en-Latn',
      reviewKind: 'text',
      voice,
    })
    expect(preview.text).toBe('We loved hosting you.')
    expect(preview.text).not.toContain('Maria')
  })

  it('tells the admin Inbox checks the real rating for a star-only template', () => {
    expect(
      templateBodyPreview({
        body: NEUTRAL_EN,
        languageGroup: 'en-Latn',
        reviewKind: 'rating_only',
        voice,
      }),
    ).toEqual({ text: NEUTRAL_EN, unfinished: [], note: BODY_PREVIEW_NOTES.rating_only })
    expect(BODY_PREVIEW_NOTES.rating_only).toBe(
      'This shows the body only. Inbox checks the actual rating and shows the complete reply before you load it.',
    )
  })

  it('lists each unfinished field once, in the order it appears', () => {
    expect(
      templateBodyPreview({
        body: 'Thanks for the {thing}; {staff_name} and {thing} again.',
        languageGroup: 'en-Latn',
        reviewKind: 'text',
        voice,
      }).unfinished,
    ).toEqual(['{thing}', '{staff_name}'])
  })

  it('keeps the visit word in privacy mode to a plain visit', () => {
    const voiceWithAppointment = resolveVoice(
      BUILTIN_REPLY_VOICE,
      {
        overriddenFields: ['privacyMode', 'visitWordKey'],
        privacyMode: true,
        visitWordKey: 'appointment',
      },
      null,
    )
    expect(
      templateBodyPreview({
        body: 'Gracias por su {visit_word}.',
        languageGroup: 'es-Latn',
        reviewKind: 'text',
        voice: voiceWithAppointment,
      }).text,
    ).toBe('Gracias por su visita.')
  })

  it('splits the preview so unfinished fields can be marked', () => {
    expect(bodyPreviewSegments('Thanks, {staff_name}, for the {thing}.')).toEqual([
      { text: 'Thanks, ', slot: false },
      { text: '{staff_name}', slot: true },
      { text: ', for the ', slot: false },
      { text: '{thing}', slot: true },
      { text: '.', slot: false },
    ])
    expect(bodyPreviewSegments('')).toEqual([])
  })
})

describe('fields an admin can insert', () => {
  it('offers the staff name only for four and five stars outside privacy mode', () => {
    const base = { language: 'en-Latn', reviewKind: 'text', privacyMode: false } as const
    expect(templateBodyFields({ ...base, starsMin: 4 })).toEqual([
      '{visit_word}',
      '{staff_name}',
      '{thing}',
    ])
    expect(templateBodyFields({ ...base, starsMin: 3 })).toEqual([
      '{visit_word}',
      '{thing}',
    ])
    expect(templateBodyFields({ ...base, starsMin: 5, privacyMode: true })).toEqual([
      '{visit_word}',
      '{thing}',
    ])
    expect(templateBodyFields({ ...base, starsMin: 5, language: 'es-Latn' })).toEqual([
      '{visit_word}',
      '{staff_name}',
    ])
  })

  it('offers no fields for a star-only template, which uses reviewed wording', () => {
    expect(
      templateBodyFields({
        language: 'en-Latn',
        reviewKind: 'rating_only',
        privacyMode: false,
        starsMin: 5,
      }),
    ).toEqual([])
  })
})

describe('star range', () => {
  it('names a single star or a span in plain words', () => {
    expect(starRangeWords(5, 5)).toBe('5-star ratings')
    expect(starRangeWords(1, 3)).toBe('ratings from 1 to 3 stars')
  })

  it('raises the upper star when the lower star passes it', () => {
    expect(starRangeAfter({ starsMin: 1, starsMax: 2 }, 'starsMin', 4)).toEqual({
      starsMin: 4,
      starsMax: 4,
    })
  })

  it('lowers the lower star when the upper star falls below it', () => {
    expect(starRangeAfter({ starsMin: 4, starsMax: 5 }, 'starsMax', 2)).toEqual({
      starsMin: 2,
      starsMax: 2,
    })
  })

  it('keeps a valid range as chosen', () => {
    expect(starRangeAfter({ starsMin: 1, starsMax: 5 }, 'starsMin', 3)).toEqual({
      starsMin: 3,
      starsMax: 5,
    })
  })
})

describe('star-only wording picker', () => {
  it('offers only reviewed neutral wording for the whole range', () => {
    expect(
      ratingWordingPicker({
        body: '',
        languageGroup: 'en-Latn',
        starsMin: 1,
        starsMax: 5,
      }),
    ).toEqual({ choices: [NEUTRAL_EN], selected: null, earlier: null, earlierFits: true })
    expect(
      ratingWordingPicker({
        body: '',
        languageGroup: 'en-Latn',
        starsMin: 1,
        starsMax: 2,
      }).choices,
    ).toEqual([NEUTRAL_EN, REGRET_EN])
  })

  it('selects saved wording that is one of the reviewed choices', () => {
    expect(
      ratingWordingPicker({
        body: ` ${REGRET_EN} `,
        languageGroup: 'en-Latn',
        starsMin: 1,
        starsMax: 2,
      }),
    ).toMatchObject({ selected: REGRET_EN, earlier: null })
  })

  it('keeps older wording visible and flags it when it no longer fits the range', () => {
    expect(
      ratingWordingPicker({
        body: REGRET_EN,
        languageGroup: 'en-Latn',
        starsMin: 1,
        starsMax: 5,
      }),
    ).toEqual({
      choices: [NEUTRAL_EN],
      selected: null,
      earlier: REGRET_EN,
      earlierFits: false,
    })
  })

  it('has no choices where no reviewed wording covers the range', () => {
    expect(
      ratingWordingPicker({
        body: '',
        languageGroup: 'es-Latn',
        starsMin: 1,
        starsMax: 5,
      }).choices,
    ).toEqual([])
  })
})

describe('editor checks', () => {
  const wording = (en: string, es = '') => [{ key: 'one', en, es }]

  it('blocks a star-only wording that is not reviewed for every star in the range', () => {
    const findings = templateEditorFindings({
      wordings: wording('Thanks for staying with us, see you again soon.'),
      starsMin: 1,
      starsMax: 5,
      reviewKind: 'rating_only',
      privacyMode: false,
    })
    expect(findings.blocks).toContainEqual({
      code: 'rating_wording_not_reviewed',
      language: 'English',
      message: 'Choose reviewed star-only wording for ratings from 1 to 5 stars.',
    })
  })

  it('accepts reviewed star-only wording in each language', () => {
    expect(
      templateEditorFindings({
        wordings: wording(NEUTRAL_EN, NEUTRAL_ES),
        starsMin: 4,
        starsMax: 5,
        reviewKind: 'rating_only',
        privacyMode: false,
      }).blocks,
    ).toEqual([])
  })

  it('checks a written template at every star of its range', () => {
    const findings = templateEditorFindings({
      wordings: wording('{staff_name} will look into the noise you mentioned.'),
      starsMin: 3,
      starsMax: 5,
      reviewKind: 'text',
      privacyMode: false,
    })
    expect(findings.warnings.map(({ code }) => code)).toEqual(['staff_name_in_complaint'])
  })

  it('reports each problem once per language', () => {
    const findings = templateEditorFindings({
      wordings: wording('Book now for 20% off.', 'Reserve ahora con descuento.'),
      starsMin: 1,
      starsMax: 5,
      reviewKind: 'text',
      privacyMode: false,
    })
    expect(findings.blocks).toEqual([
      {
        code: 'offer_or_solicitation',
        language: 'English',
        message: 'Remove offers, discounts, and booking prompts.',
      },
      {
        code: 'offer_or_solicitation',
        language: 'Español',
        message: 'Remove offers, discounts, and booking prompts.',
      },
    ])
  })

  it('keeps the privacy guard on template bodies', () => {
    expect(
      templateEditorFindings({
        wordings: wording('Thank you, {staff_name} enjoyed your appointment.'),
        starsMin: 5,
        starsMax: 5,
        reviewKind: 'text',
        privacyMode: privateVoice.privacyMode.value,
      }).blocks.map(({ code }) => code),
    ).toEqual(['privacy_content'])
  })

  it('skips empty language rows', () => {
    expect(
      templateEditorFindings({
        wordings: wording(''),
        starsMin: 1,
        starsMax: 5,
        reviewKind: 'rating_only',
        privacyMode: false,
      }),
    ).toEqual({ blocks: [], warnings: [] })
  })
})
