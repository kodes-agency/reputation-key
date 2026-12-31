import { describe, expect, it } from 'vitest'
import {
  attachDetailBlock,
  commitDraftDetailChange,
  commitPublishedDetailEdit,
  previewDraftDetailChange,
  previewPublishedDetailEdit,
  projectDetailWarnings,
  readDetailBlocks,
  remapDetailBlocks,
  scrubDetailBlockReferences,
  unresolvedDetailBlockIds,
  type ApprovedDetailForm,
  type ApprovedFormLookup,
  type DetailContext,
} from './draft-detail-change.server'
import {
  replyDetailBlocksSchema,
  type ReplyDetailBlock,
  type ReplyDetailDecision,
  type ReplyDetailKind,
  type ReplyDetailRange,
  type ReplyDetailSource,
} from './reply-detail.contracts'

const SIGNER_BLOCK = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const CONTACT_BLOCK = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const NEW_BLOCK = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const SIGNER = 'Maya, General Manager'
const CONTACT = 'stay@harbor.example'
const BODY = 'Thank you for staying with us.'
const REPLY = `${BODY}\n\nWrite to ${CONTACT} any time.\n\n${SIGNER}`

const signerSource: ReplyDetailSource = {
  entryId: '11111111-1111-4111-8111-111111111111',
  entryRevision: 3,
  formKey: 'all',
}
const contactSource: ReplyDetailSource = {
  entryId: '22222222-2222-4222-8222-222222222222',
  entryRevision: 1,
  formKey: 'en-Latn',
}

/** A directory double: only the listed forms are confirmed, anything else is retired. */
function directory(
  forms: ReadonlyArray<readonly [ReplyDetailKind, ReplyDetailSource, string]>,
): ApprovedDetailForm {
  const key = (kind: string, s: ReplyDetailSource) =>
    `${kind}:${s.entryId}:${s.entryRevision}:${s.formKey}`
  const table = new Map<string, ApprovedFormLookup>(
    forms.map(([kind, source, rendered]) => [
      key(kind, source),
      { status: 'confirmed', rendered },
    ]),
  )
  return ({ kind, ...source }) => table.get(key(kind, source)) ?? { status: 'retired' }
}
const bothForms = directory([
  ['signer', signerSource, SIGNER],
  ['contact', contactSource, CONTACT],
])
const contactOnly = directory([['contact', contactSource, CONTACT]])
const english = (approvedForm = bothForms): DetailContext => ({
  replyLanguageTag: 'en-Latn',
  approvedForm,
})
const spanish: DetailContext = { replyLanguageTag: 'es-Latn', approvedForm: bothForms }

/** Code-point range of the nth occurrence of `part`. */
function rangeOf(text: string, part: string, occurrence = 0): ReplyDetailRange {
  let from = -1
  for (let k = 0; k <= occurrence; k += 1) {
    from = text.indexOf(part, from + 1)
    if (from < 0) throw new Error(`"${part}" is not in the text`)
  }
  const start = Array.from(text.slice(0, from)).length
  return { start, end: start + Array.from(part).length }
}
const sliceOf = (text: string, range: ReplyDetailRange) =>
  Array.from(text).slice(range.start, range.end).join('')

function attached(
  text: string,
  kind: ReplyDetailKind = 'signer',
  context: DetailContext = english(),
): ReplyDetailBlock {
  const result = attachDetailBlock({
    id: kind === 'signer' ? SIGNER_BLOCK : CONTACT_BLOCK,
    text,
    kind,
    source: kind === 'signer' ? signerSource : contactSource,
    ...context,
  })
  if (result.status !== 'attached') throw new Error(`fixture refused: ${result.reason}`)
  return result.block
}

const save = (
  before: string,
  after: string,
  blocks: readonly ReplyDetailBlock[],
  context = english(),
) => remapDetailBlocks({ before, after, blocks, ...context })
const blocksOf = (text: string) => [attached(text, 'contact'), attached(text, 'signer')]
const byId = (blocks: readonly ReplyDetailBlock[], id: string) =>
  blocks.find((block) => block.id === id)
