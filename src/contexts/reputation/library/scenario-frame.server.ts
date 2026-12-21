import { createHmac } from 'node:crypto'
import type { OrganizationId, PropertyId } from '#/shared/domain/ids'
import { canonicalizeRfc8785 } from '#/shared/json/canonical-json'
import type { WrittenScenario } from '#/shared/reply/reply-scenario-cases'
import type { ReplyRotationChoices } from '#/shared/reply-library/render-reply'
import type { ReplyLibraryRepository } from './reply-library-repository.port.server'
import {
  writerFrameSchema,
  type WriterFrame,
} from '#/shared/reply/reply-drafting-v3-binding'
import { scenarioPartOptions } from '#/shared/reply-library/scenario-reply-parts'
import {
  resolveScenarioVoice,
  writtenScenarioBand,
  type ResolvedScenarioVoice,
  type ScenarioInput,
} from '#/shared/reply-library/scenario-voice'
import type { ReplyLibraryDto } from './contracts'

type FrameInput = Omit<ScenarioInput, 'groupOnly'> & {
  organizationId: OrganizationId
  propertyId: PropertyId
  propertyName: string
  versions: ReplyLibraryDto['voiceVersion']
  key: Uint8Array
  /** Permitted variants of the selected opening, never alternate instructions. */
  openingCount?: number
}

function binding(
  input: FrameInput,
  resolved: ResolvedScenarioVoice,
  field: 'signature' | 'contact',
) {
  const id = field === 'contact' ? resolved.contactId : resolved.signerId
  const value = field === 'contact' ? resolved.contact : resolved.signer
  if (value === null) return { kind: 'omit' } as const
  if (id === null) {
    if (field === 'signature' && value === 'team') return { kind: 'team' } as const
    return { kind: 'legacy', source: resolved.sources[field] } as const
  }
  const kind = field === 'contact' ? 'contact' : 'signer'
  const matches = input.state.details.filter((d) => d.id === id && d.kind === kind)
  const detail = matches[0]
  if (matches.length !== 1 || !detail || detail.revision < 1) return null
  const form: typeof resolved.languageGroup | 'all' = detail.forms[resolved.languageGroup]
    ? resolved.languageGroup
    : 'all'
  if (!detail.forms[form]) return null
  return { kind: 'directory', id, revision: detail.revision, form } as const
}

const invalid = (reason: string) => ({ status: 'invalid', reason }) as const

/**
 * The local decision after classification. No guest text or guest name belongs
 * in this commitment. It changes with the actual options and their authority,
 * including the distinction between an omitted part and a supplied detail.
 */
export function buildScenarioFrame(input: FrameInput) {
  const resolved = resolveScenarioVoice(input)
  if (resolved.status !== 'ready') return resolved
  const { voice, propertyName, versions, organizationId, propertyId, key } = input
  const options = scenarioPartOptions({
    resolved,
    voice,
    propertyName,
    reviewerDisplayName: null,
  })
  const signature = binding(input, resolved, 'signature')
  const contact = binding(input, resolved, 'contact')
  if (!signature || !contact) return invalid('Review the selected contact and signature.')
  if (signature.kind !== 'omit' && !options.signer)
    return invalid('No safe signature is available for this reply.')
  if (contact.kind !== 'omit' && !options.contactSentence.length)
    return invalid('No approved contact invitation is available in this language.')
  if (
    resolved.closing !== null &&
    resolved.sources.closing.includes('/') &&
    options.closing.length === 0
  )
    return invalid('No approved closing is available for this reply.')
  const count = input.openingCount ?? 1
  if (!Number.isSafeInteger(count) || count < 1 || count > 256)
    return invalid('Check the number of opening choices.')
  const optionCounts = {
    opening: input.scenario === null ? 0 : resolved.style.variety ? count : 1,
    contactSentence: options.contactSentence.length,
    closing: options.closing.length,
    signOff: options.signOff.length,
    emoji: options.emoji.length,
  }
  const bindings = { signature, contact }
  const version = createHmac('sha256', key)
    .update(
      canonicalizeRfc8785({
        purpose: 'reply-scenario-frame-v1',
        organizationId,
        propertyId,
        versions,
        propertyName,
        resolved,
        options,
        optionCounts,
        bindings,
        privacy: voice.privacyMode.value,
      }),
    )
    .digest('hex')
  return { status: 'ready', resolved, bindings, optionCounts, version } as const
}

export type ReserveWrittenReplyFrame = (
  input: Omit<FrameInput, 'openingCount' | 'key' | 'scenario'> & {
    scenario: WrittenScenario
    override?: WrittenScenario
    keepSignOff?: number
    generationSeed: string
    nowEpochMillis: number
  },
) => Promise<Readonly<{
  resolved: ResolvedScenarioVoice
  commitment?: WriterFrame
  choices: ReplyRotationChoices & { opening: 0 | 1 | 2 }
}> | null>

function validIndex(value: number, count: number, empty = 0): boolean {
  return count === 0
    ? value === empty
    : Number.isSafeInteger(value) && value >= 0 && value < count
}

