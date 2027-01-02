import { matchesExpectedReply } from '#/shared/reply/reply-revision'
import { replyCommentProblem } from '#/shared/google-provider-control/reply-comment'
import type {
  ListReplyTemplatesInput,
  ReplyTemplateLanguageTarget,
  ReplyTemplateListResultDto,
  ReplyTemplatePreviewDto,
} from '../../../library/contracts'
import type { ReplyEditorDetails } from '../../reply-editor-inputs.contracts'
import type { DraftActivityEntry } from './draft-activity'
import type { ReviewedBase } from './reviewed-acknowledgement'
import type { EditorState, ReviewedDraftEditor } from './reviewed-draft-editor'
import type { ReviewedEditorActions } from './reviewed-editor-actions'
import { pairFor, screenChanged } from './reviewed-screen'

/** The editor and server calls the template menu may use. It reads and loads;
 * it never saves words of its own. */
export type LibraryDeps = Readonly<{
  editor: Pick<ReviewedDraftEditor, 'read' | 'flush' | 'load' | 'activity'>
  actions: Pick<ReviewedEditorActions, 'list'>
  /** Supersede an AI preview before the template preview starts. */
  onStart: () => void
  /** The load was acknowledged: give the field its focus back. */
  onLoaded: () => void
}>

/** One reviewed wording, frozen with everything its load must still match. */
export type LibraryPreview = Readonly<{
  value: ReplyTemplatePreviewDto
  title: string
  target: ReplyTemplateLanguageTarget
  opened: ReviewedBase
  text: string
  inputVersion: string
  excluded: readonly string[]
}>

export type LibraryPhase =
  | Readonly<{ kind: 'idle' }>
  | Readonly<{
      kind: 'previewing'
      templateId: string
      target: ReplyTemplateLanguageTarget
    }>
  | Readonly<{
      kind: 'confirm'
      preview: LibraryPreview
      /** Another wording is being read; the shown one cannot be loaded meanwhile. */
      refreshing: boolean
      noMore: boolean
    }>
  | Readonly<{ kind: 'loading'; preview: LibraryPreview }>

type ListEntry = Readonly<{
  reviewId: string
  replyInputVersion: string
  targetKind: ReplyTemplateLanguageTarget['kind']
  value: ReplyTemplateListResultDto
}>

export type LibraryView = Readonly<{
  list: ListEntry | null
  listing: boolean
  phase: LibraryPhase
  /** The last step or outcome, announced; the menu decides which are in view. */
  status: string | null
  /** What stopped the last attempt, shown until the next one. */
  problem: string | null
}>

export const LIBRARY_WORDS = {
  listing: 'Loading property templates…',
  listFailed: 'Templates could not be loaded. Try again.',
  refreshList: 'Refresh the template list to review this wording.',
  previewing: 'Loading template…',
  saveFirst: 'Save or finish your draft before choosing a template.',
  templateChanged: 'The template changed. Review it again.',
  previewFailed: 'The preview is unavailable. Check the latest templates.',
  replyChanged: 'The reply changed. Choose the template again.',
  noMore: 'No other wording is available for this template.',
  notLoaded: 'The template was not loaded. Check the reply before choosing again.',
  loaded: (title: string) => `Template loaded: ${title}`,
} as const

const INPUT_VERSION = /^[0-9a-f]{64}$/u
const IDLE: LibraryPhase = { kind: 'idle' }

/** A choice may start from a saved draft, or replace review-only words without
 * saving them. Anything else must be resolved in the editor first. */
function startable(state: EditorState) {
  return (
    state.busy === null &&
    (state.problem === null ||
      state.problem === 'submit' ||
      state.problem === 'preview' ||
      state.problem === 'review_only')
  )
}

/** A preview stays loadable only while the editor still shows its frozen base,
 * target and words. */
function previewHolds(
  preview: LibraryPreview,
  state: EditorState,
  target: ReplyTemplateLanguageTarget | null,
): boolean {
  return (
    target?.kind === preview.target.kind &&
    startable(state) &&
    state.text === preview.text &&
    screenChanged(preview.opened.screen, state.base.screen) === null &&
    matchesExpectedReply(state.base.reply, preview.value.expectedReply)
  )
}

/** The list the menu may show for this screen and target, or `null`. */
export function libraryListFor(
  view: LibraryView,
  screen: ReplyEditorDetails,
  target: ReplyTemplateLanguageTarget | null,
): ReplyTemplateListResultDto | null {
  const entry = view.list
  return entry &&
    target?.kind === entry.targetKind &&
    entry.reviewId === screen.reviewId &&
    entry.replyInputVersion === screen.replyInputVersion
    ? entry.value
    : null
}

function listRequest(
  screen: ReplyEditorDetails,
  target: ReplyTemplateLanguageTarget,
): ListReplyTemplatesInput {
  return {
    reviewId: screen.reviewId,
    replyInputVersion: screen.replyInputVersion,
    targetLanguage: target,
  }
}

