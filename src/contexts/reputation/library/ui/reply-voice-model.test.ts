import { describe, expect, it } from 'vitest'
import { BUILTIN_REPLY_VOICE, resolveVoice } from '#/shared/reply-library/reply-voice'
import { replyLibraryFixture } from './reply-library.stories.fixtures'
import {
  accountDefaultsSaveInput,
  accountStyleChanges,
  accountVoiceDiff,
  changedVoiceLabels,
  initialVoiceDraft,
  propertyOwnedVoiceFields,
  propertyVoiceSaveInput,
  rebaseVoiceDraft,
  voiceDraftChanged,
  voiceSaveHasChanges,
  type VoiceDraft,
} from './reply-voice-model'

const PROPERTY_ID = '10000000-0000-4000-8000-000000000101'
const library = replyLibraryFixture({ voiceVersion: { account: 7, property: 3 } })
const saved = initialVoiceDraft(library.voice)

const withList = (
  draft: VoiceDraft,
  language: keyof VoiceDraft['lists'],
  key: keyof VoiceDraft['lists']['en-Latn'],
  value: string,
): VoiceDraft => ({
  ...draft,
  lists: { ...draft.lists, [language]: { ...draft.lists[language], [key]: value } },
})

describe('propertyVoiceSaveInput', () => {
  it('saves at this property against the property version, even for the only property', () => {
    const draft = { ...saved, useFirstName: !saved.useFirstName }
    expect(propertyVoiceSaveInput(PROPERTY_ID, draft, saved, library)).toEqual({
      propertyId: PROPERTY_ID,
      scope: 'property',
      set: { useFirstName: !saved.useFirstName },
      reset: [],
      expectedVersion: 3,
    })
  })

  it('never carries the account confirmation', () => {
    const draft = { ...saved, signerName: 'Ana' }
    expect(propertyVoiceSaveInput(PROPERTY_ID, draft, saved, library)).not.toHaveProperty(
      'confirmAccountDefaults',
    )
  })

  it('sends nothing for an unchanged draft, so Save makes no request', () => {
    const input = propertyVoiceSaveInput(PROPERTY_ID, saved, saved, library)
    expect(input).toMatchObject({ set: {}, reset: [] })
    expect(input).not.toHaveProperty('localized')
    expect(voiceSaveHasChanges(input)).toBe(false)
  })

  it('writes a cleared optional field as an explicit blank, so a property never inherits it back', () => {
    const previous = { ...saved, contact: 'manager@example.test' }
    const draft = { ...previous, contact: '  ' }
    const input = propertyVoiceSaveInput(PROPERTY_ID, draft, previous, library)
    expect(input).toMatchObject({ set: { contact: null }, reset: [] })
    expect(voiceSaveHasChanges(input)).toBe(true)
  })

  it('does not submit an oversized emoji set while emoji are off', () => {
    const previous = { ...saved, emojiMode: 'positive' as const, emojiSet: '✨ 💛' }
    const draft = { ...previous, emojiMode: 'off' as const, emojiSet: '1 2 3 4 5 6' }
    expect(propertyVoiceSaveInput(PROPERTY_ID, draft, previous, library).set).toEqual({
      emojiMode: 'off',
    })
  })
})

describe('accountDefaultsSaveInput', () => {
  it('saves account defaults only with the explicit confirmation and the account version', () => {
    const draft = { ...saved, signerName: 'Ana Ruiz' }
    expect(accountDefaultsSaveInput(PROPERTY_ID, draft, saved, library)).toEqual({
      propertyId: PROPERTY_ID,
      scope: 'account',
      set: { signerName: 'Ana Ruiz' },
      reset: [],
      expectedVersion: 7,
      confirmAccountDefaults: true,
    })
  })
})

describe('voice languages', () => {
  it('edits English, Spanish and Bulgarian wording', () => {
    expect(Object.keys(saved.lists).sort()).toEqual(['bg-Cyrl', 'en-Latn', 'es-Latn'])
    expect(saved.lists['bg-Cyrl'].positiveSignOff.length).toBeGreaterThan(0)
  })

  it('sends only the Bulgarian list that changed', () => {
    const draft = withList(saved, 'bg-Cyrl', 'negative', 'Благодарим за отзива.')
    expect(propertyVoiceSaveInput(PROPERTY_ID, draft, saved, library).localized).toEqual({
      'bg-Cyrl': { closings: { negative: ['Благодарим за отзива.'] } },
    })
  })

  it('sends no list for a space or an empty line alone', () => {
    const typed = ` ${saved.lists['en-Latn'].threeStar} \n\n`
    const draft = withList(saved, 'en-Latn', 'threeStar', typed)
    expect(
      voiceSaveHasChanges(propertyVoiceSaveInput(PROPERTY_ID, draft, saved, library)),
    ).toBe(false)
  })

  it('sends only the English list that changed and copies no other language', () => {
    const draft = withList(
      saved,
      'en-Latn',
      'positiveText',
      'Thank you for sharing this.',
    )
    expect(
      accountDefaultsSaveInput(PROPERTY_ID, draft, saved, library).localized,
    ).toEqual({
      'en-Latn': { closings: { positiveText: ['Thank you for sharing this.'] } },
    })
  })
})

describe('voiceDraftChanged', () => {
  it('ignores the preview language but detects a voice edit', () => {
    expect(voiceDraftChanged({ ...saved, language: 'bg-Cyrl' }, saved)).toBe(false)
    expect(voiceDraftChanged({ ...saved, privacyMode: !saved.privacyMode }, saved)).toBe(
      true,
    )
  })
})