const remove = (...ids: string[]): ReplyDetailDecision[] =>
  ids.map((blockId) => ({ blockId, action: 'remove' }))

/** Contact and signer left touching, with no separator between their remains. */
const GLUED_BEFORE = `${BODY}\n${CONTACT}\n${SIGNER}`
const GLUED = `${BODY}\nstay@harborMaya`
const glued = () => save(GLUED_BEFORE, GLUED, blocksOf(GLUED_BEFORE))

describe('attachDetailBlock', () => {
  it('attaches the unique exact rendered form at code-point positions', () => {
    const text = `😀 ${BODY}\n\n${SIGNER}`
    const block = attached(text)
    expect(block).toEqual({
      id: SIGNER_BLOCK,
      kind: 'signer',
      source: signerSource,
      attachedLanguageTag: 'en-Latn',
      state: 'attached',
      ranges: [rangeOf(text, SIGNER)],
      ambiguous: false,
    })
    expect(sliceOf(text, block.ranges[0]!)).toBe(SIGNER)
  })

  it.each([
    ['a missing block', BODY, 'en-Latn', 'signer', bothForms, 'not_found'],
    [
      'a repeated block',
      `${SIGNER}\n${SIGNER}`,
      'en-Latn',
      'signer',
      bothForms,
      'not_unique',
    ],
    ['an unknown reply language', REPLY, null, 'signer', bothForms, 'language'],
    ['a retired form', REPLY, 'en-Latn', 'signer', contactOnly, 'retired'],
    [
      'a form for another language',
      REPLY,
      'es-Latn-MX',
      'contact',
      bothForms,
      'language',
    ],
  ] as const)(
    'refuses %s',
    (_name, text, replyLanguageTag, kind, approvedForm, reason) => {
      const result = attachDetailBlock({
        id: SIGNER_BLOCK,
        text,
        kind,
        source: kind === 'signer' ? signerSource : contactSource,
        replyLanguageTag,
        approvedForm,
      })
      expect(result).toEqual({ status: 'refused', reason })
    },
  )
})