function previewRequest(
  frozen: Omit<LibraryPreview, 'value' | 'title'>,
  templateId: string,
): ListReplyTemplatesInput {
  const { screen, reply } = frozen.opened
  return {
    ...listRequest(screen, frozen.target),
    kind: 'preview_library',
    templateId,
    expectedReply: reply && pairFor(reply),
    inputVersion: frozen.inputVersion,
    ...(frozen.excluded.length ? { excludeWordingKeys: frozen.excluded } : {}),
  }
}

function readList(answer: unknown): ReplyTemplateListResultDto | null {
  if (!answer || typeof answer !== 'object' || 'kind' in answer) return null
  const list = answer as ReplyTemplateListResultDto
  if (!Array.isArray(list.groups)) return null
  return { ...list, recommendedTemplateId: null, recommendedReason: null }
}

function titleIn(list: ReplyTemplateListResultDto, templateId: string) {
  return list.groups
    .flatMap((group) => group.templates)
    .find((template) => template.id === templateId)?.title
}

function acceptedPreview(
  answer: unknown,
  frozen: Omit<LibraryPreview, 'value' | 'title'>,
  templateId: string,
): ReplyTemplatePreviewDto | null {
  if (!answer || typeof answer !== 'object' || !('kind' in answer)) return null
  const value = answer as ReplyTemplatePreviewDto
  return value.kind === 'preview_library' &&
    value.ref === templateId &&
    value.reviewed?.inputVersion === frozen.inputVersion &&
    typeof value.text === 'string' &&
    value.text.trim() !== '' &&
    replyCommentProblem(value.text.trim()) === null &&
    !!value.languageTag &&
    !!value.choiceId &&
    !!value.reviewed.wordingKey &&
    matchesExpectedReply(frozen.opened.reply, value.expectedReply)
    ? value
    : null
}

/**
 * The reviewed template menu's session. Opening the menu and choosing a
 * template are reads; only an explicit confirmation of the shown wording calls
 * `editor.load`, once. Every request carries a sequence number: a target
 * change, a new base, typing or closing supersedes it, and its late answer is
 * dropped. A failed load is never replayed and leaves recovery to the editor.
 */