describe('rebaseVoiceDraft', () => {
  const refreshed = initialVoiceDraft(
    resolveVoice(
      BUILTIN_REPLY_VOICE,
      {
        overriddenFields: ['contact', 'signerName'],
        contact: 'front@example.test',
        signerName: 'Lena',
        localized: {
          'en-Latn': { closings: { negative: ['We hope to hear from you.'] } },
        },
      },
      null,
    ),
  )

  it('keeps unsaved edits and takes newer saved values for untouched fields', () => {
    const draft = withList(
      { ...saved, signerTitle: 'General manager', language: 'es-Latn' as const },
      'bg-Cyrl',
      'threeStar',
      'Благодарим.',
    )
    const next = rebaseVoiceDraft(draft, saved, refreshed)
    expect(next.saved).toBe(refreshed)
    expect(next.draft).toMatchObject({
      signerTitle: 'General manager',
      contact: 'front@example.test',
      signerName: 'Lena',
      language: 'es-Latn',
    })
    expect(next.draft.lists['bg-Cyrl'].threeStar).toBe('Благодарим.')
    expect(next.draft.lists['en-Latn'].negative).toBe('We hope to hear from you.')
  })

  it('keeps an edit to a field another admin also changed, for the admin to review', () => {
    const draft = { ...saved, contact: 'desk@example.test' }
    expect(rebaseVoiceDraft(draft, saved, refreshed).draft.contact).toBe(
      'desk@example.test',
    )
  })

  it('leaves nothing unsaved once the saved draft comes back from the server', () => {
    const submitted = { ...saved, contact: 'front@example.test', signerName: 'Lena' }
    const next = rebaseVoiceDraft(submitted, submitted, refreshed)
    expect(voiceDraftChanged(next.draft, next.saved)).toBe(false)
  })
})

describe('propertyOwnedVoiceFields', () => {
  it('names nothing when the property follows account and built-in values', () => {
    expect(propertyOwnedVoiceFields(library.voice)).toEqual([])
  })

  it('names the fields and wording languages this property sets itself', () => {
    const voice = resolveVoice(
      BUILTIN_REPLY_VOICE,
      { overriddenFields: ['contact'], contact: 'owner@example.test' },
      {
        overriddenFields: ['signerName', 'signerTitle'],
        signerName: 'Ana',
        signerTitle: 'Manager',
        localized: { 'es-Latn': { signOffWords: { negative: ['Atentamente'] } } },
      },
    )
    expect(propertyOwnedVoiceFields(voice)).toEqual([
      'Signer',
      'Signer title',
      'Español wording',
    ])
  })
})

describe('changedVoiceLabels', () => {
  it('names each changed field and wording language for the account confirmation', () => {
    const draft = withList(
      { ...saved, contact: 'desk@example.test' },
      'bg-Cyrl',
      'negative',
      'Благодарим.',
    )
    expect(
      changedVoiceLabels(accountDefaultsSaveInput(PROPERTY_ID, draft, saved, library)),
    ).toEqual(['Contact', 'Български wording'])
  })
})

describe('the short name in lists of changes', () => {
  it('has the name its field has on the card', () => {
    const draft = { ...saved, businessName: 'Harborline' }
    expect(
      changedVoiceLabels(propertyVoiceSaveInput(PROPERTY_ID, draft, saved, library)),
    ).toEqual(['Short name for signatures'])
  })
})

describe('account style review', () => {
  const account = { version: 7, propertiesRevision: 'a'.repeat(64) }
  it('reviews a changed greeting band without writing local identity, contact or unrelated fields', () => {
    const base = { ...saved, positiveGreeting: 'hello' as const }
    const draft = {
      ...base,
      positiveGreeting: 'dear' as const,
      contact: 'private@example.test',
      signerName: 'Private name',
      signerTitle: 'Duty manager',
      businessName: 'Harbor',
    }
    const input = accountStyleChanges(account, draft, base)
    expect(input).toEqual({
      expectedVersion: 7,
      expectedPropertiesRevision: account.propertiesRevision,
      confirmAccountDefaults: true,
      set: { greetingStyle: { positive: 'dear', negative: base.negativeGreeting } },
    })
    expect(accountVoiceDiff(input, draft, base)).toEqual([
      { label: 'Greeting for 4–5 stars', from: 'Hello', to: 'Dear' },
    ])
  })
  it('has nothing to save once emoji are off again, whatever was typed for them', () => {
    const draft = { ...saved, emojiSet: `${saved.emojiSet} 🌊` }
    expect(voiceDraftChanged(draft, saved)).toBe(true)
    expect(voiceSaveHasChanges(accountStyleChanges(account, draft, saved))).toBe(false)
    const greeted = { ...draft, useFirstName: !saved.useFirstName }
    expect(voiceSaveHasChanges(accountStyleChanges(account, greeted, saved))).toBe(true)
  })
  it('names the specific language, list and values when wording changes', () => {
    const draft = withList(saved, 'es-Latn', 'negative', 'Gracias por informarnos.')
    const input = accountStyleChanges(account, draft, saved)
    expect(accountVoiceDiff(input, draft, saved)).toEqual([
      {
        label: 'Español · Closings for 1–2 stars',
        from: saved.lists['es-Latn'].negative,
        to: 'Gracias por informarnos.',
      },
    ])
  })
})