/** The same checked signer, title and sign-off govern a shorter body
 * whether the manager accepts a writer result or a local fallback. */
export function scenarioSignerDigest(
  input: Pick<
    FrameInput,
    'organizationId' | 'propertyId' | 'key' | 'voice' | 'propertyName'
  >,
  frame: Extract<ReturnType<typeof buildScenarioFrame>, { status: 'ready' }>,
  signOff: number,
) {
  const { resolved, bindings } = frame
  const { organizationId, propertyId, key, voice, propertyName } = input
  const options = scenarioPartOptions({
    resolved,
    voice,
    propertyName,
    reviewerDisplayName: null,
  })
  return createHmac('sha256', key)
    .update(
      canonicalizeRfc8785({
        purpose: 'reply-signer-v1',
        organizationId,
        propertyId,
        languageTag: resolved.languageTag,
        binding: bindings.signature,
        form: resolved.signer,
        rendered: options.signer,
        signOff: options.signOff[signOff] ?? null,
        legacyTitle:
          bindings.signature.kind === 'legacy' ? voice.signerTitle.source : null,
        teamName:
          bindings.signature.kind === 'team' ? voice.businessNameShort.source : null,
      }),
    )
    .digest('hex')
}

/** A new account-wide version alone does not change a saved selection.
 * Recompute the entire effective frame and each directory binding at use. */
export function writerFrameProof(
  input: FrameInput,
  indices: WriterFrame['indices'],
  override?: WrittenScenario,
): WriterFrame | null {
  const frame = buildScenarioFrame({
    ...input,
    versions: { account: 0, property: 0 },
    openingCount: 3,
  })
  if (frame.status !== 'ready' || !input.scenario) return null
  const { optionCounts: counts, bindings } = frame
  if (!validIndex(indices.opening, counts.opening) || !localChoicesFit(indices, counts))
    return null
  const signerDigest = scenarioSignerDigest(input, frame, indices.signOff)
  const proof = writerFrameSchema.safeParse({
    rendering: 'scenario-v1',
    scenario: input.scenario,
    topic: input.topic ?? null,
    tone: input.tone ?? null,
    includeContact: input.includeContact ?? null,
    shorter: input.shorter ?? null,
    override: override ?? null,
    versions: input.versions,
    effectiveDigest: frame.version,
    signerDigest,
    contact: bindings.contact,
    signer: bindings.signature,
    indices,
  })
  return proof.success ? proof.data : null
}

/** Resolve once after classification. A rewrite keeps these same local parts. */
export function createReserveWrittenReplyFrame(
  reserve: ReplyLibraryRepository['reserveAiFrame'],
  key?: Uint8Array,
): ReserveWrittenReplyFrame {
  return async (input) => {
    if (
      !key?.length ||
      !/^[a-f0-9]{64}$/.test(input.generationSeed) ||
      !Number.isSafeInteger(input.nowEpochMillis) ||
      input.nowEpochMillis < 0 ||
      ![input.versions.account, input.versions.property].every(
        (v) => Number.isSafeInteger(v) && v >= 0,
      )
    )
      return null
    const frame = buildScenarioFrame({ ...input, key, openingCount: 3 })
    if (frame.status !== 'ready') return null
    const { resolved, optionCounts } = frame
    if (
      input.keepSignOff !== undefined &&
      (!input.shorter || !validIndex(input.keepSignOff, optionCounts.signOff))
    )
      return null
    const reservation = await reserve({
      ...(input.keepSignOff === undefined ? {} : { keepSignOff: input.keepSignOff }),
      organizationId: input.organizationId,
      propertyId: input.propertyId,
      ratingBand: writtenScenarioBand(input.scenario),
      languageGroup: resolved.languageGroup,
      voiceDigest: frame.version,
      generationSeed: input.generationSeed,
      nowEpochMillis: input.nowEpochMillis,
      optionCounts,
    })
    if (!reservation) return null
    const { choices } = reservation
    const { opening } = choices
    if (
      (opening !== 0 && opening !== 1 && opening !== 2) ||
      opening >= optionCounts.opening ||
      !localChoicesFit(choices, optionCounts)
    )
      return null
    if (input.keepSignOff !== undefined && input.keepSignOff !== choices.signOff)
      return null
    const { closing, signOff, contactSentence, emoji } = choices
    const commitment = writerFrameProof(
      { ...input, key },
      { opening, closing, signOff, contactSentence, emoji },
      input.override,
    )
    return {
      resolved,
      choices: { ...choices, opening },
      ...(commitment ? { commitment } : {}),
    }
  }
}

function localChoicesFit(
  choices: Pick<
    WriterFrame['indices'],
    'closing' | 'signOff' | 'contactSentence' | 'emoji'
  >,
  counts: Readonly<{
    closing: number
    signOff: number
    contactSentence: number
    emoji: number
  }>,
) {
  return (
    validIndex(choices.closing, counts.closing, -1) &&
    validIndex(choices.signOff, counts.signOff) &&
    validIndex(choices.contactSentence, counts.contactSentence) &&
    validIndex(choices.emoji, counts.emoji)
  )
}
