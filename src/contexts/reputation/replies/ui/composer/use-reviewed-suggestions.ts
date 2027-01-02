import { useState } from 'react'
import type { ReplyLanguageChoices } from '../use-reply-composer'
import type { ReplyTone } from './reply-suggestion-contract'
import {
  AUTO_DETECT_REVIEW_LANGUAGE,
  replyLanguageOptions,
  targetForReplyLanguage,
  type ReplyLanguageTarget,
  type ReviewLanguageReadiness,
} from './reply-language-options'
import type { DraftOptions } from './reviewed-preview-session'
import type { ReviewedSession } from './use-reviewed-editor'
import { screenChanged } from './reviewed-screen'

type Selection = Readonly<{
  input: string
  onReply: number
  tag?: string | null
  tone?: ReplyTone
  intent?: 'language' | 'tone'
}>

// The library can use a recorded language or the configured default, including
// when the saved draft uses a different language.
function libraryLanguageTarget(
  target: ReplyLanguageTarget | null,
  propertyTag: string | null,
  guestLanguage: string | null,
): ReplyLanguageTarget | null {
  if (target?.kind === 'review_language' && guestLanguage) return target
  if (propertyTag) return { kind: 'property_default' }
  return guestLanguage ? { kind: 'review_language' } : null
}

function targetForSuggestion(
  screen: ReviewedSession['state']['base']['screen'],
  current: Selection | null,
  reviewTag: string | null,
  savedTag: string | null,
  defaultTag: string | null,
  ready: ReviewLanguageReadiness,
  select: (tag: string | null) => ReplyLanguageTarget | null,
) {
  // Matching concrete tags do not establish which target produced the reply.
  // Never turn a review-language request into a property-default request.
  const selectedTag =
    current?.tag === AUTO_DETECT_REVIEW_LANGUAGE
      ? (reviewTag ?? current.tag)
      : (current?.tag ?? savedTag ?? defaultTag)
  const followsReview =
    current?.tag === AUTO_DETECT_REVIEW_LANGUAGE ||
    (!current?.tag &&
      (savedTag
        ? screen.action?.shorterTarget === 'review_language'
        : screen.defaultTarget.kind === 'review_language'))
  const target: ReplyLanguageTarget | null =
    followsReview &&
    ready === 'detectable' &&
    (!savedTag || !!current?.tag || savedTag === reviewTag)
      ? { kind: 'review_language' }
      : select(selectedTag)
  return { selectedTag, target }
}

function suggestionLanguages(
  live: ReviewedSession,
  readiness: ReviewLanguageReadiness,
  current: Selection | null,
) {
  const { screen, reply } = live.state.base
  const { session } = live
  const input = screen.replyInputVersion
  const propertyTag = screen.propertyDefault
  const reviewTag = screen.guestLanguage ?? session.detectedLanguage(input)
  const ready = reviewTag ? 'detectable' : readiness
  const savedTag = reply?.replyLanguageTag ?? null
  const defaultTag =
    screen.defaultTarget.kind === 'property_default'
      ? propertyTag
      : (reviewTag ?? (ready === 'detectable' ? AUTO_DETECT_REVIEW_LANGUAGE : null))
  const select = (tag: string | null) =>
    targetForReplyLanguage(tag, propertyTag, reviewTag, ready)
  const { selectedTag, target } = targetForSuggestion(
    screen,
    current,
    reviewTag,
    savedTag,
    defaultTag,
    ready,
    select,
  )
  const libraryTarget = libraryLanguageTarget(target, propertyTag, screen.guestLanguage)
  return {
    propertyTag,
    reviewTag,
    ready,
    savedTag,
    selectedTag,
    select,
    target,
    libraryTarget,
  }
}

function draftStartStillCurrent(
  editor: ReviewedSession['editor'],
  screen: ReviewedSession['state']['base']['screen'],
  identity: number,
  before: ReviewedSession['state'],
  after: ReviewedSession['state'],
) {
  // Only the acknowledged save may have moved. A different guest scope or
  // intent must wait for another click on the new screen.
  const check = screenChanged(
    {
      ...screen,
      expectedReply: after.base.screen.expectedReply,
      observedCycle: after.base.screen.observedCycle,
    },
    after.base.screen,
  )
  return !(
    after.busy ||
    after.text.trim() !== before.text.trim() ||
    editor.choiceVersion() !== identity ||
    !!check ||
    (after.dirty && after.problem !== 'review_only')
  )
}

