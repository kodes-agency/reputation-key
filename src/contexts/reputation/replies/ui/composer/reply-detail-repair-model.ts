// The browser half of "Repair a contact or signature in a saved draft"
// (property-reply-voice design): which action each part of a warning group is
// set to, the one preview a manager is looking at, and the rule that a preview
// belongs to the exact text and warnings it was asked about. The server
// rederives everything at resolve; this state only keeps the screen honest.

import { ServerFunctionError } from '#/shared/auth/server-function-error'
import type {
  ReplyDetailAction,
  ReplyDetailDecision,
  ReplyDetailRange,
  ReplyDetailWarningGroup,
} from '#/contexts/reputation/replies/reply-detail.contracts'

/** What `draft-delivery.server.ts` returns for `preview_detail_change`. */
export type DetailRepairPreview = Readonly<{
  status: 'detail_preview'
  outcome: 'text' | 'removed' | 'cleared'
  resultText: string
  /** Ranges of the current text that are removed or replaced. */
  removed: readonly ReplyDetailRange[]
  /** Ranges of `resultText` that hold the reapplied detail. */
  inserted: readonly ReplyDetailRange[]
  resolvedBlockIds: readonly string[]
}>

export type DetailSegment = Readonly<{ text: string; marked: boolean }>

/**
 * Splits `text` at half-open code-point ranges. A range that is empty or runs
 * past the text means the ranges belong to other words: nothing is marked
 * rather than the wrong words.
 */
export function detailSegments(
  text: string,
  ranges: readonly ReplyDetailRange[],
): DetailSegment[] {
  const points = Array.from(text)
  if (points.length === 0) return []
  const fits = ranges.every(
    (range) => range.start >= 0 && range.start < range.end && range.end <= points.length,
  )
  if (!fits) return [{ text, marked: false }]
  const merged = [...ranges]
    .sort((a, b) => a.start - b.start)
    .reduce<ReplyDetailRange[]>((out, range) => {
      const last = out.at(-1)
      return last && range.start <= last.end
        ? [...out.slice(0, -1), { start: last.start, end: Math.max(last.end, range.end) }]
        : [...out, range]
    }, [])
  const cuts = merged.flatMap((range) => [
    { at: range.start, marked: true },
    { at: range.end, marked: false },
  ])
  return [{ at: 0, marked: false }, ...cuts]
    .map((cut, index, all) => ({
      text: points.slice(cut.at, all[index + 1]?.at ?? points.length).join(''),
      marked: cut.marked,
    }))
    .filter((segment) => segment.text.length > 0)
}

export type RepairChoices = Readonly<Record<string, ReplyDetailAction>>

/** Reapply where it is offered (it keeps the approved words), otherwise remove. */
export function firstChoices(group: ReplyDetailWarningGroup): RepairChoices {
  return Object.fromEntries(
    group.parts.flatMap((part) => {
      const action = part.actions.includes('reapply')
        ? 'reapply'
        : part.actions.includes('remove')
          ? 'remove'
          : null
      return action ? [[part.blockId, action] as const] : []
    }),
  )
}

/** One permitted decision for every part of the group, or null: a group is never sent in part. */
export function groupDecisions(
  group: ReplyDetailWarningGroup,
  choices: RepairChoices,
): ReplyDetailDecision[] | null {
  const decisions = group.parts.map((part) => {
    const action = choices[part.blockId]
    return action && part.actions.includes(action)
      ? { blockId: part.blockId, action }
      : null
  })
  return decisions.every((decision) => decision !== null) ? decisions : null
}

/** Identifies a group on screen without printing its block IDs. */
export const groupKeyOf = (group: ReplyDetailWarningGroup): string =>
  group.blockIds.join(' ')

/** The text and the warnings a preview was asked about: any change makes it stale. */
export const repairKey = (
  text: string,
  warnings: readonly ReplyDetailWarningGroup[],
): string => JSON.stringify([text, warnings])

export type RepairPhase =
  | Readonly<{ status: 'idle' }>
  | Readonly<{
      status: 'previewing'
      groupKey: string
      blockIds: readonly string[]
      decisions: readonly ReplyDetailDecision[]
    }>
  | Readonly<{
      status: 'reviewing'
      groupKey: string
      decisions: readonly ReplyDetailDecision[]
      preview: DetailRepairPreview
    }>
  | Readonly<{ status: 'failed'; groupKey: string; error: unknown }>

export type RepairState = Readonly<{
  /** The text and warnings the current request was made for. */
  key: string
  /** The current request, so a late answer to an abandoned one is dropped. */
  request: number
  phase: RepairPhase
}>

export type RepairEvent =
  | Readonly<{
      type: 'preview'
      request: number
      key: string
      group: ReplyDetailWarningGroup
      decisions: readonly ReplyDetailDecision[]
    }>
  | Readonly<{ type: 'previewed'; request: number; preview: DetailRepairPreview }>
  | Readonly<{ type: 'failed'; request: number; error: unknown }>
  | Readonly<{ type: 'cancel' }>
  /** The text or warnings on screen are now these: anything asked about others ends. */
  | Readonly<{ type: 'sync'; key: string }>

export const INITIAL_REPAIR: RepairState = {
  key: '',
  request: 0,
  phase: { status: 'idle' },
}

const IDLE: RepairPhase = { status: 'idle' }

/** A preview must resolve exactly the group's blocks, every one of them. */
const resolvesExactly = (
  preview: DetailRepairPreview,
  blockIds: readonly string[],
): boolean =>
  preview.resolvedBlockIds.length === blockIds.length &&
  blockIds.every((id) => preview.resolvedBlockIds.includes(id))

export const staleReviewError = (): ServerFunctionError =>
  new ServerFunctionError(
    'ReplyDetailReviewStale',
    'Review the affected details again.',
    'detail_review_stale',
    409,
  )

export function repairReducer(state: RepairState, event: RepairEvent): RepairState {
  switch (event.type) {
    case 'preview':
      return {
        key: event.key,
        request: event.request,
        phase: {
          status: 'previewing',
          groupKey: groupKeyOf(event.group),
          blockIds: event.group.blockIds,
          decisions: event.decisions,
        },
      }
    case 'previewed': {
      const { phase } = state
      if (phase.status !== 'previewing' || event.request !== state.request) return state
      return {
        ...state,
        phase: resolvesExactly(event.preview, phase.blockIds)
          ? {
              status: 'reviewing',
              groupKey: phase.groupKey,
              decisions: phase.decisions,
              preview: event.preview,
            }
          : { status: 'failed', groupKey: phase.groupKey, error: staleReviewError() },
      }
    }
    case 'failed':
      return state.phase.status === 'previewing' && event.request === state.request
        ? {
            ...state,
            phase: {
              status: 'failed',
              groupKey: state.phase.groupKey,
              error: event.error,
            },
          }
        : state
    case 'cancel':
      return { ...state, phase: IDLE }
    case 'sync':
      return state.key === event.key ? state : { ...state, key: event.key, phase: IDLE }
  }
}

/** The phase as it stands for what is on screen now: anything for older words is gone. */
export const liveRepair = (state: RepairState, key: string): RepairPhase =>
  state.key === key ? state.phase : IDLE
