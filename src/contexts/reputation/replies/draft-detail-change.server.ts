// Directory blocks in a reply's text: attach, follow through ordinary saves,
// recheck, project warnings, and derive a reviewed removal or reapplication for
// a draft or a published edit (property-reply-voice design, "Repair a contact
// or signature in a saved draft" and "Edit a published reply with an attached
// detail"). Pure and deterministic: the caller locks, reads the directory into
// `approvedForm`, persists, and supplies any new block ID. No block words are
// kept; a block is followed by its previous exact slice of the text.

import { replyCommentProblem } from '#/shared/google-provider-control/reply-comment'
import { parseCanonicalReplyLanguageTag } from '#/shared/reply-language-catalogue'
import {
  applyTextEdits,
  boundRanges,
  codePoints,
  coveredLength,
  findOccurrences,
  groupTouching,
  mapRange,
  mapText,
  mergeRanges,
  rangesIntersect,
  shiftRanges,
  unchangedText,
  type CodePoints,
  type EditedText,
  type TextEdit,
} from './detail-text-mapping.server'
import type {
  ReplyDetailAction,
  ReplyDetailBlock,
  ReplyDetailBlocks,
  ReplyDetailDecision,
  ReplyDetailKind,
  ReplyDetailRange,
  ReplyDetailReason,
  ReplyDetailSource,
  ReplyDetailWarningGroup,
  ReplyDetailWarningPart,
} from './reply-detail.contracts'

/** The current confirmed form for exactly this entry revision and form key, for this property. */
export type ApprovedFormLookup =
  | Readonly<{ status: 'confirmed'; rendered: string }>
  | Readonly<{ status: 'retired' | 'not_permitted' }>
export type DetailReference = Readonly<{ kind: ReplyDetailKind } & ReplyDetailSource>
export type ApprovedDetailForm = (reference: DetailReference) => ApprovedFormLookup

export type DetailContext = Readonly<{
  /** The reply's current full language tag; null is never evidence. */
  replyLanguageTag: string | null
  approvedForm: ApprovedDetailForm
}>

const lookup = (block: ReplyDetailBlock, context: DetailContext): ApprovedFormLookup =>
  block.source === null
    ? { status: 'retired' }
    : context.approvedForm({ kind: block.kind, ...block.source })

function formFitsLanguage(source: ReplyDetailSource, tag: string | null): boolean {
  const language = tag === null ? null : parseCanonicalReplyLanguageTag(tag)
  return (
    language !== null &&
    (source.formKey === 'all' || source.formKey === language.templateGroup)
  )
}

// --- Attachment -----------------------------------------------------------------

export type AttachDetailBlockInput = DetailContext &
  Readonly<{ id: string; text: string; kind: ReplyDetailKind; source: ReplyDetailSource }>
export type AttachDetailBlockResult =
  | Readonly<{ status: 'attached'; block: ReplyDetailBlock }>
  | Readonly<{
      status: 'refused'
      reason: 'language' | 'retired' | 'not_permitted' | 'not_found' | 'not_unique'
    }>

/** At acceptance: the confirmed form must appear exactly once, in the verified reply language. */
export function attachDetailBlock(
  input: AttachDetailBlockInput,
): AttachDetailBlockResult {
  const tag = input.replyLanguageTag
  if (tag === null || !formFitsLanguage(input.source, tag))
    return { status: 'refused', reason: 'language' }
  const form = input.approvedForm({ kind: input.kind, ...input.source })
  if (form.status !== 'confirmed') return { status: 'refused', reason: form.status }
  const found = findOccurrences(codePoints(input.text), codePoints(form.rendered))
  if (found.length !== 1)
    return { status: 'refused', reason: found.length === 0 ? 'not_found' : 'not_unique' }
  return {
    status: 'attached',
    block: {
      id: input.id,
      kind: input.kind,
      source: { ...input.source },
      attachedLanguageTag: tag,
      state: 'attached',
      ranges: found,
      ambiguous: false,
    },
  }
}

// --- Reading --------------------------------------------------------------------