describe('remapDetailBlocks on an ordinary save', () => {
  it('keeps untouched blocks attached at their new positions', () => {
    const after = REPLY.replace(BODY, 'Thanks so much for your stay!')
    const next = save(REPLY, after, blocksOf(REPLY))
    expect(next.map((b) => b.state)).toEqual(['attached', 'attached'])
    expect(sliceOf(after, byId(next, SIGNER_BLOCK)!.ranges[0]!)).toBe(SIGNER)
    expect(sliceOf(after, byId(next, CONTACT_BLOCK)!.ranges[0]!)).toBe(CONTACT)
  })

  it('flags a partial deletion and tracks only what remains, keeping no words', () => {
    const after = REPLY.replace(SIGNER, 'Maya')
    const signer = byId(save(REPLY, after, blocksOf(REPLY)), SIGNER_BLOCK)!
    expect(signer).toMatchObject({ state: 'needs_review', ambiguous: false })
    expect(signer.ranges.map((r) => sliceOf(after, r))).toEqual(['Maya'])
    expect(JSON.stringify(signer)).not.toContain('Maya')
  })

  it('keeps the warning when the block disappears and when the words match again', () => {
    const gone = REPLY.replace(`\n\n${SIGNER}`, '')
    const blocks = save(REPLY, gone, blocksOf(REPLY))
    expect(byId(blocks, SIGNER_BLOCK)).toMatchObject({
      state: 'needs_review',
      ranges: [],
    })
    expect(byId(save(gone, REPLY, blocks), SIGNER_BLOCK)).toMatchObject({
      state: 'needs_review',
      ranges: [],
    })
  })

  it('flags a duplicated block and highlights every complete copy', () => {
    const after = `${REPLY}\n${SIGNER}`
    const signer = byId(save(REPLY, after, blocksOf(REPLY)), SIGNER_BLOCK)!
    expect(signer.state).toBe('needs_review')
    expect(signer.ranges).toEqual([rangeOf(after, SIGNER, 0), rangeOf(after, SIGNER, 1)])
  })

  it('flags a block moved elsewhere in the reply', () => {
    const after = REPLY.replace(`\n\n${SIGNER}`, '').replace(BODY, `${SIGNER}\n${BODY}`)
    const signer = byId(save(REPLY, after, blocksOf(REPLY)), SIGNER_BLOCK)!
    expect(signer.state).toBe('needs_review')
    expect(signer.ranges).toContainEqual(rangeOf(after, SIGNER))
  })

  it('carries a replacement typed over the block and marks it ambiguous', () => {
    const after = REPLY.replace('General Manager', 'Head of Rooms, see you soon')
    const signer = byId(save(REPLY, after, blocksOf(REPLY)), SIGNER_BLOCK)!
    expect(signer).toMatchObject({ state: 'needs_review', ambiguous: true })
    expect(signer.ranges.map((r) => sliceOf(after, r)).join('')).toContain('see you soon')
  })

  it('stays flagged through repeated edits and follows the remaining span', () => {
    const first = REPLY.replace(SIGNER, 'Maya')
    const second = `Hello!\n${first}`
    const signer = byId(
      save(first, second, save(REPLY, first, blocksOf(REPLY))),
      SIGNER_BLOCK,
    )!
    expect(signer.state).toBe('needs_review')
    expect(signer.ranges.map((r) => sliceOf(second, r))).toEqual(['Maya'])
  })

  it('flags an untouched block whose entry was retired since the last save', () => {
    const next = save(REPLY, REPLY, blocksOf(REPLY), english(contactOnly))
    expect(byId(next, SIGNER_BLOCK)).toMatchObject({
      state: 'needs_review',
      ranges: [rangeOf(REPLY, SIGNER)],
    })
    expect(byId(next, CONTACT_BLOCK)!.state).toBe('attached')
  })

  it('keeps the original English tag when the body becomes Spanish', () => {
    const after = REPLY.replace(BODY, 'Gracias por su estancia.').replace(
      ', General Manager',
      '',
    )
    const next = save(REPLY, after, blocksOf(REPLY), spanish)
    expect(next.map((b) => [b.state, b.attachedLanguageTag])).toEqual([
      ['needs_review', 'en-Latn'],
      ['needs_review', 'en-Latn'],
    ])
  })

  it('measures Unicode text in code points', () => {
    const signer = 'Мария 🌊, Управител'
    const context = english(directory([['signer', signerSource, signer]]))
    const text = `Благодарим! 👍🏽\n\n${signer}`
    const after = text.replace('👍🏽', '🙏 é')
    const [next] = save(text, after, [attached(text, 'signer', context)], context)
    expect(next!.state).toBe('attached')
    expect(sliceOf(after, next!.ranges[0]!)).toBe(signer)
  })

  it('collapses too many fragments into one span flagged for cleanup', () => {
    const value = 'abcdefghijklmnopqrstuvwxyz0123456789'
    const context = english(directory([['signer', signerSource, value]]))
    const text = `Hi.\n${value}`
    const after = 'Hi.\na-c-e-g-i-k-m-o-q-s-u-w-y-0-2-4-6-8-'
    const [next] = save(text, after, [attached(text, 'signer', context)], context)
    expect(next).toMatchObject({
      ranges: [{ start: 4, end: after.length }],
      ambiguous: true,
    })
  })

  it('returns blocks the stored schema accepts after a JSON round trip', () => {
    const after = `${REPLY.replace(SIGNER, 'Maya')}\n${CONTACT}`
    const next = save(REPLY, after, blocksOf(REPLY))
    expect(replyDetailBlocksSchema.parse(JSON.parse(JSON.stringify(next)))).toEqual(next)
  })
})

