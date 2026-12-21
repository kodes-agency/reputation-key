// Staging a confirmed detail into the sparse change set, and the directory as it would
// read after those changes. Every check reuses the Reputation change engine.
import { canonicalizeRfc8785 } from '#/shared/json/canonical-json'
import type { ScenarioState, VoiceDetail } from '#/shared/reply-library/scenario-settings'
import { proposeScenarioChanges } from '../scenario-changes.contracts'
import type { DetailChange, ScenarioChanges } from '../scenario-voice.contracts'
import { checkDraft, type DetailDraft, type DraftErrors } from './reply-details-draft'

export type StageTarget =
  | Readonly<{ action: 'create'; localId: string }>
  | Readonly<{ action: 'replace'; id: string; expectedRevision: number }>
export type StageResult =
  | Readonly<{ status: 'staged' | 'unchanged'; changes: ScenarioChanges }>
  | Readonly<{ status: 'invalid'; errors: DraftErrors; message: string | null }>
export type DirectoryView = Readonly<{
  state: ScenarioState
  /** The first reason the full set of changes cannot be previewed yet. */
  problem: string | null
  /** Entries staged for retirement. They stay listed until the change is saved. */
  retiring: readonly string[]
}>

export function changeKey(change: DetailChange): string {
  return change.action === 'create' ? change.localId : change.id
}

export function stagedChange(changes: ScenarioChanges, id: string): DetailChange | null {
  return changes.details.find((change) => changeKey(change) === id) ?? null
}

function hasChanges(changes: ScenarioChanges): boolean {
  return (
    changes.rows.length > 0 ||
    changes.details.length > 0 ||
    changes.splitLow !== undefined ||
    changes.splitHigh !== undefined
  )
}

type Attempt = Readonly<{ state: ScenarioState; problem: string | null }>

/** The state after the changes, or the reason they cannot apply. */
export function attempt(state: ScenarioState, changes: ScenarioChanges): Attempt {
  if (!hasChanges(changes)) return { state, problem: null }
  const result = proposeScenarioChanges(state, changes)
  return result.status === 'ready'
    ? { state: result.state, problem: null }
    : { state, problem: result.message }
}

/** Remove one entry's staged change. The rest of the set stays as it was. */
export function unstageDetail(changes: ScenarioChanges, id: string): ScenarioChanges {
  return {
    ...changes,
    details: changes.details.filter((change) => changeKey(change) !== id),
  }
}

function sameValues(detail: VoiceDetail | undefined, change: DetailChange): boolean {
  if (detail === undefined || change.action === 'retire') return false
  const values = ({
    kind,
    label,
    forms,
  }: Pick<VoiceDetail, 'kind' | 'label' | 'forms'>) =>
    canonicalizeRfc8785({ kind, label, forms })
  return values(detail) === values(change)
}

function buildChange(
  target: StageTarget,
  values: Extract<ReturnType<typeof checkDraft>, { status: 'valid' }>['values'],
): DetailChange {
  return target.action === 'create'
    ? { ...values, action: 'create', localId: target.localId, confirmed: true }
    : {
        ...values,
        action: 'replace',
        id: target.id,
        expectedRevision: target.expectedRevision,
        confirmed: true,
      }
}

type StageInput = Readonly<{
  state: ScenarioState
  changes: ScenarioChanges
  target: StageTarget
  draft: DetailDraft
  /** The admin ticked the confirmation for exactly these values. */
  confirmed: boolean
}>

/** Add or replace one entry's change, only after the admin confirmed its values. */
export function stageDetail({
  state,
  changes,
  target,
  draft,
  confirmed,
}: StageInput): StageResult {
  const checked = checkDraft(draft)
  if (checked.status === 'invalid')
    return { status: 'invalid', errors: checked.errors, message: null }
  if (!confirmed)
    return {
      status: 'invalid',
      errors: { confirm: 'Confirm these details before adding them to your changes.' },
      message: null,
    }
  const key = target.action === 'create' ? target.localId : target.id
  const others = unstageDetail(changes, key)
  const change = buildChange(target, checked.values)
  const saved = state.details.find((detail) => detail.id === key)
  if (sameValues(saved, change)) return { status: 'unchanged', changes: others }
  const next = { ...others, details: [...others.details, change] }
  const after = attempt(state, next)
  // A fault that the rest of the changes already had belongs to them, not to this entry.
  if (after.problem !== null && after.problem !== attempt(state, others).problem)
    return { status: 'invalid', errors: {}, message: after.problem }
  return { status: 'staged', changes: next }
}

/**
 * The directory after the staged changes. A retirement that still has uses is
 * left out so its entry and remaining uses stay visible. When the rest cannot apply,
 * staged details alone are shown over the saved settings.
 */
export function prospectiveDirectory(
  state: ScenarioState,
  changes: ScenarioChanges,
): DirectoryView {
  const retiring = changes.details.flatMap((change) =>
    change.action === 'retire' ? [change.id] : [],
  )
  const kept = {
    ...changes,
    details: changes.details.filter((change) => change.action !== 'retire'),
  }
  const full = attempt(state, changes)
  if (full.problem === null && retiring.length === 0) return { ...full, retiring }
  const withoutRetiring = attempt(state, kept)
  const shown =
    withoutRetiring.problem === null
      ? withoutRetiring
      : attempt(state, { rows: [], details: kept.details })
  return {
    state: shown.problem === null ? shown.state : state,
    problem: full.problem,
    retiring,
  }
}
