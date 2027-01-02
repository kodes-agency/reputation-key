import type { DraftPreview, DraftStart } from '#/shared/reply/draft-session'
import { matchesExpectedReply } from '#/shared/reply/reply-revision'
import { replyCommentProblem } from '#/shared/google-provider-control/reply-comment'
import type { ReplyDetailDecision } from '../../reply-detail.contracts'
import type { DetailRepairPreview } from './reply-detail-repair-model'
import type {
  ReplyTemplatePreviewDto,
  ReplyTemplateLanguageTarget,
} from '../../../library/contracts'
import {
  acknowledgeDraft,
  acknowledgeDetailChange,
  acknowledgeLibrary,
  baselineFor,
  fromDetail,
  mustReview,
  submissionFor,
  type DraftWrite,
  type ReviewedBase,
} from './reviewed-acknowledgement'
import { afterDraftChange, deliveryBase, pairFor, screenChanged } from './reviewed-screen'
import type { ReviewedEditorActions } from './reviewed-editor-actions'

import {
  finishDraftOnDeparture,
  possibleAcknowledgement,
  type PendingWrite as Pending,
  type SentWrite,
} from './reviewed-draft-departure'
import { createDraftActivity } from './draft-activity'

type Busy =
  | 'save'
  | 'adopt'
  | 'checking'
  | 'restore'
  | 'submit'
  | 'remove'
  | 'load'
  | 'repair'
  | null
type Problem =
  | 'retry'
  | 'guest'
  | 'reply'
  | 'review_only'
  | 'unavailable'
  | 'preview'
  | 'load'
  | 'submit'
  | 'access'
  | null
export type EditorState = Readonly<{
  base: ReviewedBase
  text: string
  dirty: boolean
  busy: Busy
  problem: Problem
  canUndo: boolean
}>
type Previous = Readonly<{
  prior: ReviewedBase
  receipt: string | null
  requestKey?: string
}>
const priorText = (base: ReviewedBase) => base.reply?.text ?? ''
const changed = (a: ReviewedBase, b: ReviewedBase) => screenChanged(a.screen, b.screen)
const sameWords = (one: string, two: string) => one.trim() === two.trim()
export function lostAccess(error: unknown) {
  if (!error || typeof error !== 'object') return false
  return (
    ('status' in error && (error.status === 401 || error.status === 403)) ||
    ('code' in error &&
      ['forbidden', 'scope_denied', 'unauthorized'].includes(String(error.code)))
  )
}
function usable(problem: Problem) {
  return problem === null || problem === 'submit' || problem === 'preview'
}

function mergeObservedReply(before: ReviewedBase, seen: ReviewedBase): ReviewedBase {
  const row = seen.reply
  const generation = row?.measurementGenerationId
  return {
    ...seen,
    ...(row && generation === undefined && before.reply
      ? {
          reply: {
            ...row,
            measurementGenerationId: before.reply.measurementGenerationId,
          },
        }
      : {}),
    baseline:
      generation === undefined
        ? before.baseline
        : baselineFor(generation, before.baseline),
    title: before.title,
  }
}

function isOtherReview(before: ReviewedBase, seen: ReviewedBase) {
  return (
    seen.screen.reviewId !== before.screen.reviewId ||
    seen.screen.propertyId !== before.screen.propertyId
  )
}

/** One live editing session owns the text, saved pair, pending command and
 * the one-step predecessor. No command reads its base from the query cache. */