describe('readDetailBlocks', () => {
  it('derives a warning for a retired entry without changing the stored blocks', () => {
    const blocks = blocksOf(REPLY)
    const frozen = structuredClone(blocks)
    const readings = readDetailBlocks(REPLY, blocks, english(contactOnly))
    expect(readings.map((r) => [r.block.id, r.attached, r.reasons])).toEqual([
      [CONTACT_BLOCK, true, []],
      [SIGNER_BLOCK, false, ['retired']],
    ])
    expect(blocks).toEqual(frozen)
    expect(unresolvedDetailBlockIds(REPLY, blocks, english(contactOnly))).toEqual([
      SIGNER_BLOCK,
    ])
    expect(unresolvedDetailBlockIds(REPLY, blocks, english())).toEqual([])
  })

  it('treats a region change within one language group as a changed language', () => {
    const mexico = { replyLanguageTag: 'es-Latn-MX', approvedForm: bothForms }
    const blocks = [attached(REPLY, 'signer', mexico)]
    const [reading] = readDetailBlocks(REPLY, blocks, {
      ...mexico,
      replyLanguageTag: 'es-Latn-ES',
    })
    expect(reading!.reasons).toEqual(['language_changed'])
    expect(readDetailBlocks(REPLY, blocks, mexico)[0]!.attached).toBe(true)
  })
})

describe('projectDetailWarnings', () => {
  it('projects grouped warnings with no directory references', () => {
    const after = REPLY.replace(SIGNER, 'Maya')
    const blocks = save(REPLY, after, blocksOf(REPLY))
    const groups = projectDetailWarnings({
      text: after,
      blocks,
      mode: 'draft',
      ...english(),
    })
    const highlights = [rangeOf(after, 'Maya')]
    expect(groups).toEqual([
      {
        blockIds: [SIGNER_BLOCK],
        highlights,
        parts: [
          {
            blockId: SIGNER_BLOCK,
            kind: 'signer',
            attachedLanguageTag: 'en-Latn',
            highlights,
            absent: false,
            cleanupRequired: false,
            reasons: ['edited'],
            actions: ['remove', 'reapply'],
          },
        ],
      },
    ])
    const json = JSON.stringify(groups)
    for (const secret of [
      signerSource.entryId,
      contactSource.entryId,
      'formKey',
      'Revision',
    ])
      expect(json).not.toContain(secret)
  })

  it('groups parts whose remains meet and offers removal only', () => {
    const groups = projectDetailWarnings({
      text: GLUED,
      blocks: glued(),
      mode: 'draft',
      ...english(),
    })
    expect(groups.map((g) => g.blockIds)).toEqual([[CONTACT_BLOCK, SIGNER_BLOCK]])
    expect(groups[0]!.parts.map((p) => p.actions)).toEqual([['remove'], ['remove']])
  })

  it('offers no reapplication after a language change, retirement or a lost location', () => {
    const partial = REPLY.replace(SIGNER, 'Maya')
    const gone = REPLY.replace(`\n\n${SIGNER}`, '')
    const cases = [
      [partial, save(REPLY, partial, blocksOf(REPLY), spanish), spanish],
      [partial, save(REPLY, partial, blocksOf(REPLY)), english(contactOnly)],
      [gone, save(REPLY, gone, blocksOf(REPLY)), english()],
    ] as const
    for (const [text, blocks, context] of cases) {
      const [group] = projectDetailWarnings({ text, blocks, mode: 'draft', ...context })
      expect(group!.parts[0]!.actions).toEqual(['remove'])
    }
    const absent = projectDetailWarnings({
      text: gone,
      blocks: cases[2][1],
      mode: 'draft',
      ...english(),
    })
    expect(absent[0]!.parts[0]).toMatchObject({ absent: true, highlights: [] })
  })

  it('requires cleanup of ambiguous text in published mode only', () => {
    const after = REPLY.replace('General Manager', 'see you soon')
    const blocks = save(REPLY, after, blocksOf(REPLY))
    const view = (mode: 'draft' | 'published') =>
      projectDetailWarnings({ text: after, blocks, mode, ...english() })[0]!.parts[0]
    expect(view('published')).toMatchObject({ cleanupRequired: true, actions: [] })
    expect(view('draft')).toMatchObject({ cleanupRequired: false, actions: ['remove'] })
  })
})

