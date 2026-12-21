import { describe, expect, it, vi } from 'vitest'
import type {
  ListReplyTemplatesInput,
  ReplyTemplateListResultDto,
  ReplyTemplatePreviewDto,
} from '../../../library/contracts'
import type { EditorState } from './reviewed-draft-editor'
import type { ReviewedBase } from './reviewed-acknowledgement'
import { editorRead, pair, savedReply, scope } from './reviewed-editor-fixtures'
import {
  createReviewedLibrary,
  libraryListFor,
  type LibraryDeps,
} from './reviewed-library-session'

import { createDraftActivity } from './draft-activity'

const VERSION = 'c'.repeat(64)
const REF = 'builtin:MIXED_REVIEW'
const TARGET = { kind: 'review_language' } as const
const reply = savedReply()
const base: ReviewedBase = { screen: editorRead(reply), reply }

function stateOf(changes: Partial<EditorState> = {}): EditorState {
  return {
    base,
    text: reply.text,
    dirty: false,
    busy: null,
    problem: null,
    canUndo: false,
    ...changes,
  }
}

const LIST: ReplyTemplateListResultDto = {
  inputVersion: VERSION,
  groups: [{ languageGroup: 'en-Latn', templates: [{ id: REF, title: 'Mixed review' }] }],
  recommendedTemplateId: REF,
  recommendedReason: 'Cached recommendation',
}