export type DetailBlockReading = Readonly<{
  block: ReplyDetailBlock
  /** Attached and still exact, unique, current, permitted and in the reply language. */
  attached: boolean
  reasons: readonly ReplyDetailReason[]
}>

function sourceReasons(
  block: ReplyDetailBlock,
  context: DetailContext,
): ReplyDetailReason[] {
  const language: ReplyDetailReason[] =
    block.attachedLanguageTag === context.replyLanguageTag ? [] : ['language_changed']
  if (block.source === null) return [...language, 'reference_erased']
  const form = lookup(block, context)
  return form.status === 'confirmed' ? language : [...language, form.status]
}

function attachedTextReasons(
  text: CodePoints,
  block: ReplyDetailBlock,
  others: readonly ReplyDetailBlock[],
  context: DetailContext,
): ReplyDetailReason[] {
  const range = block.ranges[0]
  if (!range || range.end > text.length) return ['edited']
  const slice = text.slice(range.start, range.end)
  const form = lookup(block, context)
  const overlaps = others.some((other) =>
    other.ranges.some((r) => rangesIntersect(r, range)),
  )
  return [
    ...(form.status === 'confirmed' && slice.join('') !== form.rendered
      ? (['edited'] as const)
      : []),
    ...(findOccurrences(text, slice).length > 1 ? (['duplicated'] as const) : []),
    ...(overlaps ? (['overlap'] as const) : []),
  ]
}

function readPoints(
  text: CodePoints,
  blocks: ReplyDetailBlocks,
  context: DetailContext,
): DetailBlockReading[] {
  return blocks.map((block) => {
    const textReasons =
      block.state === 'attached'
        ? attachedTextReasons(
            text,
            block,
            blocks.filter((other) => other !== block),
            context,
          )
        : (['edited'] as const)
    const reasons = [...textReasons, ...sourceReasons(block, context)]
    return {
      block,
      attached: block.state === 'attached' && reasons.length === 0,
      reasons,
    }
  })
}

/** Rechecks stored blocks against the text and directory now. A read never changes them. */
export function readDetailBlocks(
  text: string,
  blocks: ReplyDetailBlocks,
  context: DetailContext,
): DetailBlockReading[] {
  return readPoints(codePoints(text), blocks, context)
}

/** Blocks that stop Submit, Confirm, retry and claim. */
export function unresolvedDetailBlockIds(
  text: string,
  blocks: ReplyDetailBlocks,
  context: DetailContext,
): string[] {
  return readDetailBlocks(text, blocks, context)
    .filter((reading) => !reading.attached)
    .map((reading) => reading.block.id)
}

// --- Ordinary saves ---------------------------------------------------------------

const flagged = (
  block: ReplyDetailBlock,
  ranges: readonly ReplyDetailRange[],
  ambiguous: boolean,
): ReplyDetailBlock => ({
  ...block,
  state: 'needs_review',
  ...boundRanges(ranges, ambiguous),
})

/** Persist a warning for every attached block the current check no longer accepts. */
function settle(
  text: CodePoints,
  blocks: readonly ReplyDetailBlock[],
  context: DetailContext,
): ReplyDetailBlock[] {
  return readPoints(text, blocks, context).map(({ block, attached }) =>
    block.state === 'attached' && !attached ? { ...block, state: 'needs_review' } : block,
  )
}

export type RemapDetailBlocksInput = DetailContext &
  Readonly<{ before: string; after: string; blocks: ReplyDetailBlocks }>

/**
 * On every ordinary save: an attached block stays attached only while its exact
 * slice survives once, unchanged, current and in the same language. Every other
 * block keeps its ID and warning, with its surviving spans, replacements
 * touching it and every complete copy of an attached block highlighted.
 */