describe('draft detail preview and commit', () => {
  const partial = REPLY.replace(SIGNER, 'Maya')
  const flagged = save(REPLY, partial, blocksOf(REPLY))
  const change = (
    decisions: readonly ReplyDetailDecision[],
    text = partial,
    blocks = flagged,
    context = english(),
  ) => ({ text, blocks, decisions, ...context })
  const commit = (input: ReturnType<typeof change>, reviewedResult: string) =>
    commitDraftDetailChange({ ...input, reviewedResult, newBlockId: () => NEW_BLOCK })

  it('previews the exact removal, keeping every other character, and commits it', () => {
    const expected = `${BODY}\n\nWrite to ${CONTACT} any time.`
    expect(previewDraftDetailChange(change(remove(SIGNER_BLOCK)))).toEqual({
      status: 'ready',
      resultText: expected,
      outcome: 'text',
      textChanged: true,
      removed: [rangeOf(partial, 'Maya')],
      inserted: [],
      resolvedBlockIds: [SIGNER_BLOCK],
    })
    const result = commit(change(remove(SIGNER_BLOCK)), expected)
    expect(result).toMatchObject({ status: 'commit', text: expected, manual: true })
    if (result.status !== 'commit') throw new Error('expected a commit')
    expect(result.blocks.map((b) => [b.id, b.state])).toEqual([
      [CONTACT_BLOCK, 'attached'],
    ])
    expect(sliceOf(expected, result.blocks[0]!.ranges[0]!)).toBe(CONTACT)
  })

  it('reapplies the same confirmed part once at its prior location under a new ID', () => {
    const decisions = [{ blockId: SIGNER_BLOCK, action: 'reapply' }] as const
    expect(previewDraftDetailChange(change(decisions))).toMatchObject({
      status: 'ready',
      resultText: REPLY,
      removed: [rangeOf(partial, 'Maya')],
      inserted: [rangeOf(REPLY, SIGNER)],
    })
    const result = commit(change(decisions), REPLY)
    if (result.status !== 'commit') throw new Error('expected a commit')
    expect(result.blocks.map((b) => [b.id, b.state])).toEqual([
      [CONTACT_BLOCK, 'attached'],
      [NEW_BLOCK, 'attached'],
    ])
    expect(byId(result.blocks, NEW_BLOCK)).toMatchObject({
      source: signerSource,
      attachedLanguageTag: 'en-Latn',
      ranges: [rangeOf(REPLY, SIGNER)],
    })
  })

  it('confirms the absence of a fully deleted part without changing the words', () => {
    const gone = REPLY.replace(`\n\n${SIGNER}`, '')
    const blocks = save(REPLY, gone, blocksOf(REPLY))
    const result = commit(change(remove(SIGNER_BLOCK), gone, blocks), gone)
    expect(result).toMatchObject({
      status: 'commit',
      text: gone,
      outcome: 'text',
      textChanged: false,
      manual: false,
    })
    if (result.status !== 'commit') throw new Error('expected a commit')
    expect(result.blocks.map((b) => b.id)).toEqual([CONTACT_BLOCK])
  })

  it('derives the blank outcome only when every part is in the reviewed removal', () => {
    const original = `${CONTACT}\n${SIGNER}`
    const text = 'Maya\n'
    const blocks = save(original, text, blocksOf(original))
    expect(blocks.map((b) => b.ranges.length)).toEqual([0, 1])
    expect(previewDraftDetailChange(change(remove(SIGNER_BLOCK), text, blocks))).toEqual({
      status: 'refused',
      reason: 'outstanding_parts',
    })
    const all = change(remove(CONTACT_BLOCK, SIGNER_BLOCK), text, blocks)
    expect(previewDraftDetailChange(all)).toMatchObject({
      status: 'ready',
      resultText: '',
      outcome: 'empty',
      // The newline typed in place of the signer's tail is carried with it.
      removed: [rangeOf(text, 'Maya\n')],
    })
    expect(commit(all, '')).toMatchObject({
      status: 'commit',
      text: '',
      outcome: 'empty',
      blocks: [],
      manual: true,
    })
    expect(commit(all, 'Maya')).toEqual({ status: 'refused', reason: 'result_changed' })
  })

  it.each([
    ['no decision', [], 'no_decisions'],
    ['a duplicate decision', remove(SIGNER_BLOCK, SIGNER_BLOCK), 'duplicate_decision'],
    ['an unknown block', remove(NEW_BLOCK), 'unknown_block'],
    ['an intact block', remove(CONTACT_BLOCK), 'not_affected'],
  ] as const)('refuses %s', (_name, decisions, reason) => {
    expect(previewDraftDetailChange(change(decisions))).toEqual({
      status: 'refused',
      reason,
    })
  })

  it('refuses a partial group and reapplication inside a group', () => {
    const blocks = glued()
    expect(previewDraftDetailChange(change(remove(SIGNER_BLOCK), GLUED, blocks))).toEqual(
      {
        status: 'refused',
        reason: 'partial_group',
      },
    )
    const mixed = [
      ...remove(CONTACT_BLOCK),
      { blockId: SIGNER_BLOCK, action: 'reapply' },
    ] as const
    expect(previewDraftDetailChange(change(mixed, GLUED, blocks))).toEqual({
      status: 'refused',
      reason: 'reapply_unavailable',
    })
    expect(
      previewDraftDetailChange(
        change(remove(SIGNER_BLOCK, CONTACT_BLOCK), GLUED, blocks),
      ),
    ).toMatchObject({ status: 'ready', resultText: BODY })
  })

  it('refuses reapplication after the language changed or the entry retired', () => {
    const decisions = [{ blockId: SIGNER_BLOCK, action: 'reapply' }] as const
    for (const context of [spanish, english(contactOnly)])
      expect(
        previewDraftDetailChange(change(decisions, partial, flagged, context)),
      ).toEqual({
        status: 'refused',
        reason: 'reapply_unavailable',
      })
  })

  it('refuses a reapplication that would make the reply too long', () => {
    const long = `${'a'.repeat(4080)}\nMaya`
    const signer: ReplyDetailBlock = {
      ...byId(flagged, SIGNER_BLOCK)!,
      ranges: [rangeOf(long, 'Maya')],
    }
    const decisions = [{ blockId: SIGNER_BLOCK, action: 'reapply' }] as const
    expect(previewDraftDetailChange(change(decisions, long, [signer]))).toEqual({
      status: 'refused',
      reason: 'unsendable',
    })
    expect(
      previewDraftDetailChange(change(remove(SIGNER_BLOCK), long, [signer])),
    ).toMatchObject({
      status: 'ready',
      resultText: 'a'.repeat(4080),
    })
  })
})

