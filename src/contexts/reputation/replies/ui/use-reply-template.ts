import { useCallback, useEffect, useRef, useState } from 'react'
import { replyCommentProblem } from '#/shared/google-provider-control/reply-comment'
import type {
  ReplyTemplateListResultDto as ReplyTemplateListResult,
  ReplyTemplatePreviewDto,
} from '#/contexts/reputation/library/contracts'
import type { ReplyLanguageTarget } from '#/contexts/reputation/replies/ui/composer/reply-language-options'
import type { LoadedReplyTemplateDraft } from '#/contexts/reputation/replies/ui/composer/reply-suggestion-contract'
import type { ReplyDraftSnapshot } from './use-reply-autosave'
import type { ReplyAssistScope } from './use-reply-suggestion'

/**
 * Which library template the composer's current draft was loaded from — the
 * data behind row 18's `Template · <title> · Bulgarian`.
 *
 * `LoadedReplyTemplateDraft` (the load command's result,
 * `reply-suggestion-contract.server.ts`) carries `templateRef` and `templateRevision`
 * and no title; the only titles the client holds are the list's
 * (`ReplyTemplateListItem`, `{ id, title, … }`). So the title is resolved by
 * looking the verified id up in that list — see `templateTitleIn`.
 */
export type LoadedReplyTemplate = Readonly<{
  templateId: string
  /** `null` when the id is not in the list the load was made from. */
  title: string | null
  wordingKey?: string | null
  originalText?: string
  hasAlternativeWording?: boolean
}>

/**
 * The title of `templateId` in a fetched library, or `null` when it is absent.
 *
 * Resolved ONCE, at load time, against the library for the target the load
 * ran in — not at render time against `templates` below. That list is scoped to
 * the CURRENT target (`library` requires `libraryState.targetKind ===
 * target.kind`), and row 17 puts a language switch at the top of the very menu
 * that loaded the template: switching it without loading anything empties the
 * list for the new language, and a render-time lookup would drop the title
 * from a tag whose text had not changed. The id is never trusted from the
 * caller's arguments: `load` only records an id the server echoed back
 * (`reply.templateRef !== templateId` is refused below).
 */
export function templateTitleIn(
  library: ReplyTemplateListResult | null,
  templateId: string,
): string | null {
  if (library === null) return null
  const match = library.groups
    .flatMap((group) => group.templates)
    .find((template) => template.id === templateId)
  return match?.title ?? null
}

export function isVerifiedLoadedReplyTemplate(
  reply: LoadedReplyTemplateDraft,
  requestedRef: string,
): boolean {
  return (
    replyCommentProblem(reply.text) === null &&
    Boolean(reply.replyLanguageTag) &&
    (reply.acknowledgement?.ref ?? reply.templateRef) === requestedRef &&
    (reply.acknowledgement?.templateRevision ?? reply.templateRevision ?? 0) > 0
  )
}

function matchesTemplateAcknowledgement(
  reply: LoadedReplyTemplateDraft,
  preview: ReplyTemplatePreviewDto,
  ack: NonNullable<LoadedReplyTemplateDraft['acknowledgement']>,
) {
  return (
    ack.origin === 'library_load' &&
    ack.ref === preview.ref &&
    ack.templateRevision === preview.templateRevision &&
    ack.wordingKey === preview.reviewed.wordingKey &&
    Boolean(preview.choiceId) &&
    ack.choiceId === preview.choiceId &&
    ack.successor.id === reply.id &&
    ack.successor.stateRevision === reply.stateRevision &&
    (reply.templateRef == null || reply.templateRef === ack.ref) &&
    (reply.templateRevision == null || reply.templateRevision === ack.templateRevision) &&
    (reply.templateWordingKey == null || reply.templateWordingKey === ack.wordingKey)
  )
}