function previewOf(
  changes: Partial<ReplyTemplatePreviewDto> = {},
): ReplyTemplatePreviewDto {
  return {
    kind: 'preview_library',
    choiceId: 'choice-1',
    templateRevision: 3,
    ref: REF,
    text: 'Thank you for telling us about breakfast.',
    languageTag: 'en-Latn',
    expectedReply: pair,
    bodyOnly: true,
    unfinished: [],
    hasAlternativeWording: true,
    reviewed: {
      inputVersion: VERSION,
      confirmation: `v1.${'1'.repeat(13)}.${'a'.repeat(64)}`,
      wordingKey: 'w1',
    },
    ...changes,
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

function setup(
  options: {
    state?: EditorState
    previews?: ReplyTemplatePreviewDto[]
    flush?: () => Promise<boolean>
    load?: () => Promise<boolean>
  } = {},
) {
  let state = options.state ?? stateOf()
  const previews = [...(options.previews ?? [previewOf()])]
  const list = vi.fn(async (input: ListReplyTemplatesInput) => {
    if ('kind' in input) {
      const next = previews.shift()
      if (!next) throw Error('no preview')
      return next
    }
    return LIST
  })
  const flush = vi.fn(options.flush ?? (async () => true))
  const load = vi.fn(options.load ?? (async () => true))
  const onStart = vi.fn()
  const onLoaded = vi.fn()
  const activity = createDraftActivity()
  const deps: LibraryDeps = {
    editor: { read: () => state, flush, load, activity },
    actions: { list },
    onStart,
    onLoaded,
  }
  const library = createReviewedLibrary(deps)
  return {
    activity,
    library,
    list,
    flush,
    load,
    onStart,
    onLoaded,
    setState(next: EditorState) {
      state = next
    },
  }
}

async function ready(t: ReturnType<typeof setup>) {
  await t.library.openMenu(TARGET)
  await t.library.choose(REF, 'Mixed review', TARGET)
  return t.library.read()
}

describe('reviewed library list', () => {
  it('reads with the exact screen UUID and drops cached recommendations', async () => {
    const t = setup()
    await t.library.openMenu(TARGET)
    expect(t.list).toHaveBeenCalledWith({
      reviewId: scope.reviewId,
      replyInputVersion: scope.replyInputVersion,
      targetLanguage: TARGET,
    })
    const shown = libraryListFor(t.library.read(), base.screen, TARGET)
    expect(shown?.recommendedTemplateId).toBeNull()
    expect(shown?.recommendedReason).toBeNull()
    expect(shown?.groups[0]?.templates).toEqual([{ id: REF, title: 'Mixed review' }])
  })

  it('hides a list read for another target or another guest input', async () => {
    const t = setup()
    await t.library.openMenu(TARGET)
    const view = t.library.read()
    expect(libraryListFor(view, base.screen, { kind: 'property_default' })).toBeNull()
    const changed = editorRead(reply, {
      replyInputVersion: 'b5358209-41e1-4554-bbc7-fb7d88e0c511',
    })
    expect(libraryListFor(view, changed, TARGET)).toBeNull()
  })

  it('refuses a preview-shaped answer to a list read', async () => {
    const t = setup()
    t.list.mockResolvedValueOnce(previewOf())
    await t.library.openMenu(TARGET)
    expect(libraryListFor(t.library.read(), base.screen, TARGET)).toBeNull()
    expect(t.library.read().problem).toMatch(/could not be loaded/u)
  })

  it('ignores a superseded list answer', async () => {
    const t = setup()
    const late = deferred<ReplyTemplateListResultDto>()
    t.list.mockReturnValueOnce(late.promise)
    const first = t.library.openMenu({ kind: 'property_default' })
    await t.library.openMenu(TARGET)
    late.resolve({ ...LIST, groups: [] })
    await first
    expect(libraryListFor(t.library.read(), base.screen, TARGET)?.groups).toHaveLength(1)
  })
})

describe('reviewed library preview', () => {
  it('flushes, freezes the base and previews the exact request without writing', async () => {
    const t = setup()
    const view = await ready(t)
    expect(t.activity.history()).toMatchObject([
      { route: 'library_load', shown: true, outcome: 'delivered_local', adopted: false },
    ])
    expect(t.onStart).toHaveBeenCalledOnce()
    expect(t.flush).toHaveBeenCalledOnce()
    expect(t.list).toHaveBeenLastCalledWith({
      kind: 'preview_library',
      reviewId: scope.reviewId,
      replyInputVersion: scope.replyInputVersion,
      targetLanguage: TARGET,
      templateId: REF,
      expectedReply: pair,
      inputVersion: VERSION,
    })
    expect(view.phase.kind).toBe('confirm')
    expect(t.load).not.toHaveBeenCalled()
  })

  it('previews a fresh replacement for review-only words without saving them', async () => {
    const t = setup({
      state: stateOf({ problem: 'review_only', text: 'Held words', dirty: true }),
    })
    const view = await ready(t)
    expect(t.flush).not.toHaveBeenCalled()
    expect(view.phase.kind).toBe('confirm')
  })

  it('stops when the earlier draft cannot be saved first', async () => {
    const t = setup({ flush: async () => false })
    const view = await ready(t)
    expect(view.phase.kind).toBe('idle')
    expect(view.problem).toMatch(/Save or finish your draft/u)
    expect(t.list).toHaveBeenCalledOnce()
  })

  it('refuses a template that is not in the list just read', async () => {
    const t = setup()
    await t.library.openMenu(TARGET)
    await t.library.choose('builtin:OTHER', 'Other', TARGET)
    expect(t.flush).not.toHaveBeenCalled()
    expect(t.library.read().problem).toMatch(/Refresh the template list/u)
  })

  it.each([
    ['another template', previewOf({ ref: 'builtin:OTHER' })],
    ['another base', previewOf({ expectedReply: { ...pair, stateRevision: 8 } })],
    [
      'another input version',
      previewOf({
        reviewed: { ...previewOf().reviewed, inputVersion: 'd'.repeat(64) },
      }),
    ],
    ['no language', previewOf({ languageTag: '' })],
    ['empty words', previewOf({ text: '   ' })],
  ])('refuses a preview for %s', async (_name, preview) => {
    const t = setup({ previews: [preview] })
    const view = await ready(t)
    expect(view.phase.kind).toBe('idle')
    expect(view.problem).toMatch(/changed/u)
  })

  it('drops a preview answer that arrives after the manager closed it', async () => {
    const t = setup()
    await t.library.openMenu(TARGET)
    const late = deferred<ReplyTemplatePreviewDto>()
    t.list.mockReturnValueOnce(late.promise)
    const choosing = t.library.choose(REF, 'Mixed review', TARGET)
    await Promise.resolve()
    t.library.cancel()
    late.resolve(previewOf())
    await choosing
    expect(t.activity.history()).toMatchObject([
      { route: 'library_load', shown: false, outcome: 'cancelled' },
    ])
    expect(t.library.read().phase.kind).toBe('idle')
  })

  it('ignores a second choice while one preview is out', async () => {
    const t = setup()
    await t.library.openMenu(TARGET)
    const late = deferred<ReplyTemplatePreviewDto>()
    t.list.mockReturnValueOnce(late.promise)
    const first = t.library.choose(REF, 'Mixed review', TARGET)
    await t.library.choose(REF, 'Mixed review', TARGET)
    late.resolve(previewOf())
    await first
    expect(t.flush).toHaveBeenCalledOnce()
    expect(t.onStart).toHaveBeenCalledOnce()
  })
})

describe('reviewed library invalidation', () => {
  it.each([
    ['typing', stateOf({ text: 'New words', dirty: true })],
    [
      'a new base',
      stateOf({
        base: {
          screen: editorRead(savedReply({ stateRevision: 8 })),
          reply: savedReply({ stateRevision: 8 }),
        },
      }),
    ],
    ['a running write', stateOf({ busy: 'save' })],
    ['a lost acknowledgement', stateOf({ problem: 'retry' })],
  ])('clears a shown preview after %s', async (_name, next) => {
    const t = setup()
    await ready(t)
    t.setState(next)
    t.library.observe(next, TARGET)
    expect(t.library.read().phase.kind).toBe('idle')
    expect(t.library.read().problem).toMatch(/Choose the template again/u)
  })

  it('clears a shown preview when the target changes', async () => {
    const t = setup()
    await ready(t)
    t.library.observe(stateOf(), { kind: 'property_default' })
    expect(t.library.read().phase.kind).toBe('idle')
  })

  it('keeps a preview while nothing changed', async () => {
    const t = setup()
    await ready(t)
    t.library.observe(stateOf(), TARGET)
    expect(t.library.read().phase.kind).toBe('confirm')
  })

  it('refuses to confirm a preview the editor no longer matches', async () => {
    const t = setup()
    await ready(t)
    t.setState(stateOf({ text: 'Typed meanwhile', dirty: true }))
    await t.library.confirm()
    expect(t.load).not.toHaveBeenCalled()
    expect(t.library.read().phase.kind).toBe('idle')
  })
})

describe('reviewed library another wording', () => {
  it('excludes every wording already shown and keeps the frozen base', async () => {
    const second = previewOf({
      reviewed: { ...previewOf().reviewed, wordingKey: 'w2' },
      text: 'Thanks for the breakfast note.',
    })
    const third = previewOf({
      reviewed: { ...previewOf().reviewed, wordingKey: 'w3' },
      text: 'We appreciate the breakfast feedback.',
    })
    const t = setup({ previews: [previewOf(), second, third] })
    await ready(t)
    await t.library.another()
    expect(t.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ excludeWordingKeys: ['w1'], expectedReply: pair }),
    )
    await t.library.another()
    expect(t.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ excludeWordingKeys: ['w1', 'w2'] }),
    )
    const view = t.library.read()
    expect(view.phase.kind === 'confirm' && view.phase.preview.value.text).toBe(
      third.text,
    )
    expect(t.flush).toHaveBeenCalledOnce()
    expect(t.onStart).toHaveBeenCalledOnce()
  })

  it('keeps the shown wording when the answer repeats an excluded one', async () => {
    const t = setup({ previews: [previewOf(), previewOf()] })
    await ready(t)
    await t.library.another()
    const view = t.library.read()
    expect(view.phase.kind).toBe('confirm')
    expect(view.phase.kind === 'confirm' && view.phase.noMore).toBe(true)
    expect(view.status).toMatch(/No other wording/u)
  })

  it('keeps the shown wording when the alternative read fails', async () => {
    const t = setup({ previews: [previewOf()] })
    await ready(t)
    await t.library.another()
    const view = t.library.read()
    expect(
      view.phase.kind === 'confirm' && view.phase.preview.value.reviewed.wordingKey,
    ).toBe('w1')
    expect(view.phase.kind === 'confirm' && view.phase.noMore).toBe(true)
  })

  it('offers nothing when the preview has no alternative', async () => {
    const t = setup({ previews: [previewOf({ hasAlternativeWording: false })] })
    await ready(t)
    await t.library.another()
    expect(t.list).toHaveBeenCalledTimes(2)
  })

  it('loads the alternative with its own exclusions', async () => {
    const second = previewOf({ reviewed: { ...previewOf().reviewed, wordingKey: 'w2' } })
    const t = setup({ previews: [previewOf(), second] })
    await ready(t)
    await t.library.another()
    await t.library.confirm()
    expect(t.load).toHaveBeenCalledWith(second, TARGET, 'Mixed review', base, ['w1'])
  })
})