describe('published detail edit', () => {
  const edit = (editedText: string, blocks = blocksOf(REPLY), context = english()) => ({
    publishedText: REPLY,
    editedText,
    blocks,
    ...context,
  })

  it('removes the rest of a partial signature and keeps a simultaneous correction', () => {
    const edited = REPLY.replace('staying', 'your stay').replace(SIGNER, 'Maya')
    const preview = previewPublishedDetailEdit(edit(edited))
    const expected = edited.replace('\n\nMaya', '')
    expect(preview).toMatchObject({
      status: 'ready',
      resultText: expected,
      unchanged: false,
      removalBlockIds: [SIGNER_BLOCK],
      removed: [rangeOf(edited, 'Maya')],
    })
    if (preview.status !== 'ready') throw new Error('expected a preview')
    expect(preview.groups[0]!.parts[0]).toMatchObject({
      actions: ['remove'],
      highlights: [rangeOf(edited, 'Maya')],
    })
    const result = commitPublishedDetailEdit({
      ...edit(edited),
      removals: [SIGNER_BLOCK],
      reviewedResult: expected,
    })
    expect(result).toMatchObject({
      status: 'commit',
      text: expected,
      manual: true,
      unchanged: false,
    })
    if (result.status !== 'commit') throw new Error('expected a commit')
    expect(result.blocks.map((b) => [b.id, sliceOf(expected, b.ranges[0]!)])).toEqual([
      [CONTACT_BLOCK, CONTACT],
    ])
  })

  it('includes a retired but unchanged contact in the review', () => {
    const retired = english(directory([['signer', signerSource, SIGNER]]))
    const preview = previewPublishedDetailEdit(edit(REPLY, blocksOf(REPLY), retired))
    expect(preview).toMatchObject({
      status: 'ready',
      resultText: `${BODY}\n\nWrite to  any time.\n\n${SIGNER}`,
      removalBlockIds: [CONTACT_BLOCK],
    })
  })

  it('asks only for confirmation of absence after a complete deletion', () => {
    const edited = REPLY.replace(`\n\n${SIGNER}`, '')
    const preview = previewPublishedDetailEdit(edit(edited))
    expect(preview).toMatchObject({ status: 'ready', resultText: edited, removed: [] })
    if (preview.status !== 'ready') throw new Error('expected a preview')
    expect(preview.groups[0]!.parts[0]).toMatchObject({
      absent: true,
      actions: ['remove'],
    })
  })

  it('compares the trimmed reply even when there are no ranges to remove', () => {
    const text = REPLY.replace('staying', 'your stay')
    const input = edit(`  ${text}\n\n`)
    expect(previewPublishedDetailEdit(input)).toMatchObject({
      status: 'ready',
      resultText: text,
      removed: [],
    })
    expect(
      commitPublishedDetailEdit({ ...input, removals: [], reviewedResult: text }),
    ).toMatchObject({ status: 'commit', text, blocks: blocksOf(text) })
    expect(previewPublishedDetailEdit(edit(`${REPLY} `))).toMatchObject({
      status: 'ready',
      unchanged: true,
      resultText: REPLY,
    })
  })

  it('leaves a padded publication alone and maps its details if restored', () => {
    const stored = `  ${REPLY}\n`
    const input = { ...edit(stored, blocksOf(stored)), publishedText: stored }
    expect(previewPublishedDetailEdit(input)).toMatchObject({
      status: 'ready',
      unchanged: true,
      resultText: REPLY,
    })
    expect(
      commitPublishedDetailEdit({ ...input, removals: [], reviewedResult: REPLY }),
    ).toMatchObject({ status: 'commit', unchanged: true, blocks: blocksOf(REPLY) })
  })

  it('reports an unchanged reply without republication', () => {
    const blocks = blocksOf(REPLY)
    expect(previewPublishedDetailEdit(edit(REPLY, blocks))).toMatchObject({
      status: 'ready',
      unchanged: true,
      groups: [],
      removalBlockIds: [],
    })
    expect(
      commitPublishedDetailEdit({
        ...edit(REPLY, blocks),
        removals: [],
        reviewedResult: REPLY,
      }),
    ).toEqual({ status: 'commit', text: REPLY, unchanged: true, manual: false, blocks })
  })

  it('removes every copy of a duplicated part once', () => {
    const edited = `${REPLY}\n${SIGNER}`
    const preview = previewPublishedDetailEdit(edit(edited))
    expect(preview).toMatchObject({
      status: 'ready',
      resultText: `${BODY}\n\nWrite to ${CONTACT} any time.`,
    })
  })

  it.each([
    [
      'ambiguous text needing cleanup',
      REPLY.replace('General Manager', 'see you soon'),
      'cleanup_required',
    ],
    ['an empty result', SIGNER.replace(', General Manager', ''), 'empty_result'],
  ] as const)('blocks %s', (_name, edited, reason) => {
    expect(previewPublishedDetailEdit(edit(edited))).toMatchObject({
      status: 'blocked',
      reason,
    })
    expect(
      commitPublishedDetailEdit({
        ...edit(edited),
        removals: [SIGNER_BLOCK, CONTACT_BLOCK],
        reviewedResult: '',
      }),
    ).toEqual({ status: 'refused', reason })
  })

  it('refuses missing or extra removals and a different final text', () => {
    const edited = REPLY.replace(SIGNER, 'Maya')
    const expected = edited.replace('\n\nMaya', '')
    const confirm = (removals: string[], reviewedResult = expected) =>
      commitPublishedDetailEdit({ ...edit(edited), removals, reviewedResult })
    expect(confirm([])).toEqual({ status: 'refused', reason: 'decisions_changed' })
    expect(confirm([SIGNER_BLOCK, CONTACT_BLOCK])).toEqual({
      status: 'refused',
      reason: 'decisions_changed',
    })
    expect(confirm([SIGNER_BLOCK, SIGNER_BLOCK])).toEqual({
      status: 'refused',
      reason: 'decisions_changed',
    })
    expect(confirm([SIGNER_BLOCK], edited)).toEqual({
      status: 'refused',
      reason: 'result_changed',
    })
    expect(confirm([SIGNER_BLOCK])).toMatchObject({ status: 'commit' })
  })
})