export function remapDetailBlocks(input: RemapDetailBlocksInput): ReplyDetailBlock[] {
  const before = codePoints(input.before)
  const after = codePoints(input.after)
  const mapping = mapText(before, after)
  const carried = input.blocks.map((block) => {
    const mapped = block.ranges.map((range) =>
      mapRange(mapping, { start: range.start, end: Math.min(range.end, before.length) }),
    )
    const survivors = mapped.flatMap((m) => m.survivors)
    const absorbed = mapped.flatMap((m) => m.absorbed)
    const ambiguous = block.ambiguous || absorbed.length > 0
    const range = block.ranges[0]
    if (block.state !== 'attached' || !range)
      return flagged(block, [...survivors, ...absorbed], ambiguous)
    const copies = findOccurrences(after, before.slice(range.start, range.end))
    const [kept] = survivors
    if (mapped[0]?.intact && kept && copies.length === 1)
      return { ...block, ranges: [kept] }
    return flagged(block, [...survivors, ...absorbed, ...copies], ambiguous)
  })
  return settle(after, carried, input)
}

/** Rights erasure: forget the directory reference, keep a remove-only warning on the text. */
export function scrubDetailBlockReferences(
  blocks: ReplyDetailBlocks,
  discard: (reference: DetailReference) => boolean,
): ReplyDetailBlock[] {
  return blocks.map((block) =>
    block.source !== null && discard({ kind: block.kind, ...block.source })
      ? { ...block, source: null, state: 'needs_review' }
      : block,
  )
}

// --- Warnings ---------------------------------------------------------------------

export type DetailEditorMode = 'draft' | 'published'

/** Affected blocks, one group wherever their ranges overlap or meet. */
function affectedGroups(readings: readonly DetailBlockReading[]): DetailBlockReading[][] {
  const affected = readings
    .filter((reading) => !reading.attached)
    .map((reading) => ({ id: reading.block.id, ranges: reading.block.ranges, reading }))
  return groupTouching(affected).map((group) => group.map((item) => item.reading))
}

type Reapplication =
  | Readonly<{ status: 'ready'; edit: TextEdit }>
  | Readonly<{ status: 'unavailable' | 'unsendable' }>

/** The same approved part, once, at its unique prior location in the reply language. */
function reapplication(
  text: CodePoints,
  block: ReplyDetailBlock,
  context: DetailContext,
): Reapplication {
  const [range] = block.ranges
  const form = lookup(block, context)
  if (
    !range ||
    block.ranges.length !== 1 ||
    block.ambiguous ||
    block.source === null ||
    form.status !== 'confirmed' ||
    block.attachedLanguageTag !== context.replyLanguageTag ||
    !formFitsLanguage(block.source, context.replyLanguageTag)
  )
    return { status: 'unavailable' }
  const edit = { ...range, insert: codePoints(form.rendered) }
  const result = applyTextEdits(text, [edit])
  const [copy, ...more] = findOccurrences(result.text, edit.insert)
  const placed = result.inserted[0]
  if (!copy || more.length > 0 || placed?.start !== copy.start || placed.end !== copy.end)
    return { status: 'unavailable' }
  return replyCommentProblem(result.text.join('')) === null
    ? { status: 'ready', edit }
    : { status: 'unsendable' }
}

function warningPart(
  text: CodePoints,
  reading: DetailBlockReading,
  groupSize: number,
  mode: DetailEditorMode,
  context: DetailContext,
): ReplyDetailWarningPart {
  const { block } = reading
  const cleanupRequired =
    mode === 'published' && block.ambiguous && block.ranges.length > 0
  const reapply =
    mode === 'draft' &&
    groupSize === 1 &&
    reapplication(text, block, context).status === 'ready'
  const actions: ReplyDetailAction[] = [
    ...(cleanupRequired ? [] : (['remove'] as const)),
    ...(reapply ? (['reapply'] as const) : []),
  ]
  return {
    blockId: block.id,
    kind: block.kind,
    attachedLanguageTag: block.attachedLanguageTag,
    highlights: block.ranges.map((range) => ({ ...range })),
    absent: block.ranges.length === 0,
    cleanupRequired,
    reasons: reading.reasons,
    actions,
  }
}

function warningGroups(
  text: CodePoints,
  readings: readonly DetailBlockReading[],
  mode: DetailEditorMode,
  context: DetailContext,
): ReplyDetailWarningGroup[] {
  return affectedGroups(readings).map((group) => ({
    blockIds: group.map((reading) => reading.block.id),
    highlights: mergeRanges(group.flatMap((reading) => reading.block.ranges)),
    parts: group.map((reading) =>
      warningPart(text, reading, group.length, mode, context),
    ),
  }))
}

