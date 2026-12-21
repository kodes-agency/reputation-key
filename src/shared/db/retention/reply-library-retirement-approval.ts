// Approval preflight for the one-time retirement of legacy reply library links
// (Property reply voice, "Retire legacy library links").
//
// Inert on its own: it reads only the values it is given, calls nothing and
// writes nothing. Composition passes the release-approved references as a fixed
// value and the installed binding beside it; both must be complete and equal,
// field by field, before a run may touch a row. No request, queue payload or
// environment toggle can supply either. Only a scheduler firing or an admitted
// isolated restore can open a run, and each carries a guard the pass re-checks in
// every transaction. Anything missing, malformed or different is refused with a
// bounded code, which the pass records apart from a successful zero.

import type { Tx } from '#/shared/outbox/commit'
import type { ReplyLibraryRetirementEffects } from '#/shared/db/reply-scope-effects'

export const REPLY_LIBRARY_RETIREMENT_SUBJECT =
  'reply_library.legacy_links_retired' as const
export const REPLY_LIBRARY_RETIREMENT_OPERATION =
  'reply_library.retire_legacy_links' as const

/** The design's bounds: at most 100 candidate IDs a page and 100 pages a run. */
export const REPLY_LIBRARY_RETIREMENT_PAGE_SIZE = 100
export const REPLY_LIBRARY_RETIREMENT_MAX_PAGES = 100
const MAX_SCOPED_ORGANIZATIONS = 100

export type ReplyLibraryRetirementPassScope =
  | Readonly<{ kind: 'all' }>
  | Readonly<{ kind: 'organizations'; organizationIds: ReadonlyArray<string> }>

/** Non-sensitive references to the restricted release record. Never evidence itself. */
export type ReplyLibraryRetirementApproval = Readonly<{
  operation: typeof REPLY_LIBRARY_RETIREMENT_OPERATION
  version: 1
  targetEnvironment: string
  /** The approved migration journal tag, e.g. `0174_name`. */
  journalHead: string
  releaseRef: string
  decisionRef: string
  trialRef: string
  backupVerificationRef: string
  isolatedRestoreRef: string
  replayCheckRef: string
  writerDrainRef: string
  scope: ReplyLibraryRetirementPassScope
  limits: Readonly<{ pageSize: number; maxPages: number }>
}>

/** Re-checks the admitted run inside the caller's transaction; false stops the pass. */
export type ReplyLibraryRetirementGuard = (tx: Tx) => Promise<boolean>

export type ReplyLibraryRetirementAdmission =
  | Readonly<{
      /** Composition sets this only for a scheduler firing, never an operator enqueue. */
      trigger: 'scheduled'
      environment: string
      journalHead: string
      revalidate: ReplyLibraryRetirementGuard
    }>
  | Readonly<{
      trigger: 'restore'
      recoveryRunId: string
      journalHead: string
      revalidate: ReplyLibraryRetirementGuard
    }>
  | Readonly<{ trigger: 'operator' }>

export type ReplyLibraryRetirementSubjectLabel =
  | 'scheduled'
  | 'restore'
  | 'operator'
  | 'unadmitted'

export type ReplyLibraryRetirementRefusal =
  | 'retirement_unapproved'
  | 'retirement_binding_mismatch'
  | 'retirement_unadmitted'
  | 'retirement_target_mismatch'
  | 'retirement_unwired'

export type ReplyLibraryRetirementPreflight =
  | Readonly<{
      ok: true
      trigger: 'scheduled' | 'restore'
      scope: ReplyLibraryRetirementPassScope
      limits: Readonly<{ pageSize: number; maxPages: number }>
      revalidate: ReplyLibraryRetirementGuard
      effects: ReplyLibraryRetirementEffects
    }>
  | Readonly<{ ok: false; code: ReplyLibraryRetirementRefusal }>

export type ReplyLibraryRetirementPreflightInput = Readonly<{
  approved: unknown
  binding: unknown
  admission: unknown
  effects: unknown
}>

const APPROVAL_KEYS = Object.freeze([
  'operation',
  'version',
  'targetEnvironment',
  'journalHead',
  'releaseRef',
  'decisionRef',
  'trialRef',
  'backupVerificationRef',
  'isolatedRestoreRef',
  'replayCheckRef',
  'writerDrainRef',
  'scope',
  'limits',
] as const)

const REFERENCE_KEYS = Object.freeze([
  'releaseRef',
  'decisionRef',
  'trialRef',
  'backupVerificationRef',
  'isolatedRestoreRef',
  'replayCheckRef',
  'writerDrainRef',
] as const)