describe('scrubDetailBlockReferences', () => {
  it('drops an erased reference but keeps a remove-only warning on the surviving text', () => {
    const blocks = scrubDetailBlockReferences(
      blocksOf(REPLY),
      (reference) => reference.entryId === signerSource.entryId,
    )
    expect(byId(blocks, SIGNER_BLOCK)).toMatchObject({
      source: null,
      state: 'needs_review',
      ranges: [rangeOf(REPLY, SIGNER)],
    })
    expect(byId(blocks, CONTACT_BLOCK)).toEqual(attached(REPLY, 'contact'))
    const [group] = projectDetailWarnings({
      text: REPLY,
      blocks,
      mode: 'draft',
      ...english(),
    })
    expect(group!.parts[0]).toMatchObject({
      reasons: ['edited', 'reference_erased'],
      actions: ['remove'],
    })
    expect(replyDetailBlocksSchema.safeParse(blocks).success).toBe(true)
  })
})

describe('replyDetailBlocksSchema', () => {
  const block = attached(REPLY)
  it.each([
    [
      'an attached block with two ranges',
      [
        {
          ...block,
          ranges: [
            { start: 0, end: 1 },
            { start: 3, end: 4 },
          ],
        },
      ],
    ],
    [
      'unsorted ranges',
      [
        {
          ...block,
          state: 'needs_review',
          ranges: [
            { start: 5, end: 6 },
            { start: 0, end: 1 },
          ],
        },
      ],
    ],
    ['an empty range', [{ ...block, ranges: [{ start: 2, end: 2 }] }]],
    [
      'a form key for another language',
      [{ ...block, attachedLanguageTag: 'bg-Cyrl', source: contactSource }],
    ],
    ['an attached block without a source', [{ ...block, source: null }]],
    ['an unsupported tag', [{ ...block, attachedLanguageTag: 'en' }]],
    ['repeated IDs', [block, { ...block, kind: 'contact' }]],
    ['too many blocks', Array.from({ length: 5 }, () => block)],
    ['an unknown field', [{ ...block, value: SIGNER }]],
  ])('rejects %s', (_name, value) => {
    expect(replyDetailBlocksSchema.safeParse(value).success).toBe(false)
  })
})
