import { editedReplyFrame } from '#/shared/domain/reply-frame'
import {
  AUTO_DETECT_REVIEW_LANGUAGE,
  equivalentReplyLanguageTags,
  targetForReplyLanguage,
  type ReplyLanguageTarget,
  type ReviewLanguageReadiness,
} from '#/contexts/reputation/replies/ui/composer/reply-language-options'
import type { ReplyDraftAdoption } from '#/contexts/reputation/replies/ui/composer/reply-draft-origin'
import type { ReplyDraftSnapshot } from './use-reply-autosave'
import type { ReplyAssistScope } from './use-reply-suggestion'

/*
 * The pure steps `useReplyComposer` takes between one draft and the next —
 * which target a selection runs in, what a language change commits, what Undo
 * puts back, what an adoption teaches the composer about the review, and what
 * a regenerate asks for. Lifted out of the hook so each is tested without a
 * renderer (the unit project has none) and the hook stays a wiring of state
 * under its 300-line budget.
 */

export type LanguageContext = Readonly<{
  propertyLanguage: string | null
  reviewLanguage: string | null
  reviewLanguageReadiness: ReviewLanguageReadiness
}>

/**
 * The target the assist actions run in for a selection — the formula the hook
 * always used, lifted out so `updateLanguage` can compute the target it is
 * about to commit. With nothing selected and no detectable review the target
 * is still `review_language`: the server maps that to the review's recorded
 * language and otherwise falls back to the property default
 * (`reply-template-operations.ts:82-93`), so a template can still load.
 */
export function assistTargetFor(
  selection: string | null,
  context: LanguageContext,
): ReplyLanguageTarget | null {
  const selected = targetForReplyLanguage(
    selection,
    context.propertyLanguage,
    context.reviewLanguage,
    context.reviewLanguageReadiness,
  )
  if (selected !== null) return selected
  return selection === null && context.reviewLanguageReadiness !== 'detectable'
    ? { kind: 'review_language' }
    : null
}

/** The draft `updateLanguage` commits: the sentinel carries no tag. */
export function draftInLanguage(
  draft: ReplyDraftSnapshot,
  languageTag: string,
): ReplyDraftSnapshot {
  return {
    ...draft,
    languageTag: languageTag === AUTO_DETECT_REVIEW_LANGUAGE ? null : languageTag,
  }
}

export function draftInText(draft: ReplyDraftSnapshot, text: string): ReplyDraftSnapshot {
  return {
    ...draft,
    text,
    bodyFrame: editedReplyFrame(draft.text, text, draft.bodyFrame ?? null),
  }
}

/**
 * The copies of the draft the server may hold, oldest first: the last
 * acknowledged save, then every save sent after it whose answer has not come
 * back (in flight, failed or lost on the way back — a failed save may have
 * landed).
 */
export type ReplyHeldDrafts = ReadonlyArray<ReplyDraftSnapshot>

const sameSnapshot = (left: ReplyDraftSnapshot, right: ReplyDraftSnapshot) =>
  left.text === right.text && left.languageTag === right.languageTag

/** A save was sent: its copy may now be the one held. A resend moves to the end. */
export function heldAfterSaveSent(
  held: ReplyHeldDrafts,
  sent: ReplyDraftSnapshot,
): ReplyHeldDrafts {
  return [...held.filter((copy) => !sameSnapshot(copy, sent)), sent]
}

/**
 * A save was acknowledged: the server holds it, and every copy sent before it
 * is gone. Saves are sent one at a time, so later entries are still possible.
 */
export function heldAfterSaveLanded(
  held: ReplyHeldDrafts,
  landed: ReplyDraftSnapshot,
): ReplyHeldDrafts {
  const at = held.map((copy) => sameSnapshot(copy, landed)).lastIndexOf(true)
  return at === -1 ? [landed] : held.slice(at)
}

export function heldLanguageFor(text: string, held: ReplyHeldDrafts) {
  const words = text.trim()
  return held.filter((candidate) => candidate.text.trim() === words).at(-1)?.languageTag
}

/**
 * The snapshot an ordinary save sends for the draft on screen.
 *
 * The draft's `languageTag` is the language the manager last asked for: the
 * assist previews and adoptions run in it, and words that really change are
 * saved in it. It is not a reason to rewrite words the server may already
 * hold. `compareDraft` (`store.server.ts`) refuses an ordinary save of the
 * same trimmed words under a different tag, so a language pick from the AI or
 * template menu that retagged the saved words failed autosave, failed every
 * flush retrying it and turned Submit off. A legacy draft saved with no tag,
 * shown in a property default picked since, failed a plain Submit the same
 * way. Words the server may hold keep that copy's exact tag, `null` included.
 */
export function draftToSave(
  draft: ReplyDraftSnapshot,
  held: ReplyHeldDrafts,
): ReplyDraftSnapshot {
  const languageTag = heldLanguageFor(draft.text, held)
  return languageTag === undefined || languageTag === draft.languageTag
    ? draft
    : { ...draft, languageTag }
}

