import { describe, expect, it } from 'vitest'
import type { ReplyLibraryDto } from '#/contexts/reputation/library/contracts'
import type {
  ScenarioCommand,
  ScenarioResult,
} from '#/contexts/reputation/library/scenario-voice.contracts'
import { replyLibraryFixture } from '#/contexts/reputation/library/ui/reply-library.stories.fixtures'
import { inboxKeys, propertyKeys, reviewKeys } from '#/shared/queries/query-keys'
import {
  accountVoiceRefreshKeys,
  propertyVoiceRefreshKeys,
  scenarioOutcome,
} from './-reply-library-query'

const PROPERTY_ID = '10000000-0000-4000-8000-000000000101'
const changes = { rows: [], details: [], splitLow: true }
const preview: ScenarioCommand = {
  kind: 'preview',
  propertyId: PROPERTY_ID,
  scope: 'property',
  expectedAccountVersion: 7,
  expectedPropertyVersion: 3,
  changes,
}
const apply: ScenarioCommand = {
  ...preview,
  kind: 'apply',
  confirmation: `v1.1765890000000.${'a'.repeat(64)}`,
}
const answer = (scenarioResult: ScenarioResult): ReplyLibraryDto => ({
  ...replyLibraryFixture(),
  scenarioResult,
})
const comparison = {
  impacts: [],
  examples: [],
  changed: true,
  facts: { propertyName: 'Harbor Hotel', languageTag: 'en-Latn-US' },
}

describe('scenarioOutcome', () => {
  it('refreshes nothing and says nothing for a preview', () => {
    expect(
      scenarioOutcome(
        PROPERTY_ID,
        preview,
        answer({ status: 'preview', confirmation: 'v1', comparison }),
      ),
    ).toEqual({ refresh: [], message: null })
  })

  it('refreshes a stale comparison even before applying so the next preview can succeed', () => {
    expect(
      scenarioOutcome(
        PROPERTY_ID,
        preview,
        answer({ status: 'conflict', message: 'Settings changed.', comparison }),
      ),
    ).toEqual({ refresh: [reviewKeys.replyLibrary(PROPERTY_ID)], message: null })
  })

  it('refreshes just this property when the server sees a newer public name or language', () => {
    const response = answer({ status: 'preview', confirmation: 'v1', comparison })
    expect(scenarioOutcome(PROPERTY_ID, preview, response, comparison.facts)).toEqual({
      refresh: [],
      message: null,
    })
    for (const change of [
      { propertyName: 'Harbor Inn' },
      { languageTag: 'en-Latn-GB' },
    ]) {
      expect(
        scenarioOutcome(PROPERTY_ID, preview, response, {
          ...comparison.facts,
          ...change,
        }),
      ).toEqual({ refresh: [reviewKeys.replyLibrary(PROPERTY_ID)], message: null })
    }
  })

  it('refreshes this library, its setup and Inbox details after a saved apply', () => {
    expect(scenarioOutcome(PROPERTY_ID, apply, answer({ status: 'saved' }))).toEqual({
      refresh: [
        reviewKeys.replyLibrary(PROPERTY_ID),
        propertyKeys.setup(PROPERTY_ID),
        inboxKeys.details(),
      ],
      message: 'Reply settings saved',
    })
  })

  it('refreshes nothing for an unchanged apply', () => {
    expect(scenarioOutcome(PROPERTY_ID, apply, answer({ status: 'unchanged' }))).toEqual({
      refresh: [],
      message: null,
    })
  })

  it('rereads only this library after a conflict, so the next review uses current versions', () => {
    expect(
      scenarioOutcome(
        PROPERTY_ID,
        apply,
        answer({ status: 'conflict', message: 'Settings changed.', comparison }),
      ),
    ).toEqual({ refresh: [reviewKeys.replyLibrary(PROPERTY_ID)], message: null })
  })

  it('refreshes nothing for an invalid apply', () => {
    expect(
      scenarioOutcome(
        PROPERTY_ID,
        apply,
        answer({ status: 'invalid', message: 'Choose a confirmed detail.' }),
      ),
    ).toEqual({ refresh: [], message: null })
  })
})

describe('voice refresh keys', () => {
  it('refresh this property and the Inbox details that inherit its voice', () => {
    expect(propertyVoiceRefreshKeys(PROPERTY_ID)).toEqual([
      reviewKeys.replyLibrary(PROPERTY_ID),
      propertyKeys.setup(PROPERTY_ID),
      inboxKeys.details(),
    ])
  })

  it('refresh every property library after an account change', () => {
    expect(accountVoiceRefreshKeys(PROPERTY_ID)).toEqual([
      reviewKeys.all,
      propertyKeys.setup(PROPERTY_ID),
      propertyKeys.setupSummaries(),
      inboxKeys.details(),
    ])
  })
})