/** Validate the exact output from the load command before adopting the saved baseline. */
export function matchesTemplatePreview(
  reply: LoadedReplyTemplateDraft,
  preview: ReplyTemplatePreviewDto,
  unchanged?: boolean,
) {
  const { expectedReply: before } = preview
  const ack = reply.acknowledgement
  if (
    !ack ||
    !reply.id ||
    reply.text !== preview.text ||
    reply.replyLanguageTag !== preview.languageTag ||
    !isVerifiedLoadedReplyTemplate(reply, preview.ref) ||
    !matchesTemplateAcknowledgement(reply, preview, ack)
  )
    return false
  // The reviewed editor verifies the predecessor and input version itself.
  if (
    unchanged === undefined &&
    ack.predecessor === 'unchanged' &&
    (ack.replyInputVersion !== undefined || ack.restorationReceipt !== null)
  )
    return false
  const preserved = unchanged ?? ack.predecessor === 'unchanged'
  return before === null
    ? !preserved && reply.stateRevision === 1
    : reply.id === before.id &&
        reply.stateRevision === before.stateRevision + (preserved ? 0 : 1)
}

type Input = Readonly<{
  target: ReplyLanguageTarget | null
  revision: React.RefObject<number>
  onList?: (target: ReplyLanguageTarget) => Promise<ReplyTemplateListResult>
  onLoad?: (
    templateId: string,
    target: ReplyLanguageTarget,
    excludeWordingKeys?: readonly string[],
  ) => Promise<LoadedReplyTemplateDraft>
  onAccept: (draft: ReplyDraftSnapshot) => void
  /** The server's draft is about to be written outside the autosave path. */
  onServerDraftUnknown: () => void
  onAdopt: (draft: ReplyDraftSnapshot, template: LoadedReplyTemplate) => void
  onLoadLocalSafe: () => Promise<void>
  onDismissSuggestion: () => void
}>

type Tagged<T> = Readonly<{
  targetKind: ReplyLanguageTarget['kind']
  value: T
}>

type TargetKind = ReplyLanguageTarget['kind']

/**
 * What the live request is for. Reading the `list` changes nothing the manager
 * is writing, so it only shows in the menu. Loading a chosen `template` is about
 * to replace the draft, so the composer waits for it.
 */
type TemplateActivity = 'list' | 'template'

/**
 * The bookkeeping of the one request this hook treats as live: a sequence that
 * supersedes every older request, and the target kind the live one was made
 * for (`null` once it settled, or before any started).
 *
 * Pure and exported because the activity hangs on it, and the unit project has
 * no renderer. The hook clears the activity in exactly two places — the
 * `finally` of the live request, and a target change that DISCARDS one — so a
 * request that stops being live any other way leaves it set for good. For a
 * `template` that is not a menu row reading `Loading…`: `busy` in
 * `reply-editor-compose.tsx` disables the textarea and the whole tool row, and
 * nothing re-enables them until the manager leaves the item.
 */
export type TemplateRequestLedger = Readonly<{
  sequence: number
  liveKind: TargetKind | null
}>

export const INITIAL_TEMPLATE_REQUESTS: TemplateRequestLedger = {
  sequence: 0,
  liveKind: null,
}

/** A new request, superseding whatever was live. Its token is `.sequence`. */
export function startTemplateRequest(
  ledger: TemplateRequestLedger,
  kind: TargetKind,
): TemplateRequestLedger {
  return { sequence: ledger.sequence + 1, liveKind: kind }
}

export function isLiveTemplateRequest(
  ledger: TemplateRequestLedger,
  sequence: number,
): boolean {
  return sequence === ledger.sequence
}

/** The live request returned; a superseded one changes nothing. */
export function settleTemplateRequest(
  ledger: TemplateRequestLedger,
  sequence: number,
): TemplateRequestLedger {
  return isLiveTemplateRequest(ledger, sequence) ? { ...ledger, liveKind: null } : ledger
}