/** The manager's warnings: opaque block IDs, highlights and permitted actions only. */
export function projectDetailWarnings(
  input: DetailContext &
    Readonly<{ text: string; blocks: ReplyDetailBlocks; mode: DetailEditorMode }>,
): ReplyDetailWarningGroup[] {
  const text = codePoints(input.text)
  return warningGroups(text, readPoints(text, input.blocks, input), input.mode, input)
}

// --- Draft resolution -------------------------------------------------------------

export type DetailChangeRefusal =
  | 'no_decisions'
  | 'duplicate_decision'
  | 'unknown_block'
  | 'not_affected'
  | 'partial_group'
  | 'reapply_unavailable'
  | 'outstanding_parts'
  | 'unsendable'

export type DraftDetailChangeInput = DetailContext &
  Readonly<{
    /** The locked, acknowledged draft text. */
    text: string
    blocks: ReplyDetailBlocks
    decisions: readonly ReplyDetailDecision[]
  }>

export type DraftDetailReady = Readonly<{
  status: 'ready'
  resultText: string
  /** `empty`: the reviewed removal leaves nothing; the caller decides removed or cleared. */
  outcome: 'text' | 'empty'
  textChanged: boolean
  /** Ranges of the current text that are removed or replaced. */
  removed: ReplyDetailRange[]
  /** Ranges of the result holding a reapplied part. */
  inserted: ReplyDetailRange[]
  resolvedBlockIds: string[]
}>
type Refused = Readonly<{ status: 'refused'; reason: DetailChangeRefusal }>
export type DraftDetailPreview = DraftDetailReady | Refused

type DraftPlan = Readonly<{
  status: 'planned'
  preview: DraftDetailReady
  applied: EditedText
  survivors: readonly ReplyDetailBlock[]
  reattached: ReadonlyArray<
    Readonly<{ block: ReplyDetailBlock; range: ReplyDetailRange }>
  >
}>

const refuse = (reason: DetailChangeRefusal): Refused => ({ status: 'refused', reason })

function checkDecisions(
  readings: readonly DetailBlockReading[],
  decisions: readonly ReplyDetailDecision[],
): DetailChangeRefusal | null {
  if (decisions.length === 0) return 'no_decisions'
  const actions = new Map(decisions.map((d) => [d.blockId, d.action]))
  if (actions.size !== decisions.length) return 'duplicate_decision'
  for (const id of actions.keys()) {
    const reading = readings.find((r) => r.block.id === id)
    if (!reading) return 'unknown_block'
    if (reading.attached) return 'not_affected'
  }
  for (const group of affectedGroups(readings)) {
    const decided = group.filter((r) => actions.has(r.block.id))
    if (decided.length !== 0 && decided.length !== group.length) return 'partial_group'
    const reapplies = decided.some((r) => actions.get(r.block.id) === 'reapply')
    if (reapplies && group.length !== 1) return 'reapply_unavailable'
  }
  return null
}

function planDraftChange(input: DraftDetailChangeInput): DraftPlan | Refused {
  const text = codePoints(input.text)
  const readings = readPoints(text, input.blocks, input)
  const problem = checkDecisions(readings, input.decisions)
  if (problem) return refuse(problem)
  const actions = new Map(input.decisions.map((d) => [d.blockId, d.action]))
  const reapplied: Array<Readonly<{ block: ReplyDetailBlock; edit: TextEdit }>> = []
  for (const block of input.blocks.filter((b) => actions.get(b.id) === 'reapply')) {
    const result = reapplication(text, block, input)
    if (result.status !== 'ready')
      return refuse(result.status === 'unsendable' ? 'unsendable' : 'reapply_unavailable')
    reapplied.push({ block, edit: result.edit })
  }
  const removed = mergeRanges(
    input.blocks.filter((b) => actions.get(b.id) === 'remove').flatMap((b) => b.ranges),
  )
  const edits = [
    ...removed.map((range) => ({ ...range, insert: [] })),
    ...reapplied.map((r) => r.edit),
  ]
  const applied = edits.length === 0 ? unchangedText(text) : applyTextEdits(text, edits)
  const resultText = applied.text.join('')
  const survivors = input.blocks.filter((block) => !actions.has(block.id))
  if (resultText === '' && survivors.length > 0) return refuse('outstanding_parts')
  if (resultText !== '' && replyCommentProblem(resultText) !== null)
    return refuse('unsendable')
  const insertedAt = applied.inserted.slice(removed.length)
  return {
    status: 'planned',
    applied,
    survivors,
    reattached: reapplied.map((r, index) => ({
      block: r.block,
      range: insertedAt[index] ?? { start: 0, end: 0 },
    })),
    preview: {
      status: 'ready',
      resultText,
      outcome: resultText === '' ? 'empty' : 'text',
      textChanged: resultText !== input.text,
      removed: mergeRanges([...removed, ...reapplied.map((r) => r.edit)]),
      inserted: insertedAt.map((range) => ({ ...range })),
      resolvedBlockIds: input.blocks.map((b) => b.id).filter((id) => actions.has(id)),
    },
  }
}

