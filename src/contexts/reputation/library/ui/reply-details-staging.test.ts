import { describe, expect, it } from 'vitest'
import type { ScenarioChanges } from '../scenario-voice.contracts'
import { draftFromDetail, emptyDraft } from './reply-details-draft'
import {
  DESK_ID,
  MANAGER_ID,
  NO_CHANGES,
  detailsState,
  manager,
  managerReplaced,
} from './reply-details-fixtures'
import { prospectiveDirectory, stageDetail, unstageDetail } from './reply-details-staging'

const LOCAL = 'new-0f4b2c8e-7a1d-4e3b-9c6f-2d8a5b7e1c40'
const director = {
  ...draftFromDetail(manager),
  forms: {
    all: { contact: '', name: 'Daniel Brooks', title: 'Front office manager', team: '' },
    'es-Latn': {
      contact: '',
      name: 'Daniel Brooks',
      title: 'Gerente de recepción',
      team: '',
    },
  },
}
const replaceManager = { action: 'replace', id: MANAGER_ID, expectedRevision: 2 } as const

describe('staging a confirmed detail', () => {
  it('never stages a detail the admin has not confirmed', () => {
    const result = stageDetail({
      state: detailsState,
      changes: NO_CHANGES,
      target: replaceManager,
      draft: director,
      confirmed: false,
    })

    expect(result).toEqual({
      status: 'invalid',
      errors: { confirm: 'Confirm these details before adding them to your changes.' },
      message: null,
    })
  })

  it('stages a replacement with the revision it was read at and keeps other changes', () => {
    const other: ScenarioChanges = {
      rows: [
        {
          scenario: 'praise',
          language: 'all',
          topic: 'base',
          set: { variety: true },
          reset: [],
        },
      ],
      details: [],
      splitHigh: true,
    }

    const result = stageDetail({
      state: detailsState,
      changes: other,
      target: replaceManager,
      draft: director,
      confirmed: true,
    })

    expect(result).toEqual({
      status: 'staged',
      changes: { ...other, details: managerReplaced.details },
    })
    expect(other.details).toEqual([])
  })

  it('replaces an earlier staged version of the same entry instead of adding a second', () => {
    const first = stageDetail({
      state: detailsState,
      changes: NO_CHANGES,
      target: { action: 'create', localId: LOCAL },
      draft: {
        ...emptyDraft('contact'),
        label: 'Desk',
        forms: { all: { contact: '+1 555 010 0199', name: '', title: '', team: '' } },
      },
      confirmed: true,
    })
    if (first.status !== 'staged') throw new Error('first stage failed')

    const second = stageDetail({
      state: detailsState,
      changes: first.changes,
      target: { action: 'create', localId: LOCAL },
      draft: {
        ...emptyDraft('contact'),
        label: 'Desk phone',
        forms: { all: { contact: '+1 555 010 0199', name: '', title: '', team: '' } },
      },
      confirmed: true,
    })

    expect(second).toMatchObject({
      status: 'staged',
      changes: {
        details: [
          { action: 'create', localId: LOCAL, label: 'Desk phone', confirmed: true },
        ],
      },
    })
  })

  it('drops a staged replacement once the values match the saved detail again', () => {
    const result = stageDetail({
      state: detailsState,
      changes: managerReplaced,
      target: replaceManager,
      draft: draftFromDetail(manager),
      confirmed: true,
    })

    expect(result).toEqual({ status: 'unchanged', changes: NO_CHANGES })
  })

  it('refuses to drop a language another setting still needs, without staging', () => {
    const result = stageDetail({
      state: detailsState,
      changes: NO_CHANGES,
      target: replaceManager,
      draft: { ...director, forms: { 'es-Latn': director.forms['es-Latn'] } },
      confirmed: true,
    })

    expect(result).toEqual({
      status: 'invalid',
      errors: {},
      message:
        'Confirm the signer for each selected language or choose a narrower scope.',
    })
  })

  it('returns field errors before checking the rest of the changes', () => {
    const result = stageDetail({
      state: detailsState,
      changes: NO_CHANGES,
      target: replaceManager,
      draft: { ...director, label: '' },
      confirmed: true,
    })

    expect(result).toMatchObject({
      status: 'invalid',
      errors: { label: 'Enter a name for this detail.' },
    })
  })

  it('takes one staged replacement back without touching the rest', () => {
    const changes = { ...managerReplaced, splitLow: true }

    expect(unstageDetail(changes, MANAGER_ID)).toEqual({
      rows: [],
      details: [],
      splitLow: true,
    })
  })
})

describe('the directory as it would be after the staged changes', () => {
  it('shows the saved directory when nothing is staged', () => {
    expect(prospectiveDirectory(detailsState, NO_CHANGES)).toEqual({
      state: detailsState,
      problem: null,
      retiring: [],
    })
  })

  it('shows staged values and new entries', () => {
    const view = prospectiveDirectory(detailsState, managerReplaced)

    expect(view.problem).toBeNull()
    expect(view.state.details.find((detail) => detail.id === MANAGER_ID)).toMatchObject({
      revision: 3,
      forms: { all: { name: 'Daniel Brooks' } },
    })
  })

  it('keeps a retiring detail visible with the uses still to resolve', () => {
    const changes: ScenarioChanges = {
      rows: [],
      details: [{ action: 'retire', id: DESK_ID, expectedRevision: 1 }],
    }

    const view = prospectiveDirectory(detailsState, changes)

    expect(view.retiring).toEqual([DESK_ID])
    expect(view.state.details.map((detail) => detail.id)).toContain(DESK_ID)
    expect(view.problem).toBe(
      'Choose a confirmed contact or omit it in every affected situation before removing this detail.',
    )
  })

  it('still shows staged details when another part of the changes is invalid', () => {
    const changes: ScenarioChanges = {
      ...managerReplaced,
      rows: [
        {
          scenario: 'star_1',
          language: 'all',
          topic: 'base',
          set: { variety: true },
          reset: [],
        },
      ],
    }

    const view = prospectiveDirectory(detailsState, changes)

    expect(view.problem).toBe('Split this group before setting a single star.')
    expect(view.state.details.find((detail) => detail.id === MANAGER_ID)?.revision).toBe(
      3,
    )
  })
})