export function createReviewedLibrary(initial: LibraryDeps) {
  let latest = initial
  const deps = () => latest
  let view: LibraryView = {
    list: null,
    listing: false,
    phase: IDLE,
    status: null,
    problem: null,
  }
  const activity = initial.editor.activity
  let pending: DraftActivityEntry | undefined
  function endPreview(result: 'unavailable' | 'cancelled' | 'shown') {
    if (!pending) return
    if (result === 'shown') activity.showLibrary(pending)
    else activity.finish(pending, result)
    pending = undefined
  }
  let sequence = 0
  let listSequence = 0
  let retired = false
  const listeners = new Set<() => void>()
  function publish(change: Partial<LibraryView>) {
    if (retired) return
    view = { ...view, ...change }
    for (const listener of listeners) listener()
  }
  const stop = (problem: string) => {
    sequence++
    endPreview(problem === LIBRARY_WORDS.replyChanged ? 'cancelled' : 'unavailable')
    activity.closeLibrary('superseded')
    publish({ phase: IDLE, problem, status: problem })
  }
  const live = (token: number) => !retired && token === sequence

  async function openMenu(target: ReplyTemplateLanguageTarget | null) {
    if (retired || !target) return
    const token = ++listSequence
    const { screen } = deps().editor.read().base
    publish({ listing: true, list: null, problem: null, status: LIBRARY_WORDS.listing })
    try {
      const value = readList(await deps().actions.list(listRequest(screen, target)))
      if (retired || token !== listSequence) return
      if (!value) throw Error('not a list')
      const { reviewId, replyInputVersion } = screen
      publish({
        listing: false,
        status: null,
        list: { reviewId, replyInputVersion, targetKind: target.kind, value },
      })
    } catch {
      if (!retired && token === listSequence)
        publish({
          listing: false,
          problem: LIBRARY_WORDS.listFailed,
          status: LIBRARY_WORDS.listFailed,
        })
    }
  }

  /** Read one wording for the frozen base and show it, or say why not. */
  async function read(
    token: number,
    frozen: Omit<LibraryPreview, 'value' | 'title'>,
    templateId: string,
    title: string,
  ): Promise<LibraryPreview | null> {
    const answer = await deps().actions.list(previewRequest(frozen, templateId))
    if (!live(token)) return null
    const value = acceptedPreview(answer, frozen, templateId)
    const state = deps().editor.read()
    if (!value) {
      stop(LIBRARY_WORDS.templateChanged)
      return null
    }
    const preview = { ...frozen, value, title }
    if (!previewHolds(preview, state, frozen.target)) {
      stop(LIBRARY_WORDS.replyChanged)
      return null
    }
    return preview
  }

  async function choose(
    templateId: string,
    title: string,
    target: ReplyTemplateLanguageTarget | null,
  ) {
    if (retired || view.phase.kind !== 'idle' || !target) return
    const { editor } = deps()
    const list = libraryListFor(view, editor.read().base.screen, target)
    const inputVersion = list?.inputVersion
    if (
      !list ||
      !inputVersion ||
      !INPUT_VERSION.test(inputVersion) ||
      !titleIn(list, templateId)
    ) {
      stop(LIBRARY_WORDS.refreshList)
      return
    }
    const token = ++sequence
    publish({
      phase: { kind: 'previewing', templateId, target },
      problem: null,
      status: LIBRARY_WORDS.previewing,
    })
    pending = activity.beginLibrary()
    deps().onStart()
    let ready = false
    try {
      const before = editor.read()
      const flushed = before.problem === 'review_only' || (await editor.flush())
      if (!live(token)) return
      const state = editor.read()
      if (
        !flushed ||
        !startable(state) ||
        (state.dirty && state.problem !== 'review_only')
      ) {
        stop(LIBRARY_WORDS.saveFirst)
        return
      }
      ready = true
      const frozen = {
        target,
        opened: state.base,
        text: state.text,
        inputVersion,
        excluded: [],
      }
      const preview = await read(token, frozen, templateId, title)
      if (!preview) return
      endPreview('shown')
      publish({
        phase: { kind: 'confirm', preview, refreshing: false, noMore: false },
        status: null,
      })
    } catch {
      if (live(token)) stop(ready ? LIBRARY_WORDS.previewFailed : LIBRARY_WORDS.saveFirst)
    }
  }

  async function another() {
    const { phase } = view
    if (retired || phase.kind !== 'confirm' || phase.refreshing || phase.noMore) return
    const shown = phase.preview
    if (!shown.value.hasAlternativeWording) return
    const token = ++sequence
    pending = activity.beginLibrary()
    publish({ phase: { ...phase, refreshing: true }, problem: null, status: null })
    const excluded = [...shown.excluded, shown.value.reviewed.wordingKey]
    const exhausted = () => {
      endPreview('unavailable')
      publish({
        phase: { kind: 'confirm', preview: shown, refreshing: false, noMore: true },
        status: LIBRARY_WORDS.noMore,
      })
    }
    try {
      const { value: _old, title, ...frozen } = shown
      const answer = await deps().actions.list(
        previewRequest({ ...frozen, excluded }, shown.value.ref),
      )
      if (!live(token)) return
      const value = acceptedPreview(answer, { ...frozen, excluded }, shown.value.ref)
      if (!value || excluded.includes(value.reviewed.wordingKey)) {
        exhausted()
        return
      }
      const preview = { ...frozen, excluded, value, title }
      if (!previewHolds(preview, deps().editor.read(), frozen.target)) {
        stop(LIBRARY_WORDS.replyChanged)
        return
      }
      endPreview('shown')
      publish({ phase: { kind: 'confirm', preview, refreshing: false, noMore: false } })
    } catch {
      if (live(token)) exhausted()
    }
  }

  async function confirm() {
    const { phase } = view
    if (retired || phase.kind !== 'confirm' || phase.refreshing) return
    const { preview } = phase
    const { editor } = deps()
    if (!previewHolds(preview, editor.read(), preview.target)) {
      stop(LIBRARY_WORDS.replyChanged)
      return
    }
    const token = ++sequence
    publish({ phase: { kind: 'loading', preview }, problem: null, status: null })
    const { value, target, title, opened, excluded } = preview
    const loaded = await editor
      .load(value, target, title, opened, excluded.length ? excluded : undefined)
      .catch(() => false)
    if (!live(token)) return
    if (!loaded) {
      stop(LIBRARY_WORDS.notLoaded)
      return
    }
    activity.closeLibrary('loaded')
    const status = LIBRARY_WORDS.loaded(preview.title)
    publish({ phase: IDLE, status, problem: null })
    deps().onLoaded()
  }

  return {
    read: () => view,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    openMenu,
    choose,
    another,
    confirm,
    /** Close without writing. A running load cannot be cancelled. */
    cancel() {
      if (retired || view.phase.kind === 'loading' || view.phase.kind === 'idle') return
      sequence++
      endPreview('cancelled')
      activity.closeLibrary('dismissed')
      publish({ phase: IDLE, status: null })
    },
    /** Supersede a preview the editor or target no longer matches. */
    observe(state: EditorState, target: ReplyTemplateLanguageTarget | null) {
      const { phase } = view
      if (phase.kind === 'confirm' && !previewHolds(phase.preview, state, target))
        stop(LIBRARY_WORDS.replyChanged)
      else if (phase.kind === 'previewing' && target?.kind !== phase.target.kind)
        stop(LIBRARY_WORDS.replyChanged)
    },
    /** Drop every request in flight. Listeners stay with their own unsubscribe. */
    dispose() {
      endPreview('cancelled')
      activity.closeLibrary('superseded')
      sequence++
      listSequence++
      retired = true
      view = { ...view, phase: IDLE, listing: false }
    },
    /** A remounted menu (React StrictMode) starts again from a closed state. */
    /** Later steps use the newest editor callbacks. */
    update(next: LibraryDeps) {
      latest = next
    },
    resume() {
      retired = false
    },
  }
}

export type ReviewedLibrary = ReturnType<typeof createReviewedLibrary>