describe('reviewed library load', () => {
  it('loads once on an explicit confirmation and hands focus back', async () => {
    const t = setup()
    await ready(t)
    await t.library.confirm()
    expect(t.load).toHaveBeenCalledOnce()
    expect(t.load).toHaveBeenCalledWith(
      previewOf(),
      TARGET,
      'Mixed review',
      base,
      undefined,
    )
    expect(t.onLoaded).toHaveBeenCalledOnce()
    expect(t.library.read().phase.kind).toBe('idle')
    expect(t.library.read().status).toBe('Template loaded: Mixed review')
  })

  it('never writes on opening, choosing or cancelling', async () => {
    const t = setup()
    await ready(t)
    t.library.cancel()
    expect(t.load).not.toHaveBeenCalled()
    expect(t.library.read().phase.kind).toBe('idle')
  })

  it('sends one load for a double confirmation', async () => {
    const pending = deferred<boolean>()
    const t = setup({ load: () => pending.promise })
    await ready(t)
    const first = t.library.confirm()
    await t.library.confirm()
    pending.resolve(true)
    await first
    expect(t.load).toHaveBeenCalledOnce()
  })

  it('does not invalidate its own load while it runs', async () => {
    const pending = deferred<boolean>()
    const t = setup({ load: () => pending.promise })
    await ready(t)
    const running = t.library.confirm()
    t.library.observe(stateOf({ busy: 'load' }), TARGET)
    t.library.cancel()
    pending.resolve(true)
    await running
    expect(t.onLoaded).toHaveBeenCalledOnce()
  })

  it.each([
    ['a refusal', async () => false],
    ['a thrown error', async () => Promise.reject(Error('lost'))],
  ])('never replays after %s', async (_name, load) => {
    const t = setup({ load })
    await ready(t)
    await t.library.confirm()
    await t.library.confirm()
    expect(t.load).toHaveBeenCalledOnce()
    expect(t.onLoaded).not.toHaveBeenCalled()
    expect(t.library.read().phase.kind).toBe('idle')
    expect(t.library.read().problem).toMatch(/was not loaded/u)
  })

  it('stays quiet after disposal', async () => {
    const pending = deferred<boolean>()
    const t = setup({ load: () => pending.promise })
    await ready(t)
    const running = t.library.confirm()
    t.library.dispose()
    pending.resolve(true)
    await running
    expect(t.onLoaded).not.toHaveBeenCalled()
  })

  it('starts closed and live again when a remounted menu resumes', async () => {
    const t = setup()
    await ready(t)
    t.library.dispose()
    t.library.resume()
    expect(t.library.read().phase.kind).toBe('idle')
    await t.library.openMenu(TARGET)
    expect(libraryListFor(t.library.read(), base.screen, TARGET)).not.toBeNull()
  })
})

