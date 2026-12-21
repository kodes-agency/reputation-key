import { describe, expect, it } from 'vitest'
import { checkDraft, draftFromDetail, emptyDraft } from './reply-details-draft'
import { desk, manager } from './reply-details-fixtures'

describe('a detail being written', () => {
  it('starts a new entry with a form for all languages', () => {
    expect(emptyDraft('contact')).toEqual({
      kind: 'contact',
      label: '',
      forms: { all: { contact: '', name: '', title: '', team: '' } },
    })
  })

  it('round-trips a saved signer with several language forms', () => {
    const draft = draftFromDetail(manager)

    expect(Object.keys(draft.forms)).toEqual(['all', 'es-Latn'])
    expect(checkDraft(draft)).toEqual({
      status: 'valid',
      values: { kind: 'signer', label: manager.label, forms: manager.forms },
    })
    expect(checkDraft(draftFromDetail(desk))).toMatchObject({
      status: 'valid',
      values: { kind: 'contact', forms: { all: 'frontdesk@example.com' } },
    })
  })

  it('trims each value and leaves out empty signer parts', () => {
    const draft = {
      kind: 'signer',
      label: '  Night manager ',
      forms: { 'bg-Cyrl': { contact: '', name: '', title: ' Управител ', team: '' } },
    } as const

    expect(checkDraft(draft)).toEqual({
      status: 'valid',
      values: {
        kind: 'signer',
        label: 'Night manager',
        forms: { 'bg-Cyrl': { title: 'Управител' } },
      },
    })
  })

  it('names each invalid field in plain words', () => {
    const draft = {
      kind: 'contact',
      label: '',
      forms: {
        all: { contact: 'call us at reception', name: '', title: '', team: '' },
        'es-Latn': { contact: '', name: '', title: '', team: '' },
      },
    } as const

    expect(checkDraft(draft)).toEqual({
      status: 'invalid',
      errors: {
        label: 'Enter a name for this detail.',
        'forms.all.contact':
          'Enter one email address or a phone number with 7 to 15 digits.',
        'forms.es-Latn.contact': 'Enter an email address or a phone number.',
      },
    })
  })

  it('asks for at least one part of a signature and at least one language', () => {
    const blank = { contact: '', name: '', title: '', team: '' }

    expect(checkDraft({ kind: 'signer', label: 'Duty', forms: { all: blank } })).toEqual({
      status: 'invalid',
      errors: { 'forms.all.signer': 'Add a name, title or team.' },
    })
    expect(checkDraft({ kind: 'signer', label: 'Duty', forms: {} })).toEqual({
      status: 'invalid',
      errors: { forms: 'Add at least one language.' },
    })
  })

  it('refuses links and overlong values on the field that holds them', () => {
    const result = checkDraft({
      kind: 'signer',
      label: 'x'.repeat(81),
      forms: {
        all: { contact: '', name: 'See https://example.com', title: 'Manager', team: '' },
      },
    })

    expect(result).toEqual({
      status: 'invalid',
      errors: {
        label: 'Use 80 characters or fewer.',
        'forms.all.name':
          'Enter a name, title or team in words, without links, placeholders or emoji.',
      },
    })
  })
})
