// Confirmed details at one property, shared by the directory tests and stories.
import type { ScenarioState, VoiceDetail } from '#/shared/reply-library/scenario-settings'
import type { ScenarioChanges, ScenarioComparison } from '../scenario-voice.contracts'

export const MANAGER_ID = '984886bb-c430-4c79-9307-215615c9cf42'
export const TEAM_ID = '5b0d6c1e-2f4a-4c8e-9a1b-3d5e7f9a1b2c'
export const DESK_ID = '7c1e2d3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f'

export const manager: VoiceDetail = {
  id: MANAGER_ID,
  revision: 2,
  kind: 'signer',
  label: 'Front office manager',
  forms: {
    all: { name: 'Maria Ivanova', title: 'Front office manager' },
    'es-Latn': { name: 'Maria Ivanova', title: 'Gerente de recepción' },
  },
}
const team: VoiceDetail = {
  id: TEAM_ID,
  revision: 1,
  kind: 'signer',
  label: 'Guest team',
  forms: { all: { team: 'The Harbor Hotel team' } },
}
export const desk: VoiceDetail = {
  id: DESK_ID,
  revision: 1,
  kind: 'contact',
  label: 'Front desk email',
  forms: { all: 'frontdesk@example.com' },
}

const chooses = (value: string) => ({ action: 'use', value }) as const

export const detailsState: ScenarioState = {
  splitLow: false,
  splitHigh: false,
  details: [manager, team, desk],
  rows: [
    {
      scenario: 'complaint',
      language: 'all',
      topic: 'base',
      settings: { signature: chooses(MANAGER_ID), contact: chooses(DESK_ID) },
    },
    {
      scenario: 'money',
      language: 'all',
      topic: 'base',
      settings: { signature: chooses(MANAGER_ID) },
    },
    {
      scenario: 'money',
      language: 'es-Latn',
      topic: 'parking',
      settings: { signature: chooses(MANAGER_ID) },
    },
    {
      scenario: 'praise',
      language: 'all',
      topic: 'base',
      settings: { signature: chooses(TEAM_ID) },
    },
    {
      scenario: 'stars_1_2',
      language: 'all',
      topic: 'base',
      settings: { contact: chooses(DESK_ID) },
    },
  ],
}

export const NO_CHANGES: ScenarioChanges = { rows: [], details: [] }

export const managerReplaced: ScenarioChanges = {
  rows: [],
  details: [
    {
      action: 'replace',
      id: MANAGER_ID,
      expectedRevision: 2,
      confirmed: true,
      kind: 'signer',
      label: 'Front office manager',
      forms: {
        all: { name: 'Daniel Brooks', title: 'Front office manager' },
        'es-Latn': { name: 'Daniel Brooks', title: 'Gerente de recepción' },
      },
    },
  ],
}

const field = (before: string, after: string, source: string) =>
  ({
    field: 'signature',
    before,
    after,
    beforeSource: source,
    afterSource: source,
  }) as const

export const managerComparison: ScenarioComparison = {
  changed: true,
  facts: { propertyName: 'Harbor Hotel', languageTag: 'en-Latn-US' },
  impacts: [
    ...(['en-Latn', 'bg-Cyrl'] as const).map((language) => ({
      scope: { scenario: 'complaint', language, topic: 'base' } as const,
      rating: 2,
      retainedGroup: false,
      fields: [
        field(
          'Maria Ivanova, Front office manager',
          'Daniel Brooks, Front office manager',
          'complaint/all/base',
        ),
      ],
    })),
    {
      scope: { scenario: 'complaint', language: 'es-Latn', topic: 'base' },
      rating: 2,
      retainedGroup: false,
      fields: [
        field(
          'Maria Ivanova, Gerente de recepción',
          'Daniel Brooks, Gerente de recepción',
          'complaint/all/base',
        ),
      ],
    },
    {
      scope: { scenario: 'money', language: 'es-Latn', topic: 'parking' },
      rating: 1,
      retainedGroup: false,
      fields: [
        field(
          'Maria Ivanova, Gerente de recepción',
          'Daniel Brooks, Gerente de recepción',
          'money/es-Latn/parking',
        ),
      ],
    },
  ],
  examples: [
    {
      scope: { scenario: 'complaint', language: 'en-Latn', topic: 'base' },
      rating: 2,
      guest: 'The room was noisy all night.',
      reply:
        'Thank you for telling us about the noise. We will look into it. Daniel Brooks, Front office manager',
      message: null,
      shortPhraseLost: false,
    },
    {
      scope: { scenario: 'money', language: 'es-Latn', topic: 'parking' },
      rating: 1,
      guest: 'Me cobraron el parking dos veces.',
      reply: null,
      message: 'This example needs a Spanish signature. Choose one or leave it out.',
      shortPhraseLost: true,
    },
  ],
}