const REFERENCE = /^[A-Za-z0-9][A-Za-z0-9._:/#@+-]{0,199}$/
const ENVIRONMENT = /^[a-z][a-z0-9-]{0,62}$/
const JOURNAL_TAG = /^\d{4}_[a-z0-9_]{1,120}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/** A one-time operation never shares a subject with daily scheduled expiry. */
export function replyLibraryRetirementSubject(
  label: ReplyLibraryRetirementSubjectLabel,
): string {
  return `${REPLY_LIBRARY_RETIREMENT_SUBJECT}:${label}`
}

/** The subject label for an admission as given, before it is trusted. */
export function replyLibraryRetirementLabel(
  admission: unknown,
): ReplyLibraryRetirementSubjectLabel {
  const trigger = isRecord(admission) ? admission.trigger : undefined
  return trigger === 'scheduled' || trigger === 'restore' || trigger === 'operator'
    ? trigger
    : 'unadmitted'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const isBound = (value: unknown, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= max

function readScope(value: unknown): ReplyLibraryRetirementPassScope | null {
  if (!isRecord(value)) return null
  if (value.kind === 'all' && Object.keys(value).length === 1) return { kind: 'all' }
  if (value.kind !== 'organizations' || Object.keys(value).length !== 2) return null
  const ids = value.organizationIds
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > MAX_SCOPED_ORGANIZATIONS)
    return null
  for (const [index, id] of ids.entries()) {
    if (typeof id !== 'string' || id.length < 1 || id.length > 255) return null
    // Sorted and unique, so one approved scope has exactly one spelling.
    if (index > 0 && !(String(ids[index - 1]) < id)) return null
  }
  return { kind: 'organizations', organizationIds: Object.freeze([...ids]) }
}

function readLimits(value: unknown): ReplyLibraryRetirementApproval['limits'] | null {
  if (!isRecord(value) || Object.keys(value).length !== 2) return null
  if (!isBound(value.pageSize, REPLY_LIBRARY_RETIREMENT_PAGE_SIZE)) return null
  if (!isBound(value.maxPages, REPLY_LIBRARY_RETIREMENT_MAX_PAGES)) return null
  return { pageSize: value.pageSize, maxPages: value.maxPages }
}

/** A complete, well-formed approval as a fresh frozen copy, or null. */
function readApproval(value: unknown): ReplyLibraryRetirementApproval | null {
  if (!isRecord(value)) return null
  const keys = Object.keys(value)
  if (keys.length !== APPROVAL_KEYS.length || !APPROVAL_KEYS.every((k) => k in value))
    return null
  if (value.operation !== REPLY_LIBRARY_RETIREMENT_OPERATION || value.version !== 1)
    return null
  if (
    typeof value.targetEnvironment !== 'string' ||
    !ENVIRONMENT.test(value.targetEnvironment)
  )
    return null
  if (typeof value.journalHead !== 'string' || !JOURNAL_TAG.test(value.journalHead))
    return null
  for (const key of REFERENCE_KEYS) {
    const ref = value[key]
    if (typeof ref !== 'string' || !REFERENCE.test(ref)) return null
  }
  const scope = readScope(value.scope)
  const limits = readLimits(value.limits)
  if (!scope || !limits) return null
  return Object.freeze({
    ...(value as ReplyLibraryRetirementApproval),
    scope: Object.freeze(scope),
    limits: Object.freeze(limits),
  })
}

/** Canonical text of a read approval: key order never decides equality. */
function canonical(approval: ReplyLibraryRetirementApproval): string {
  return JSON.stringify(APPROVAL_KEYS.map((key) => approval[key]))
}

function isWriter(value: unknown): value is ReplyLibraryRetirementEffects {
  return isRecord(value) && typeof value.retireLegacyLibraryLinks === 'function'
}

type ReadAdmission = Readonly<{
  trigger: 'scheduled' | 'restore'
  environment: string | null
  journalHead: string
  revalidate: ReplyLibraryRetirementGuard
}>

function readAdmission(value: unknown): ReadAdmission | null {
  if (!isRecord(value) || typeof value.revalidate !== 'function') return null
  if (typeof value.journalHead !== 'string') return null
  const revalidate = value.revalidate as ReplyLibraryRetirementGuard
  if (value.trigger === 'scheduled' && typeof value.environment === 'string')
    return {
      trigger: 'scheduled',
      environment: value.environment,
      journalHead: value.journalHead,
      revalidate,
    }
  if (
    value.trigger === 'restore' &&
    typeof value.recoveryRunId === 'string' &&
    UUID.test(value.recoveryRunId)
  )
    return {
      trigger: 'restore',
      environment: null,
      journalHead: value.journalHead,
      revalidate,
    }
  return null
}

/**
 * Checks, in order, the approval, the installed binding, the admission, its
 * target and the writer. Pure: it calls neither the guard nor the writer.
 */
export function preflightReplyLibraryRetirement(
  input: ReplyLibraryRetirementPreflightInput,
): ReplyLibraryRetirementPreflight {
  const approved = readApproval(input.approved)
  if (!approved) return { ok: false, code: 'retirement_unapproved' }
  const binding = readApproval(input.binding)
  if (!binding || canonical(binding) !== canonical(approved))
    return { ok: false, code: 'retirement_binding_mismatch' }
  const admission = readAdmission(input.admission)
  if (!admission) return { ok: false, code: 'retirement_unadmitted' }
  // A later recovery image keeps the original decision but runs under its own
  // separately admitted recovery target; the approved head still applies.
  const targetMatches =
    admission.journalHead === approved.journalHead &&
    (admission.trigger === 'restore' ||
      admission.environment === approved.targetEnvironment)
  if (!targetMatches) return { ok: false, code: 'retirement_target_mismatch' }
  if (!isWriter(input.effects)) return { ok: false, code: 'retirement_unwired' }
  return {
    ok: true,
    trigger: admission.trigger,
    scope: approved.scope,
    limits: approved.limits,
    revalidate: admission.revalidate,
    effects: input.effects,
  }
}

/** Install-time check: throws the same code the preflight would refuse with. */
export function assertReplyLibraryRetirementBinding(
  approved: unknown,
  binding: unknown,
): void {
  const read = readApproval(approved)
  if (!read) throw new Error('reply library retirement: retirement_unapproved')
  const supplied = readApproval(binding)
  if (!supplied || canonical(supplied) !== canonical(read))
    throw new Error('reply library retirement: retirement_binding_mismatch')
}