/** The read-only comparison shown before a draft repair. Acknowledges nothing. */
export function previewDraftDetailChange(
  input: DraftDetailChangeInput,
): DraftDetailPreview {
  const plan = planDraftChange(input)
  return plan.status === 'refused' ? plan : plan.preview
}

export type DraftDetailCommit =
  | Readonly<{
      status: 'commit'
      text: string
      outcome: 'text' | 'empty'
      textChanged: boolean
      /** A changed body or removal of visible text is the manager's own text. */
      manual: boolean
      blocks: ReplyDetailBlock[]
      resolvedBlockIds: string[]
    }>
  | Readonly<{ status: 'refused'; reason: DetailChangeRefusal | 'result_changed' }>

/** Keep surviving blocks on their exact characters; an attachment that lost any is flagged. */
function moveSurvivors(
  applied: EditedText,
  blocks: readonly ReplyDetailBlock[],
): ReplyDetailBlock[] {
  return blocks.map((block) => {
    const ranges = shiftRanges(applied.oldToNew, block.ranges)
    const whole =
      ranges.length === 1 && coveredLength(ranges) === coveredLength(block.ranges)
    return block.state === 'attached' && !whole
      ? flagged(block, ranges, block.ambiguous)
      : { ...block, ranges }
  })
}

/**
 * Under the caller's locks: rederive the change from the locked predecessor and
 * require the exact reviewed result. A reattachment gets a new block ID.
 */
export function commitDraftDetailChange(
  input: DraftDetailChangeInput &
    Readonly<{ reviewedResult: string; newBlockId: () => string }>,
): DraftDetailCommit {
  const plan = planDraftChange(input)
  if (plan.status === 'refused') return plan
  const { preview, applied } = plan
  if (preview.resultText !== input.reviewedResult)
    return { status: 'refused', reason: 'result_changed' }
  const reattached = plan.reattached.map(({ block, range }) => ({
    ...block,
    id: input.newBlockId(),
    state: 'attached' as const,
    ranges: [range],
    ambiguous: false,
  }))
  const blocks =
    preview.outcome === 'empty'
      ? []
      : settle(
          applied.text,
          [...moveSurvivors(applied, plan.survivors), ...reattached],
          input,
        )
  return {
    status: 'commit',
    text: preview.resultText,
    outcome: preview.outcome,
    textChanged: preview.textChanged,
    manual: preview.textChanged,
    blocks,
    resolvedBlockIds: preview.resolvedBlockIds,
  }
}

// --- Published edits --------------------------------------------------------------

export type PublishedDetailEditInput = DetailContext &
  Readonly<{
    /** The locked published reply text the editor opened. */
    publishedText: string
    /** The manager's proposed text. */
    editedText: string
    blocks: ReplyDetailBlocks
  }>

export type PublishedDetailBlocked =
  | 'cleanup_required'
  | 'empty_result'
  | 'unsendable'
  | 'surviving_part_changed'

