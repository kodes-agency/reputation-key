import { queryOptions, type QueryKey } from '@tanstack/react-query'
import type { ReplyLibraryDto } from '#/contexts/reputation/library/contracts'
import {
  sameScenarioFacts,
  type ScenarioCommand,
  type ScenarioFacts,
} from '#/contexts/reputation/library/scenario-voice.contracts'
import { inboxKeys, propertyKeys, reviewKeys } from '#/shared/queries/query-keys'

export const propertyReplyLibraryQuery = (propertyId: string) =>
  queryOptions({
    queryKey: reviewKeys.replyLibrary(propertyId),
    queryFn: async () =>
      (await import('#/contexts/reputation/server/reply-library')).getReplyLibraryFn({
        data: { propertyId },
      }),
    staleTime: 30_000,
  })

/** A property voice change reaches this library, its setup step and every open Inbox draft. */
export const propertyVoiceRefreshKeys = (propertyId: string): readonly QueryKey[] => [
  reviewKeys.replyLibrary(propertyId),
  propertyKeys.setup(propertyId),
  inboxKeys.details(),
]

/** Account defaults reach every property that has not set its own value. */
export const accountVoiceRefreshKeys = (propertyId: string): readonly QueryKey[] => [
  reviewKeys.all,
  propertyKeys.setup(propertyId),
  propertyKeys.setupSummaries(),
  inboxKeys.details(),
]

export type ScenarioOutcome = Readonly<{
  refresh: readonly QueryKey[]
  message: string | null
}>

/**
 * An ordinary preview has no side effects. A stale base always needs a new
 * library read. Only a changed save reaches Inbox.
 */
export function scenarioOutcome(
  propertyId: string,
  command: Pick<ScenarioCommand, 'kind'>,
  result: ReplyLibraryDto,
  displayed?: ScenarioFacts,
): ScenarioOutcome {
  if (
    command.kind === 'preview' &&
    result.scenarioResult?.status === 'preview' &&
    displayed &&
    !sameScenarioFacts(displayed, result.scenarioResult.comparison.facts)
  )
    return { refresh: [reviewKeys.replyLibrary(propertyId)], message: null }
  if (command.kind === 'preview' && result.scenarioResult?.status !== 'conflict')
    return { refresh: [], message: null }
  switch (result.scenarioResult?.status) {
    case 'saved':
      return {
        refresh: propertyVoiceRefreshKeys(propertyId),
        message: 'Reply settings saved',
      }
    case 'conflict':
      return { refresh: [reviewKeys.replyLibrary(propertyId)], message: null }
    default:
      return { refresh: [], message: null }
  }
}
