import { createHmac, timingSafeEqual } from 'node:crypto'
import { canonicalizeRfc8785 } from '#/shared/json/canonical-json'
import { SCENARIO_EXAMPLES_VERSION } from '#/shared/reply-library/scenario-examples'
import { scopeKey, type ScenarioState } from '#/shared/reply-library/scenario-settings'
import type { ResolvedReplyVoice } from '#/shared/reply-library/reply-voice'
import type { ReplyWebCredentials } from '#/shared/reply/reply-web-credential.server'
import type { ScenarioActor } from './reply-library-repository.port.server'
import { proposeScenarioChanges } from './scenario-changes.contracts'
import { compareScenarioVoices } from './scenario-comparison.server'
import {
  issueSettingsReceipt,
  settingsReceiptMatches,
  type SettingsReceiptBinding,
} from './scenario-settings-receipt.server'
import type {
  ScenarioChanges,
  ScenarioCommand,
  ScenarioComparison,
  ScenarioFacts,
  ScenarioResult,
} from './scenario-voice.contracts'

const LIFETIME = 10 * 60 * 1000
type CommandContext = {
  actor: ScenarioActor
  command: ScenarioCommand
  /** Pre-release B only: signs the v1 receipt while `settingsCredentials` is undefined. */
  key: Uint8Array
  /**
   * Undefined: pre-release v1 receipts under `key`. Null: after cutover with
   * no web keys, so nothing is issued or redeemed. Configured: only sealed
   * settings-v1 credentials, never a v1 downgrade.
   */
  settingsCredentials?: ReplyWebCredentials | null | undefined
  now: number
  current: {
    state: ScenarioState
    facts: ScenarioFacts
    voice: ResolvedReplyVoice
    propertyVersion: number
    accountVersion: number
  }
}
type Prepared = { result: ScenarioResult; state?: ScenarioState }
function canonicalChanges(changes: ScenarioChanges) {
  const rows = changes.rows.map((row) => ({ ...row, reset: [...row.reset].sort() }))
  rows.sort((a, b) => scopeKey(a).localeCompare(scopeKey(b), 'en'))
  const key = (entry: ScenarioChanges['details'][number]) =>
    entry.action === 'create' ? entry.localId : entry.id
  const details = [...changes.details].sort((a, b) => key(a).localeCompare(key(b), 'en'))
  return { ...changes, rows, details }
}

// The bearer sees a version and an expiry. Neither the preview text nor an
// unkeyed digest of the directory, property, or actor leaves in this receipt.
function sign(
  ctx: CommandContext,
  comparison: ScenarioComparison,
  expires: number,
): string {
  const { actor, command, current } = ctx
  const commitment = canonicalizeRfc8785({
    purpose: 'property-voice-manual-v1',
    examples: SCENARIO_EXAMPLES_VERSION,
    expires,
    actor: {
      organizationId: actor.organizationId,
      propertyId: actor.propertyId,
      actorId: actor.actorId,
    },
    accountVersion: current.accountVersion,
    propertyVersion: current.propertyVersion,
    changes: canonicalChanges(command.changes),
    planned: null,
    comparison,
  })
  return (
    'v1.' + expires + '.' + createHmac('sha256', ctx.key).update(commitment).digest('hex')
  )
}
function matches(
  ctx: CommandContext,
  comparison: ScenarioComparison,
  proof: string,
): boolean {
  const expires = Number(proof.split('.')[1])
  if (
    !Number.isSafeInteger(expires) ||
    expires <= ctx.now ||
    expires > ctx.now + LIFETIME
  )
    return false
  const expected = Buffer.from(sign(ctx, comparison, expires))
  const given = Buffer.from(proof)
  return expected.length === given.length && timingSafeEqual(expected, given)
}

// Everything the admin saw and the save would write, recomputed on apply.
function sealedBinding(
  ctx: CommandContext,
  comparison: ScenarioComparison,
  facts: ScenarioFacts,
  proposed: ScenarioState,
): SettingsReceiptBinding {
  const { actor, command, current } = ctx
  return {
    actor,
    accountVersion: current.accountVersion,
    propertyVersion: current.propertyVersion,
    commitment: {
      examples: SCENARIO_EXAMPLES_VERSION,
      property: actor.propertyId,
      changes: canonicalChanges(command.changes),
      planned: null,
      facts,
      before: current.state,
      proposed,
      comparison,
    },
  }
}

const UNAVAILABLE =
  'Reply settings can’t be confirmed right now. Try again in a few minutes.'

function conflict(message: string, comparison?: ScenarioComparison): Prepared {
  return {
    result: { status: 'conflict', message, ...(comparison ? { comparison } : {}) },
  }
}

export function prepareScenarioCommand(ctx: CommandContext): Prepared {
  const { current, command, now } = ctx
  const stale =
    current.accountVersion !== command.expectedAccountVersion ||
    current.propertyVersion !== command.expectedPropertyVersion
  const proposal = proposeScenarioChanges(current.state, command.changes)
  if (proposal.status !== 'ready') {
    return stale
      ? conflict('These settings changed. Check the latest choices before trying again.')
      : { result: proposal }
  }
  const { facts } = current
  const checked = compareScenarioVoices({
    before: current.state,
    after: proposal.state,
    changed: proposal.changed,
    facts,
    voice: current.voice,
  })
  if (checked.status !== 'ready')
    return stale ? conflict(checked.message) : { result: checked }
  const { comparison } = checked
  if (stale)
    return conflict(
      'Reply settings changed. Review the current comparison before saving.',
      comparison,
    )
  const credentials = ctx.settingsCredentials
  if (credentials === null) return conflict(UNAVAILABLE)
  const binding = sealedBinding(ctx, comparison, facts, proposal.state)
  if (command.kind === 'preview') {
    const confirmation = credentials
      ? issueSettingsReceipt(credentials, binding, new Date(now + LIFETIME))
      : sign(ctx, comparison, now + LIFETIME)
    if (confirmation === null) return conflict(UNAVAILABLE)
    return { result: { status: 'preview', comparison, confirmation } }
  }
  const confirmed = credentials
    ? settingsReceiptMatches(credentials, binding, command.confirmation, now)
    : matches(ctx, comparison, command.confirmation)
  if (!confirmed) {
    return conflict(
      'This preview changed or expired. Review the latest comparison and confirm again.',
      comparison,
    )
  }
  return proposal.changed
    ? { result: { status: 'saved' }, state: proposal.state }
    : { result: { status: 'unchanged' } }
}