function shorterRequest(live: ReviewedSession) {
  const { state, available, suggestion } = live
  const { screen, reply } = state.base
  const shorterTag = reply?.replyLanguageTag
  const shorterTarget = screen.action?.shorterTarget
    ? { kind: screen.action.shorterTarget }
    : null
  const canShorten = !!(
    available &&
    screen.route === 'written' &&
    screen.action?.shorter &&
    reply?.origin === 'provider' &&
    shorterTag &&
    shorterTarget &&
    !state.dirty &&
    !suggestion.visible
  )
  return canShorten && shorterTarget && shorterTag
    ? { trigger: 'shorter' as const, target: shorterTarget, targetTag: shorterTag }
    : null
}

/** Language choices describe the next request, never the existing words.
 * An automatically detected language is remembered only for this guest input. */
export function useReviewedSuggestions(
  live: ReviewedSession,
  readiness: ReviewLanguageReadiness,
  focus: () => void,
) {
  const { state, editor, session, suggestion, available } = live
  const { base } = state
  const { screen } = base
  const [selection, setSelection] = useState<Selection | null>(null)
  const input = screen.replyInputVersion
  // Acknowledged typing keeps the next choice. A template, adoption,
  // restoration or reviewed conflict starts a fresh choice.
  const identity = editor.choiceVersion()
  const current =
    selection?.input === input && selection.onReply === identity ? selection : null
  const {
    propertyTag,
    reviewTag,
    ready,
    savedTag,
    selectedTag,
    select,
    target,
    libraryTarget,
  } = suggestionLanguages(live, readiness, current)
  const tone = current?.tone
  function change(fields: Partial<Selection>) {
    session.supersede()
    setSelection({ input, onReply: identity, ...current, ...fields })
  }
  const languageChoices: ReplyLanguageChoices = {
    options: replyLanguageOptions({
      propertyTag,
      reviewTag,
      savedTag,
      reviewLanguageReadiness: ready,
    }),
    selectedTag,
    isAutoDetecting: selectedTag === AUTO_DETECT_REVIEW_LANGUAGE,
    isReviewLanguageRecorded: !!screen.guestLanguage,
    updateLanguage(tag) {
      change({ tag, intent: 'language' })
      return {
        draft: {
          text: state.text,
          languageTag: tag === AUTO_DETECT_REVIEW_LANGUAGE ? null : tag,
        },
        target: select(tag),
      }
    },
  }
  async function start(options: DraftOptions = {}) {
    const before = editor.read()
    const isSaving = before.busy === 'save'
    if ((before.busy && !isSaving) || !live.canChoose) return
    const hasToSave = isSaving || (before.dirty && before.problem !== 'review_only')
    if (hasToSave && !(await editor.flush())) return
    const after = editor.read()
    if (!draftStartStillCurrent(editor, screen, identity, before, after)) return
    session.observe(after.base.screen, available)
    if (screen.route !== 'written') {
      session.request(options)
      return
    }
    const language = options.target ?? target
    if (!language) return
    session.request({
      tone,
      trigger: current?.intent ?? 'draft',
      ...options,
      target: language,
      targetTag:
        options.targetTag ??
        (language.kind === 'property_default' ? propertyTag : reviewTag),
    })
  }
  function regenerate(tag: string) {
    const language = select(tag)
    if (!language) return
    void start({
      target: language,
      trigger: 'language',
      targetTag: tag === AUTO_DETECT_REVIEW_LANGUAGE ? null : tag,
    })
  }
  const shorter = shorterRequest(live)
  async function accept() {
    const { request: asked, preview } = suggestion
    if (!preview || !asked || session.read().request !== asked) return
    const ok = await editor.accept(asked, preview, () => session.saving(asked, preview))
    if (ok) {
      if (session.read().request === asked) session.accepted()
      focus()
    } else if (session.read().request === asked && !editor.read().busy)
      session.supersede()
  }
  return {
    target,
    libraryTarget,
    languageChoices,
    request: start,
    regenerate,
    canShorten: shorter !== null,
    tone: tone ?? 'professional',
    onToneChange: (chosen: ReplyTone) => change({ tone: chosen, intent: 'tone' }),
    shorten: () => {
      if (shorter) void start(shorter)
    },
    accept,
  }
}
export type ReviewedSuggestions = ReturnType<typeof useReviewedSuggestions>