/**
 * The target moved. A live request made for a DIFFERENT target is discarded
 * (its list or draft belongs to a language the writer just left) and reported,
 * so the hook clears its activity — its own `finally` no longer can. A
 * request for the target just moved TO is kept: row 17's switch asks for the
 * new language's list in the same event that moves the target
 * (`prepareMenu(scope)`), before the effect that calls this runs.
 *
 * The case this was written for is A → B → A inside the template menu:
 * `Detect automatically` starts the review-language fetch, a tap back on the
 * property default is answered from the cache WITHOUT starting a request, and
 * the target moves back while the review fetch is still out. Discarding it
 * without saying so is what froze the composer.
 */
export function retargetTemplateRequests(
  ledger: TemplateRequestLedger,
  targetKind: TargetKind | null,
): Readonly<{ ledger: TemplateRequestLedger; discarded: boolean }> {
  if (ledger.liveKind === null || ledger.liveKind === targetKind) {
    return { ledger, discarded: false }
  }
  return { ledger: { sequence: ledger.sequence + 1, liveKind: null }, discarded: true }
}

function useTemplateRequestLedger(
  targetKind: TargetKind | null,
  setActivity: (activity: TemplateActivity | null) => void,
) {
  const requests = useRef<TemplateRequestLedger>(INITIAL_TEMPLATE_REQUESTS)

  useEffect(() => {
    const moved = retargetTemplateRequests(requests.current, targetKind)
    requests.current = moved.ledger
    if (moved.discarded) setActivity(null)
  }, [setActivity, targetKind])

  useEffect(
    () => () => {
      requests.current = { sequence: requests.current.sequence + 1, liveKind: null }
    },
    [],
  )

  const begin = useCallback(
    (kind: TargetKind, activity: TemplateActivity): number => {
      requests.current = startTemplateRequest(requests.current, kind)
      setActivity(activity)
      return requests.current.sequence
    },
    [setActivity],
  )
  const isLive = useCallback(
    (requestSequence: number) => isLiveTemplateRequest(requests.current, requestSequence),
    [],
  )
  const settle = useCallback(
    (requestSequence: number) => {
      if (!isLiveTemplateRequest(requests.current, requestSequence)) return
      requests.current = settleTemplateRequest(requests.current, requestSequence)
      setActivity(null)
    },
    [setActivity],
  )

  return { begin, isLive, settle }
}