describe('reviewed library while the preview is read', () => {
  it('drops the preview when the target moves before it arrives', async () => {
    const t = setup()
    await t.library.openMenu(TARGET)
    const late = deferred<ReplyTemplatePreviewDto>()
    t.list.mockReturnValueOnce(late.promise)
    const choosing = t.library.choose(REF, 'Mixed review', TARGET)
    await Promise.resolve()
    t.library.observe(stateOf(), { kind: 'property_default' })
    late.resolve(previewOf())
    await choosing
    expect(t.activity.history()).toMatchObject([
      { route: 'library_load', shown: false, outcome: 'cancelled' },
    ])
    expect(t.library.read().phase.kind).toBe('idle')
    expect(t.library.read().problem).toMatch(/Choose the template again/u)
  })

  it('drops the preview when typing arrives while it is read', async () => {
    const t = setup()
    await t.library.openMenu(TARGET)
    const late = deferred<ReplyTemplatePreviewDto>()
    t.list.mockReturnValueOnce(late.promise)
    const choosing = t.library.choose(REF, 'Mixed review', TARGET)
    await Promise.resolve()
    t.setState(stateOf({ text: 'Typed meanwhile', dirty: true }))
    late.resolve(previewOf())
    await choosing
    expect(t.activity.history()).toMatchObject([
      { route: 'library_load', shown: false, outcome: 'cancelled' },
    ])
    expect(t.library.read().phase.kind).toBe('idle')
    expect(t.load).not.toHaveBeenCalled()
  })
})
