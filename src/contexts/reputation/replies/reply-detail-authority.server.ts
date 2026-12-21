import { formSigner, safeContact } from '#/shared/reply-library/scenario-reply-parts'
import type { ScenarioState } from '#/shared/reply-library/scenario-settings'
import type { buildScenarioFrame } from '../library/scenario-frame.server'
import { attachDetailBlock, type ApprovedDetailForm } from './draft-detail-change.server'
import { replyDetailBlocksSchema, type ReplyDetailBlock } from './reply-detail.contracts'
import { reviewError } from '../domain/review-errors'

export type EffectiveFrame = Extract<
  ReturnType<typeof buildScenarioFrame>,
  { status: 'ready' }
>

export const currentDetails =
  (state: ScenarioState): ApprovedDetailForm =>
  (ref) => {
    const entries = state.details.filter((detail) => detail.id === ref.entryId)
    const entry = entries[0]
    if (!entry || entry.revision !== ref.entryRevision) return { status: 'retired' }
    if (entries.length !== 1 || entry.kind !== ref.kind)
      return { status: 'not_permitted' }
    const form = entry.forms[ref.formKey]
    const rendered = !form
      ? null
      : typeof form === 'string'
        ? safeContact(form)
        : formSigner(form)
    return rendered ? { status: 'confirmed', rendered } : { status: 'not_permitted' }
  }

export function checkedBlocks(value: unknown) {
  const result = replyDetailBlocksSchema.safeParse(value ?? [])
  if (!result.success) throw reviewError('invalid_row', 'Review the saved reply details.')
  return result.data
}

// Look up the exact form, never the invitation around a contact or the
// sign-off above a name. The form revision is the immutable entry revision.
type RenderedReference = Omit<ReplyDetailBlock, 'id'>
export function renderedDetailReferences(
  facts: { state: ScenarioState },
  rendered: { text: string; frame: EffectiveFrame },
): RenderedReference[] | null {
  const blocks: RenderedReference[] = []
  const { frame, text } = rendered
  for (const field of ['contact', 'signature'] as const) {
    const detail = frame.bindings[field]
    if (detail.kind !== 'directory') continue
    const attached = attachDetailBlock({
      text,
      id: detail.id,
      kind: field === 'signature' ? 'signer' : 'contact',
      source: {
        entryId: detail.id,
        entryRevision: detail.revision,
        formKey: detail.form,
      },
      replyLanguageTag: frame.resolved.languageTag,
      approvedForm: currentDetails(facts.state),
    })
    if (attached.status !== 'attached') return null
    const { id: _sourceId, ...reference } = attached.block
    blocks.push(reference)
  }
  return blocks
}

// Only a persisted attachment gets a new identity. A validation read
// compares the confirmed form and ranges without minting any block IDs.
export function attachRenderedDetails(
  facts: { state: ScenarioState },
  rendered: { text: string; frame: EffectiveFrame },
  idGen: () => string,
): ReplyDetailBlock[] | null {
  const refs = renderedDetailReferences(facts, rendered)
  return refs?.map((ref) => ({ ...ref, id: idGen() })) ?? null
}