export function createReviewedDraftEditor(
  initial: ReviewedBase,
  actions: () => ReviewedEditorActions,
) {
  const activity = createDraftActivity()
  let state: EditorState = {
    base: initial,
    text: priorText(initial),
    dirty: false,
    busy: null,
    problem: null,
    canUndo: false,
  }
  let epoch = 0
  let retired = false
  let edits = 0
  let retry: Pending | null = null
  let previous: Previous | null = null
  let sent: SentWrite | null = null
  let observed: ReviewedBase | null = null
  let choiceVersion = 0
  let held: string | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let writing: Promise<boolean> | null = null
  const listeners = new Set<() => void>()
  function publish(change: Partial<EditorState>) {
    if (retired) return
    state = { ...state, ...change, canUndo: !!previous }
    // Until a genuine replacement is acknowledged, undoing a keystroke
    // must not turn refused words into a manual draft.
    if (held !== null && usable(state.problem) && sameWords(state.text, held))
      state = { ...state, problem: 'review_only' }
    for (const listener of listeners) listener()
  }
  function forget() {
    activity.forget()
    choiceVersion++
    observed = null
    sent = null
    clearTimeout(timer)
    epoch++
    comparison = null
    previous = null
    held = null
    retry = null
  }
  function clear() {
    activity.clear()
    forget()
    const base = { reply: null, screen: afterDraftChange(state.base.screen, null) }
    publish({ text: '', dirty: false, busy: null, problem: 'access', base })
  }
  const live = (version: number) =>
    !retired && version === epoch && state.problem !== 'access'
  function pause(problem: Problem) {
    forget()
    publish({ busy: null, problem })
  }
  function onlyReview(text: string) {
    forget()
    held = text
    publish({
      text,
      dirty: !sameWords(text, priorText(state.base)),
      busy: null,
      problem: 'review_only',
    })
  }
  function observe(seen: ReviewedBase | null) {
    if (retired || state.problem === 'access') return
    const before = state.base
    const change = screenChanged(before.screen, seen?.screen ?? null)
    if (!seen || change === 'unavailable') {
      if (seen && isOtherReview(before, seen)) clear()
      else pause('unavailable')
      return
    }
    if (change === 'reply' || change === 'guest') {
      observeChangedInput(change, seen)
      return
    }
    if (
      priorText(before) !== priorText(seen) ||
      before.reply?.origin !== seen.reply?.origin
    ) {
      pause('reply')
      return
    }
    if (change === 'settings' && retry?.preview) pause('preview')
    publish({ base: mergeObservedReply(before, seen) })
  }
  function observeChangedInput(change: 'reply' | 'guest', seen: ReviewedBase) {
    // An adoption with a lost acknowledgement may have committed; only
    // its original credential can establish that outcome.
    if (change === 'reply' && retry?.preview && state.problem === 'retry') return
    if (change === 'reply' && sent && possibleAcknowledgement(sent, seen)) {
      observed = seen
      return
    }
    if (state.problem !== change) pause(change)
  }
  function installed(
    before: ReviewedBase,
    base: ReviewedBase,
    typing: number,
    transition = false,
    keepChoices = false,
  ) {
    if (!keepChoices) choiceVersion++
    const text = typing === edits ? priorText(base) : state.text
    retry = null
    if (transition) activity.forget()
    if (typing === edits || held === null || !sameWords(text, held)) held = null
    publish({
      base,
      text,
      dirty: !sameWords(text, priorText(base)),
      problem: null,
      busy: null,
    })
    actions().acknowledge(before.screen, base.reply, transition)
    if (state.dirty) schedule()
  }
  function failed(error: unknown, problem: Problem) {
    if (lostAccess(error)) clear()
    else publish({ problem, busy: null })
  }
  function schedule() {
    clearTimeout(timer)
    if (
      !state.busy &&
      state.dirty &&
      usable(state.problem) &&
      !replyCommentProblem(state.text.trim())
    )
      timer = setTimeout(() => {
        void flush()
      }, 700)
  }
  function type(text: string) {
    if (retired || state.problem === 'access') return
    edits++
    let problem = state.problem
    if (problem === 'review_only' || usable(problem)) problem = null
    publish({ text, dirty: !sameWords(text, priorText(state.base)), problem })
    schedule()
  }

  async function send(pending: Pending): Promise<boolean> {
    const { command, before, preview, typing } = pending
    const version = epoch
    clearTimeout(timer)
    publish({ busy: preview ? 'adopt' : 'save', problem: null })
    try {
      sent = { ...pending, result: actions().send(command) }
      const answer = await sent.result
      if (!live(version)) return false
      if (answer.status !== 'saved') mustReview()
      const next = acknowledgeDraft(before, command, answer, preview)
      if (answer.predecessor !== 'unchanged') {
        if (command.kind === 'accept_local' || command.kind === 'accept_provider')
          activity.adopted(command.requestKey)
        else activity.edited()
        previous = {
          prior: before,
          receipt: answer.restoreReceipt,
          ...(command.kind === 'accept_provider'
            ? { requestKey: command.requestKey }
            : {}),
        }
      }
      const earlier = observed
      observed = null
      sent = null
      if (earlier && screenChanged(next.screen, earlier.screen) === 'reply') {
        pause('reply')
        return false
      }
      installed(before, next, typing, false, command.kind === 'text')
      if (earlier) observe(earlier)
      return true
    } catch (error) {
      if (live(version)) {
        observed = null
        sent = null
        retry = pending
        failed(error, 'retry')
      }
      return false
    }
  }
  /** What has to come after a save waits for the one recorded here. */
  async function sendSave(pending: Pending): Promise<boolean> {
    const saved = send(pending)
    writing = saved
    try {
      return await saved
    } finally {
      if (writing === saved) writing = null
    }
  }
  async function flush(): Promise<boolean> {
    clearTimeout(timer)
    // More than one may wait, and the first to go on may save again.
    while (writing) if (!(await writing)) return false
    if (retired || state.busy || !usable(state.problem)) return false
    if (!state.dirty) return true
    const before = state.base
    const text = state.text.trim()
    if (replyCommentProblem(text)) return false
    const pending: Pending = {
      typing: edits,
      before,
      command: {
        ...deliveryBase(before.screen),
        kind: 'text',
        text,
        replyLanguageTag: before.reply?.replyLanguageTag ?? null,
      },
    }
    return sendSave(pending)
  }
  async function retrySave() {
    const heldCommand = retry
    if (!heldCommand || state.busy || retired || state.problem !== 'retry') return false
    return sendSave(heldCommand)
  }
  async function current(
    before: ReviewedBase,
    requiresGrant: boolean,
    version: number,
    problemOnChange: 'preview' | 'submit' = 'preview',
  ) {
    const detail = await actions().refresh()
    if (!live(version)) return false
    const fresh = fromDetail(detail)
    const problem = screenChanged(before.screen, fresh?.screen ?? null)
    observe(fresh)
    if (!live(version)) return false
    if (!fresh || problem || (requiresGrant && !detail.replyDraftingAvailable)) {
      publish({ problem: problemOnChange, busy: null })
      return false
    }
    return true
  }
  async function accept(
    request: DraftStart,
    preview: DraftPreview,
    beginSave?: () => boolean,
  ): Promise<boolean> {
    if (
      retired ||
      state.busy ||
      (state.dirty && state.problem !== 'review_only') ||
      !(usable(state.problem) || state.problem === 'review_only')
    )
      return false
    const { base: before } = state
    const { screen } = before
    const version = epoch
    const typing = edits
    const writer = preview.status === 'writer_preview'
    const needs =
      writer ||
      request.preparation === 'automatic' ||
      preview.reason === 'explicit_template'
    const valid = () =>
      request.reviewId === screen.reviewId &&
      request.propertyId === screen.propertyId &&
      matchesExpectedReply(before.reply, request.expectedReply) &&
      request.observedCycle === screen.observedCycle &&
      [request, preview].every(
        (item) =>
          item.replyInputVersion === screen.replyInputVersion &&
          item.profileVersion === screen.profileVersion &&
          item.voiceVersion === screen.voiceVersion &&
          item.catalogueVersion === screen.catalogueVersion,
      ) &&
      preview.expiresAt > Date.now()
    if (!valid()) return false
    clearTimeout(timer)
    publish({ busy: 'checking' })
    try {
      if (!(await current(before, needs, version))) return false
      if (
        typing !== edits ||
        !valid() ||
        changed(before, state.base) ||
        beginSave?.() === false
      ) {
        publish({ busy: null })
        schedule()
        return false
      }
      const command: DraftWrite = {
        ...deliveryBase(screen),
        kind: writer ? 'accept_provider' : 'accept_local',
        text: preview.text,
        credential: preview.credential,
        requestKey: request.requestKey,
      }
      return send({ before, command, preview, typing })
    } catch (error) {
      if (live(version)) failed(error, 'preview')
      return false
    }
  }

  async function submit() {
    // Words typed while the press waits for a save were not the ones it was for.
    const pressed = edits
    if (
      !(await flush()) ||
      pressed !== edits ||
      state.dirty ||
      !state.base.reply ||
      state.base.reply.warnings.length ||
      state.busy
    )
      return false
    const version = epoch,
      typing = edits,
      before = state.base
    clearTimeout(timer)
    publish({ busy: 'submit' })
    try {
      if (!(await current(before, false, version, 'submit'))) return false
      if (typing !== edits || state.dirty || changed(before, state.base)) {
        publish({ busy: null })
        schedule()
        return false
      }
      if (state.base.screen.action?.decision.kind !== 'submit') mustReview()
      const command = submissionFor(before)
      const submitted = activity.submitting()
      await actions().submit(command)
      submitted()
      if (live(version)) pause('unavailable')
      return true
    } catch (error) {
      if (live(version)) failed(error, 'submit')
      return false
    }
  }

  async function removeEntry(before: ReviewedBase, typing: number) {
    const version = epoch
    if (
      !before.reply ||
      before.reply.publicationCycle !== 0 ||
      before.reply.publicationState !== null
    )
      mustReview()
    await actions().remove(pairFor(before.reply))
    if (live(version))
      installed(
        before,
        { screen: afterDraftChange(before.screen, null), reply: null },
        typing,
        true,
      )
  }
  async function remove() {
    if (retired || state.busy || !state.base.reply || !usable(state.problem)) return
    forget()
    const version = epoch
    publish({ busy: 'remove' })
    try {
      await removeEntry(state.base, edits)
    } catch (error) {
      if (live(version)) failed(error, 'unavailable')
    }
  }
  async function undo() {
    // Undo is offered while a save runs, which it cannot take back half done.
    const pressed = edits
    while (writing) await writing
    // Words typed since the press are the newest wish: they stay.
    if (pressed !== edits) return
    if (retired || state.busy || !usable(state.problem)) return
    const entry = previous
    if (state.dirty) return undoTyping()
    const before = state.base
    const currentReply = before.reply
    if (!entry || !currentReply) return
    const { prior, receipt, requestKey } = entry
    const text = priorText(prior)
    const restored = activity.undo()
    forget()
    const version = epoch,
      typing = ++edits
    publish({ text, busy: 'restore' })
    if (requestKey) actions().measure({ version: 'v3', requestKey, event: 'undo' })
    try {
      await restoreUndo({
        before,
        currentReply,
        prior,
        receipt,
        text,
        typing,
        version,
        restored,
      })
    } catch (error) {
      if (!live(version)) return
      if (lostAccess(error)) clear()
      else onlyReview(typing === edits ? text : state.text)
    }
  }

  function undoTyping() {
    clearTimeout(timer)
    edits++
    publish({ text: priorText(state.base), dirty: false, problem: null })
  }

  async function restoreUndo({
    before,
    currentReply,
    prior,
    receipt,
    text,
    typing,
    version,
    restored,
  }: {
    before: ReviewedBase
    currentReply: NonNullable<ReviewedBase['reply']>
    prior: ReviewedBase
    receipt: string | null
    text: string
    typing: number
    version: number
    restored: () => void
  }) {
    if (!prior.reply) {
      await removeEntry(before, typing)
      if (live(version)) restored()
      return
    }
    if (!receipt || !receipt.startsWith('rv1.reply-restore-v1.')) return onlyReview(text)
    const command: DraftWrite = {
      kind: 'restore',
      ...deliveryBase(before.screen),
      expectedReply: pairFor(currentReply),
      text,
      receipt,
    }
    const answer = await actions().send(command)
    if (!live(version)) return
    if (answer.status !== 'saved') mustReview()
    const next = acknowledgeDraft(before, command, answer, undefined, prior)
    restored()
    installed(before, next, typing)
  }

  function canLoad(opened: ReviewedBase, preview: ReplyTemplatePreviewDto) {
    const reviewOnly = state.problem === 'review_only'
    return (
      !retired &&
      (!state.dirty || reviewOnly) &&
      !state.busy &&
      (usable(state.problem) || reviewOnly) &&
      !changed(opened, state.base) &&
      matchesExpectedReply(opened.reply, preview.expectedReply)
    )
  }

  async function recoverLoad(opened: ReviewedBase) {
    // The operation may have committed. Reread the predecessor before permitting another choice.
    pause('load')
    const check = epoch
    try {
      const latest = fromDetail(await actions().refresh())
      if (
        live(check) &&
        latest &&
        !changed(opened, latest) &&
        priorText(latest) === priorText(opened)
      ) {
        observe(latest)
        publish({ problem: 'preview' })
      }
    } catch (readError) {
      if (live(check) && lostAccess(readError)) clear()
    }
  }

  async function load(
    preview: ReplyTemplatePreviewDto,
    target: ReplyTemplateLanguageTarget,
    title: string | null,
    opened: ReviewedBase,
    excludeWordingKeys?: readonly string[],
  ) {
    if (!canLoad(opened, preview)) return false
    clearTimeout(timer)
    const version = epoch,
      typing = edits
    const { screen } = opened
    publish({ busy: 'load' })
    let sent = false
    try {
      if (!(await current(opened, false, version))) return false
      if (typing !== edits || changed(opened, state.base)) mustReview()
      sent = true
      const result = await actions().load({
        reviewId: screen.reviewId,
        replyInputVersion: screen.replyInputVersion,
        expectedReply: screen.expectedReply,
        templateId: preview.ref,
        targetLanguage: target,
        reviewed: preview.reviewed,
        ...(excludeWordingKeys?.length
          ? { excludeWordingKeys: [...excludeWordingKeys] }
          : {}),
      })
      if (!live(version)) return false
      const next = acknowledgeLibrary(opened, preview, result, title)
      const ack = result.acknowledgement!
      if (ack.predecessor !== 'unchanged') {
        activity.loaded()
        previous = { prior: opened, receipt: ack.restorationReceipt ?? null }
      }
      installed(opened, next, typing)
      return true
    } catch (error) {
      if (!live(version)) return false
      if (lostAccess(error)) {
        clear()
        return false
      }
      if (!sent) {
        failed(error, 'preview')
        schedule()
        return false
      }
      await recoverLoad(opened)
      return false
    }
  }

  type Group = ReplyDetailDecision[]
  let comparison: Readonly<{
    before: ReviewedBase
    preview: DetailRepairPreview
    decisions: Group
  }> | null = null
  async function previewRepair(decisions: Group) {
    comparison = null
    if (!(await flush()) || state.dirty || !state.base.reply) mustReview()
    const { base: before } = state
    const version = epoch
    const typing = edits
    const result = await actions().send({
      kind: 'preview_detail_change',
      ...deliveryBase(before.screen),
      expectedReply: pairFor(state.base.reply),
      decisions,
    })
    if (
      !live(version) ||
      typing !== edits ||
      changed(before, state.base) ||
      result.status !== 'detail_preview'
    )
      mustReview()
    comparison = { before, preview: result, decisions }
    return result
  }

  async function resolveRepair(decisions: Group, preview: DetailRepairPreview) {
    const checked = comparison
    if (
      !checked ||
      state.busy ||
      !usable(state.problem) ||
      state.dirty ||
      !state.base.reply ||
      changed(checked.before, state.base) ||
      JSON.stringify(decisions) !== JSON.stringify(checked.decisions) ||
      JSON.stringify(preview) !== JSON.stringify(checked.preview)
    )
      mustReview()
    const { before } = checked
    comparison = null
    const typing = edits,
      version = epoch
    const original = state.base.reply
    const command: DraftWrite = {
      kind: 'resolve_detail_change',
      ...deliveryBase(before.screen),
      expectedReply: pairFor(original),
      decisions,
      requestKey: crypto.randomUUID(),
      reviewedResult: preview.resultText,
      outcome: preview.outcome,
    }
    publish({ busy: 'repair' })
    try {
      const answer = await actions().send(command)
      if (!live(version)) mustReview()
      previous = null
      const repaired = acknowledgeDetailChange(before, command, answer)
      if (repaired.reply?.text !== original.text) activity.edited()
      installed(before, repaired, typing, command.outcome !== 'text')
    } catch (error) {
      if (live(version)) {
        // A missing response cannot authorize another removal, even when
        // a new row has exactly the same words.
        if (lostAccess(error)) clear()
        else {
          pause('unavailable')
          void actions()
            .refresh()
            .catch(() => undefined)
        }
      }
      throw error
    }
  }

  async function reviewLatest(
    keepText: boolean,
    displayed: ReviewedBase['screen'] | null,
  ) {
    if (retired || state.busy || state.problem === 'access') return
    const version = epoch
    publish({ busy: 'checking' })
    try {
      const fresh = fromDetail(await actions().refresh())
      if (!live(version)) return
      if (!fresh || screenChanged(state.base.screen, fresh.screen) === 'unavailable')
        mustReview()
      // The manager acknowledged the words rendered when they clicked.
      // A newer read can invalidate that choice, never make it for them.
      const difference = displayed && screenChanged(displayed, fresh.screen)
      if (!displayed || difference) {
        const change = difference ?? changed(state.base, fresh)
        pause(change === 'guest' || change === 'reply' ? change : 'unavailable')
        return
      }
      if (fresh.reply && fresh.reply.status !== 'draft') mustReview()
      actions().reviewedBase?.(fresh.screen)
      const text = keepText ? state.text : priorText(fresh)
      const dirty = !sameWords(text, priorText(fresh))
      forget()
      if (dirty) held = text
      publish({
        base: fresh,
        text,
        dirty,
        problem: dirty ? 'review_only' : null,
        busy: null,
      })
    } catch (error) {
      if (live(version)) failed(error, 'unavailable')
    }
  }
  function dispose() {
    listeners.clear()
    clear()
    retired = true
  }
  return {
    activity,
    choiceVersion: () => choiceVersion,
    read: () => state,
    subscribe: (fn: () => void) => {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    type,
    flush,
    observe,
    accept,
    submit,
    undo,
    remove,
    retry: retrySave,
    reviewLatest,
    load,
    previewRepair,
    resolveRepair,
    clear,
    dispose,
    leave() {
      if (retired) return
      const { dirty, base, text, busy, problem } = state
      const newer = sent ? edits !== sent.typing : dirty
      const save = usable(problem) && (!!sent || !busy) && (newer || !!sent)
      const pending = sent,
        read = observed,
        ports = actions()
      dispose()
      if (save)
        return finishDraftOnDeparture(ports, base, newer ? text : null, pending, read)
    },
  }
}
export type ReviewedDraftEditor = ReturnType<typeof createReviewedDraftEditor>