/**
 * What a regenerate row on the result tag asks for (row 18): the other
 * language's target, and the draft its answer is verified against
 * (`resolveSuggestedReplyLanguageTag` requires an explicit tag to match).
 *
 * Built WITHOUT committing the language. The row used to call `updateLanguage`
 * first, which dismissed any preview, retagged the manager's text in the new
 * language and flushed it to the server — before the AI call was even made. A
 * mis-tap, a dismissed preview or an `unavailable` answer then left a Bulgarian
 * text saved as Turkish under a tag still reading `AI draft · Bulgarian`, and
 * `Regenerate in the review's language` additionally dropped the draft into
 * automatic detection, which stops autosave and Submit. The language now
 * commits only when the preview is adopted (`adoptDraft`), the one moment the
 * text and the tag change together.
 */
export function regenerateScope(
  draft: ReplyDraftSnapshot,
  languageTag: string,
  context: LanguageContext,
): ReplyAssistScope {
  return {
    draft: draftInLanguage(draft, languageTag),
    target: assistTargetFor(languageTag, context),
  }
}

/**
 * Whether adopting a draft tells the composer the review's language — the
 * `effectiveReviewLanguage` that puts `Turkish · review language` on the
 * language lists once an AI draft has detected it.
 *
 * Only an AI draft (`personalized`, or the `local_fallback` the AI boundary
 * returns) can: its tag is the language the governed boundary verified for the
 * target it was asked, and a tag other than the property default can only have
 * come from the review-language target. A LIBRARY template never can. Its tag
 * is the server's `resolveTargetLanguage` answer, which falls back to the
 * property default whenever the review's language is unrecorded — i.e. always
 * (`google-review-api.adapter.ts:450`). Treating that `bg` as the review's
 * language folded the real Turkish option into the property one and took
 * `Turkish` and `Detect automatically` off every menu for the rest of the
 * mount. The old rule keyed on the RENDER's target, which a regenerate that no
 * longer commits its language (`regenerateScope`) would also have got wrong.
 */
export function adoptionRevealsReviewLanguage(
  adoption: Pick<ReplyDraftAdoption, 'kind' | 'languageTag'>,
  propertyLanguage: string | null,
): boolean {
  if (adoption.kind === 'library_template' || adoption.languageTag === null) return false
  return !equivalentReplyLanguageTags(adoption.languageTag, propertyLanguage)
}

/**
 * One step of the composer's Undo history: the draft AND where it came from.
 *
 * The history used to hold the draft alone, so Undo put back the earlier text
 * under the provenance of the draft it undid — the manager's own Bulgarian
 * reply under `AI draft · Turkish`, or a hand-typed reply under `Template ·
 * Guest appreciation · Bulgarian` — and that tag is what a manager checks
 * before submitting to a guest.
 */
export type ReplyComposerSnapshot = Readonly<{
  draft: ReplyDraftSnapshot
  adoption: ReplyDraftAdoption | null
  hasAiDraft: boolean
}>

type RestoreContext = Readonly<{
  /** `effectiveReviewLanguage`: recorded, or detected by an adopted AI draft. */
  detectedReviewLanguage: string | null
  reviewLanguageReadiness: ReviewLanguageReadiness
}>

/**
 * What Undo puts back, and the selection that goes with it.
 *
 * A draft that was still detecting (no tag) comes back in the language
 * detected since — the language stays known once an AI draft has found it.
 * With nothing detected it returns to automatic detection on a detectable
 * review, and to no selection otherwise. The provenance is the snapshot's own.
 */
export function restoreSnapshot(
  snapshot: ReplyComposerSnapshot,
  context: RestoreContext,
): Readonly<{ snapshot: ReplyComposerSnapshot; selection: string | null }> {
  const draft =
    snapshot.draft.languageTag === null && context.detectedReviewLanguage !== null
      ? { ...snapshot.draft, languageTag: context.detectedReviewLanguage }
      : snapshot.draft
  const selection =
    draft.languageTag ??
    (context.reviewLanguageReadiness === 'detectable'
      ? AUTO_DETECT_REVIEW_LANGUAGE
      : null)
  return { snapshot: { ...snapshot, draft }, selection }
}

/**
 * Saves the draft, then submits it — only after a save that went through —
 * and settles both, so the footer's `void onSubmit()` never leaks an unhandled
 * rejection. Neither failure is the composer's to print. A failed SAVE is
 * autosave's own `error` line (`reply-autosave-coordinator.ts`), which also
 * turns Submit off and offers `Try saving again`. A sentence of the composer's own
 * used to wait behind that line and outlive it, surfacing — under a head
 * reading `Saved` — once a retry or a keystroke had moved autosave out of
 * `error`. A refused SUBMIT is toasted
 * with the server's sentence by the submit mutation's `errorMessage`
 * (`use-reply-actions.ts`), and the draft WAS saved, so nothing inline could
 * add to that but a second, wrong report.
 */
export async function submitAfterSave(
  flush: () => Promise<unknown>,
  submit: () => Promise<unknown>,
): Promise<void> {
  try {
    await flush()
  } catch {
    // Reported by autosave's own `error` line; see above.
    return
  }
  try {
    await submit()
  } catch {
    // Reported by the submit mutation's toast; see above.
  }
}