export function useReplyTemplate(input: Input) {
  const {
    target,
    revision,
    onList,
    onLoad,
    onAccept,
    onServerDraftUnknown,
    onAdopt,
    onLoadLocalSafe,
    onDismissSuggestion,
  } = input
  const [libraryState, setLibraryState] =
    useState<Tagged<ReplyTemplateListResult> | null>(null)
  const [activity, setActivity] = useState<TemplateActivity | null>(null)
  const isLoading = activity === 'template'
  const [errorState, setErrorState] = useState<Tagged<string> | null>(null)
  const [loadedState, setLoadedState] = useState<Tagged<string> | null>(null)
  const cache = useRef<Tagged<ReplyTemplateListResult> | null>(null)
  const targetKind = target?.kind ?? null
  const { begin, isLive, settle } = useTemplateRequestLedger(targetKind, setActivity)

  const ensureLibrary = useCallback(
    async (
      requested: ReplyLanguageTarget | null = target,
      purpose: TemplateActivity = 'list',
    ): Promise<ReplyTemplateListResult | null> => {
      if (!requested || !onList) return null
      if (cache.current?.targetKind === requested.kind) return cache.current.value
      const requestSequence = begin(requested.kind, purpose)
      setErrorState(null)
      try {
        const value = await onList(requested)
        if (!isLive(requestSequence)) return null
        const tagged = { targetKind: requested.kind, value }
        cache.current = tagged
        setLibraryState(tagged)
        return value
      } catch {
        if (isLive(requestSequence)) {
          setErrorState({
            targetKind: requested.kind,
            value: 'Templates could not be loaded. Try again.',
          })
        }
        return null
      } finally {
        settle(requestSequence)
      }
    },
    [begin, isLive, onList, settle, target],
  )

  const load = useCallback(
    async (templateId: string, title: string, excludeWordingKeys?: readonly string[]) => {
      if (!target || !onLoad || isLoading) return
      const requestSequence = begin(target.kind, 'template')
      const baseRevision = revision.current
      setErrorState(null)
      setLoadedState(null)
      onDismissSuggestion()
      try {
        // Before the request, not after it: the load writes the server's draft
        // whether or not its answer ever reaches us, so from here on the
        // coordinator must not trust its last confirmed copy.
        onServerDraftUnknown()
        const reply = await onLoad(templateId, target, excludeWordingKeys)
        if (!isLive(requestSequence) || baseRevision !== revision.current) return
        if (!isVerifiedLoadedReplyTemplate(reply, templateId)) {
          setErrorState({
            targetKind: target.kind,
            value: 'The loaded template could not be verified.',
          })
          return
        }
        const nextDraft = {
          text: reply.text,
          languageTag: reply.replyLanguageTag ?? null,
        }
        const library =
          cache.current?.targetKind === target.kind ? cache.current.value : null
        // A verified load already wrote the draft. Adopt its saved baseline
        // without sending a second write through autosave.
        onAccept(nextDraft)
        onAdopt(nextDraft, {
          templateId,
          title: templateTitleIn(library, templateId),
          wordingKey: reply.templateWordingKey ?? null,
          originalText: reply.text,
          hasAlternativeWording: reply.hasAlternativeWording === true,
        })
        setLoadedState({
          targetKind: target.kind,
          value: `Template loaded: ${title}`,
        })
      } catch {
        if (isLive(requestSequence)) {
          setErrorState({
            targetKind: target.kind,
            value: 'The template could not be loaded. Try again.',
          })
        }
      } finally {
        settle(requestSequence)
      }
    },
    [
      begin,
      isLive,
      isLoading,
      onAccept,
      onAdopt,
      onDismissSuggestion,
      onLoad,
      onServerDraftUnknown,
      revision,
      settle,
      target,
    ],
  )

  const loadRecommended = useCallback(async () => {
    // The press already chose a template, so the box waits from here on: words
    // typed while the list is read would be replaced by what it recommends.
    const value = await ensureLibrary(target, 'template')
    if (value === null || target === null) return
    const recommended = value.groups
      .flatMap((group) => group.templates)
      .find((template) => template.id === value.recommendedTemplateId)
    if (recommended) {
      await load(recommended.id, recommended.title)
      return
    }
    setLoadedState(null)
    await onLoadLocalSafe()
  }, [ensureLibrary, load, onLoadLocalSafe, target])

  const loadLocalSafe = useCallback(async () => {
    if (target === null) return
    setLoadedState(null)
    setErrorState(null)
    await onLoadLocalSafe()
  }, [onLoadLocalSafe, target])

  const library =
    target !== null && libraryState?.targetKind === target.kind
      ? libraryState.value
      : null
  const error =
    target !== null && errorState?.targetKind === target.kind ? errorState.value : null
  const loadedMessage =
    target !== null && loadedState?.targetKind === target.kind ? loadedState.value : null

  return {
    library,
    templates: library?.groups.flatMap((group) => group.templates) ?? [],
    isListing: activity === 'list',
    isLoading,
    error,
    loadedMessage,
    clearLoadedMessage: () => setLoadedState(null),
    /** Fetches the list the template menu shows. Pass the scope
     *  `updateLanguage` returned when the menu's language switch changed the
     *  target in this same event; see `ReplyAssistScope` for why. */
    prepareMenu: (scope?: Pick<ReplyAssistScope, 'target'>) => {
      void ensureLibrary(scope ? scope.target : target)
    },
    loadRecommended,
    load,
    loadAnother: async (template: LoadedReplyTemplate) => {
      await load(
        template.templateId,
        template.title ?? 'Template',
        template.wordingKey ? [template.wordingKey] : undefined,
      )
    },
    loadLocalSafe,
  }
}
