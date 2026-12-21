import type { ReplyLibraryDto } from '#/contexts/reputation/library/contracts'
import {
  sameScenarioFacts,
  type ScenarioComparison,
  type ScenarioFacts,
  type ScenarioPreview,
} from '#/contexts/reputation/library/scenario-voice.contracts'
import { reviewBasis } from './reply-scenario-model'

/** A preview the admin is reading. It belongs to exactly one patch and its versions. */
export type ScenarioReview = Readonly<{
  preview: ScenarioPreview
  confirmation: string
  comparison: ScenarioComparison
  basis: string
}>

export type ScenarioNotice = Readonly<{
  tone: 'error' | 'warning' | 'info'
  message: string
  comparison?: ScenarioComparison
}>

export type ScenarioSession =
  | Readonly<{ step: 'editing'; notice: ScenarioNotice | null }>
  | Readonly<{ step: 'previewing' }>
  | Readonly<{ step: 'reviewing'; review: ScenarioReview }>
  | Readonly<{ step: 'applying'; review: ScenarioReview }>
  | Readonly<{ step: 'saved'; unchanged: boolean }>

export const EDITING: ScenarioSession = { step: 'editing', notice: null }

const NO_RESULT =
  'The change could not be checked. Nothing was saved. Try again in a moment.'
export function unconfirmedSave(): ScenarioSession {
  return {
    step: 'editing',
    notice: {
      tone: 'info',
      message:
        'We could not confirm the save. Check the latest settings before trying again.',
    },
  }
}

export function failed(message: string = NO_RESULT): ScenarioSession {
  return { step: 'editing', notice: { tone: 'error', message } }
}

/** What a preview answered. Previews never write, so only a preview result is a review. */
export function afterPreview(
  preview: ScenarioPreview,
  library: ReplyLibraryDto,
): ScenarioSession {
  const result = library.scenarioResult
  if (result === undefined) return failed()
  switch (result.status) {
    case 'preview':
      return {
        step: 'reviewing',
        review: {
          preview,
          confirmation: result.confirmation,
          comparison: result.comparison,
          basis: reviewBasis(preview),
        },
      }
    case 'conflict':
    case 'invalid':
      return {
        step: 'editing',
        notice: {
          tone: result.status === 'conflict' ? 'warning' : 'error',
          message: result.message,
          ...(result.comparison === undefined ? {} : { comparison: result.comparison }),
        },
      }
    default:
      return failed()
  }
}

/** What an apply answered. A conflict or refusal keeps every edit for a fresh review. */
export function afterApply(library: ReplyLibraryDto): ScenarioSession {
  const result = library.scenarioResult
  if (result === undefined) return unconfirmedSave()
  switch (result.status) {
    case 'saved':
      return { step: 'saved', unchanged: false }
    case 'unchanged':
      return { step: 'saved', unchanged: true }
    case 'conflict':
    case 'invalid':
      return {
        step: 'editing',
        notice: {
          tone: result.status === 'conflict' ? 'warning' : 'error',
          message: result.message,
          ...(result.comparison === undefined ? {} : { comparison: result.comparison }),
        },
      }
    default:
      return unconfirmedSave()
  }
}

/** The review the session holds, if any. */
export function heldReview(session: ScenarioSession): ScenarioReview | null {
  return session.step === 'reviewing' || session.step === 'applying'
    ? session.review
    : null
}

/** A review is only good for the exact patch, facts and versions it was made for. */
export function reviewCurrent(
  review: ScenarioReview,
  preview: ScenarioPreview,
  currentFacts?: ScenarioFacts,
): boolean {
  return (
    review.basis === reviewBasis(preview) &&
    (currentFacts === undefined ||
      sameScenarioFacts(currentFacts, review.comparison.facts))
  )
}