export type PublishedDetailPreview =
  | Readonly<{
      status: 'ready'
      /** The edit with every affected range removed once; the edit itself when none is affected. */
      resultText: string
      /** No republication: the result equals the published text. */
      unchanged: boolean
      groups: ReplyDetailWarningGroup[]
      /** Every affected block; the confirmation must name exactly these. */
      removalBlockIds: string[]
      /** Ranges of the edited text that are removed. */
      removed: ReplyDetailRange[]
    }>
  | Readonly<{
      status: 'blocked'
      reason: PublishedDetailBlocked
      groups: ReplyDetailWarningGroup[]
    }>

function planPublishedEdit(input: PublishedDetailEditInput): Readonly<{
  preview: PublishedDetailPreview
  survivors: ReplyDetailBlock[]
}> {
  const remapped = remapDetailBlocks({
    before: input.publishedText,
    after: input.editedText,
    blocks: input.blocks,
    replyLanguageTag: input.replyLanguageTag,
    approvedForm: input.approvedForm,
  })
  const edited = codePoints(input.editedText)
  const groups = warningGroups(
    edited,
    readPoints(edited, remapped, input),
    'published',
    input,
  )
  const blocked = (reason: PublishedDetailBlocked) => ({
    preview: { status: 'blocked', reason, groups } as const,
    survivors: [],
  })
  if (groups.some((group) => group.parts.some((part) => part.cleanupRequired)))
    return blocked('cleanup_required')
  const affected = new Set(groups.flatMap((group) => group.blockIds))
  const removed = mergeRanges(
    remapped.filter((block) => affected.has(block.id)).flatMap((block) => block.ranges),
  )
  // The publish command trims even when the editor removed no detail ranges.
  const applied = applyTextEdits(
    edited,
    removed.map((range) => ({ ...range, insert: [] })),
  )
  const resultText = applied.text.join('')
  if (resultText === '') return blocked('empty_result')
  if (replyCommentProblem(resultText) !== null) return blocked('unsendable')
  const kept = remapped.filter((block) => !affected.has(block.id))
  const survivors = settle(applied.text, moveSurvivors(applied, kept), input)
  if (survivors.some((block) => block.state !== 'attached'))
    return blocked('surviving_part_changed')
  return {
    survivors,
    preview: {
      status: 'ready',
      resultText,
      unchanged: resultText === input.publishedText.trim(),
      groups,
      removalBlockIds: [...affected],
      removed,
    },
  }
}

/**
 * The read-only comparison for a published edit: removal or confirmation of
 * absence only, never a reapplication or an attachment inferred from free text.
 */
export function previewPublishedDetailEdit(
  input: PublishedDetailEditInput,
): PublishedDetailPreview {
  return planPublishedEdit(input).preview
}

export type PublishedDetailCommit =
  | Readonly<{
      status: 'commit'
      text: string
      /** Leave the row, origin, attachments and cycle as they are; nothing to republish. */
      unchanged: boolean
      manual: boolean
      /** The surviving attachments at their new positions. */
      blocks: ReplyDetailBlock[]
    }>
  | Readonly<{
      status: 'refused'
      reason: PublishedDetailBlocked | 'decisions_changed' | 'result_changed'
    }>

/** Under the caller's guarded transaction: recompute and require the exact reviewed removals and text. */
export function commitPublishedDetailEdit(
  input: PublishedDetailEditInput &
    Readonly<{ removals: readonly string[]; reviewedResult: string }>,
): PublishedDetailCommit {
  const { preview, survivors } = planPublishedEdit(input)
  if (preview.status === 'blocked') return { status: 'refused', reason: preview.reason }
  const expected = new Set(preview.removalBlockIds)
  const named = new Set(input.removals)
  if (
    named.size !== input.removals.length ||
    named.size !== expected.size ||
    [...named].some((id) => !expected.has(id))
  )
    return { status: 'refused', reason: 'decisions_changed' }
  if (preview.resultText !== input.reviewedResult)
    return { status: 'refused', reason: 'result_changed' }
  return {
    status: 'commit',
    text: preview.resultText,
    unchanged: preview.unchanged,
    manual: !preview.unchanged,
    // Restoring older padded text shifts the ranges even for the same words.
    blocks: preview.resultText === input.publishedText ? [...input.blocks] : survivors,
  }
}
