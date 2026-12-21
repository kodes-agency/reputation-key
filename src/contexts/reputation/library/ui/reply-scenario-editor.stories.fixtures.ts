import type { ReplyLibraryDto } from '#/contexts/reputation/library/contracts'
import type {
  ScenarioCommand,
  ScenarioComparison,
  ScenarioResult,
} from '#/contexts/reputation/library/scenario-voice.contracts'
import {
  EMPTY_SCENARIO_STATE,
  type ScenarioState,
} from '#/shared/reply-library/scenario-settings'
import { replyLibraryFixture } from './reply-library.stories.fixtures'

export const STORY_PROPERTY_ID = '10000000-0000-4000-8000-000000000101'
const MANAGER_ID = '20000000-0000-4000-8000-000000000201'
const DESK_ID = '20000000-0000-4000-8000-000000000202'
const CONFIRMATION = `v1.1765880000000.${'a'.repeat(64)}`

/** A property that has set a few situations: a quieter billing reply and a named manager. */
export const CUSTOMISED_STATE: ScenarioState = {
  splitLow: true,
  splitHigh: false,
  rows: [
    {
      scenario: 'money',
      language: 'all',
      topic: 'base',
      settings: {
        register: 'formal',
        signature: { action: 'use', value: MANAGER_ID },
        contact: { action: 'use', value: DESK_ID },
      },
    },
    {
      scenario: 'money',
      language: 'es-Latn',
      topic: 'parking',
      settings: { signature: { action: 'omit' } },
    },
    {
      scenario: 'praise',
      language: 'all',
      topic: 'base',
      settings: { mode: 'refine', detail: 'specific', variety: true },
    },
    {
      scenario: 'star_1',
      language: 'all',
      topic: 'base',
      settings: { closing: { action: 'omit' } },
    },
  ],
  details: [
    {
      id: MANAGER_ID,
      revision: 3,
      kind: 'signer',
      label: 'Elena Ruiz, General Manager',
      forms: {
        all: { name: 'Elena Ruiz', title: 'General Manager' },
        'bg-Cyrl': { name: 'Елена Руис', title: 'Управител' },
      },
    },
    {
      id: DESK_ID,
      revision: 1,
      kind: 'contact',
      label: 'Front desk',
      forms: { all: 'frontdesk@harborhotel.example' },
    },
  ],
}

const STORY_COMPARISON: ScenarioComparison = {
  changed: true,
  facts: { propertyName: 'Harbor Hotel', languageTag: 'en-Latn' },
  impacts: [
    {
      scope: { scenario: 'money', language: 'all', topic: 'base' },
      rating: 2,
      retainedGroup: false,
      fields: [
        {
          field: 'register',
          before: 'Formal',
          after: 'Conversational',
          beforeSource: 'Billing dispute · All languages',
          afterSource: 'Billing dispute · All languages',
        },
      ],
    },
  ],
  examples: [
    {
      scope: { scenario: 'money', language: 'en-Latn', topic: 'base' },
      rating: 2,
      guest: 'Our deposit still has not come back two weeks after checkout.',
      reply:
        'Hello,\n\nWe’re sorry the deposit is still a worry. Please send us the booking details and we’ll check the transaction for you.\n\nElena Ruiz, General Manager',
      message: null,
      shortPhraseLost: false,
    },
  ],
}

export function scenarioLibrary(
  state: ScenarioState = EMPTY_SCENARIO_STATE,
  overrides: Partial<ReplyLibraryDto> = {},
): ReplyLibraryDto {
  return replyLibraryFixture({
    voiceVersion: { account: 7, property: 3 },
    supportedLanguages: ['en-Latn', 'es-Latn', 'bg-Cyrl'],
    scenarioState: state,
    scenarioFacts: { propertyName: 'Harbor Hotel', languageTag: 'en-Latn' },
    ...overrides,
  })
}

type Answer = (command: ScenarioCommand) => ScenarioResult

/** What the server answers a preview: a review with its confirmation, or a refusal. */
export const PREVIEW_ANSWERS = {
  review: () => ({
    status: 'preview',
    confirmation: CONFIRMATION,
    comparison: STORY_COMPARISON,
  }),
  conflict: () => ({
    status: 'conflict',
    message: 'Another admin changed the billing signature. Check the new comparison.',
    comparison: STORY_COMPARISON,
  }),
} satisfies Record<string, Answer>

/** A stand-in server: answers previews as given and records an apply as saved. */
export function storyServer(library: ReplyLibraryDto, preview: Answer) {
  return async (command: ScenarioCommand): Promise<ReplyLibraryDto> => {
    if (command.kind === 'apply')
      return {
        ...library,
        voiceVersion: {
          account: command.expectedAccountVersion,
          property: command.expectedPropertyVersion + 1,
        },
        scenarioResult: { status: 'saved' },
      }
    return { ...library, scenarioResult: preview(command) }
  }
}
