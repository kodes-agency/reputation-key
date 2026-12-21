import {
  draftCommandSchema,
  type DraftAttachment,
  type DraftStart,
  type DraftEvent,
  type DraftSession,
  type DraftPreview,
  type DraftProgress,
  type DraftEnd,
} from '#/shared/reply/draft-session'
import { createDraftActivity, type DraftActivityEntry } from './draft-activity'
import { REPLY_PREVIEW_TIMING } from '#/shared/domain/reply-preview-timing'
import { deliveryBase, screenChanged, screenIdentity } from './reviewed-screen'
import {
  openDraftPreviewChannel,
  DraftChannelError,
  type DraftPreviewChannel,
} from './draft-preview-channel'
import { openOrdinaryDraftChannel } from './ordinary-draft-channel'
import type { ReviewedEditorActions } from './reviewed-editor-actions'
import type { ReplyEditorDetails } from '../../reply-editor-inputs.contracts'

export type DraftOptions = Partial<
  Pick<
    DraftSession,
    'tone' | 'includeContact' | 'target' | 'targetTag' | 'override' | 'trigger'
  >
>
export type PreviewState = Readonly<{
  visible: boolean
  phase: 'idle' | 'running' | 'choice' | 'ready' | 'failed' | 'disconnected'
  step: DraftProgress['step'] | null
  preview: DraftPreview | null
  reason: DraftEnd['reason'] | null
  request: DraftStart | null
}>
const idle: PreviewState = {
  visible: false,
  phase: 'idle',
  step: null,
  reason: null,
  preview: null,
  request: null,
}

type Ports = Pick<ReviewedEditorActions, 'transport' | 'ordinary' | 'measure'> & {
  useStream?: boolean
}
type Request = {
  screen: ReplyEditorDetails
  start: DraftStart
  attachment: DraftAttachment
  channel?: DraftPreviewChannel
  saving?: boolean
  promoting: boolean
  chose: boolean
  attached: boolean
  log: DraftActivityEntry
}
function startTargetTag(
  screen: ReplyEditorDetails,
  target: DraftStart['target'],
  picked: DraftOptions['targetTag'],
) {
  if (target.kind === 'explicit') return target.tag
  if (target.kind === 'property_default') return screen.propertyDefault
  return picked ?? screen.guestLanguage
}

function allowsStart(
  screen: ReplyEditorDetails,
  target: DraftStart['target'],
  tag: string | null,
  trigger: DraftStart['trigger'],
) {
  if (screen.route === 'manual') return false
  if (target.kind === 'property_default' && !tag) return false
  if (
    trigger === 'shorter' &&
    (!screen.action?.shorter || !tag || screen.action.shorterTarget !== target.kind)
  )
    return false
  if (target.kind === 'explicit') return screen.targets.includes(target.tag)
  return screen.route === 'written' || !screen.localReason
}

function previewMatches(r: Request, preview: DraftPreview) {
  const { route } = r.screen
  if (preview.status === 'writer_preview') return route === 'written' && !r.chose
  if (preview.reason === 'explicit_template') return route === 'written' && r.chose
  return route === preview.reason
}

function startFor(
  screen: ReplyEditorDetails,
  options: DraftOptions,
  automatic: boolean,
): DraftStart | null {
  const { voiceVersion, profileVersion, catalogueVersion, observedCycle, defaultTarget } =
    screen
  const {
    tone,
    includeContact,
    override,
    trigger = 'draft',
    target = defaultTarget,
  } = options
  const targetTag = startTargetTag(screen, target, options.targetTag)
  if (!allowsStart(screen, target, targetTag, trigger)) return null
  const parsed = draftCommandSchema.safeParse({
    v: 3,
    kind: 'start',
    ...deliveryBase(screen),
    voiceVersion,
    profileVersion,
    catalogueVersion,
    observedCycle,
    nonce: crypto.randomUUID(),
    requestKey: crypto.randomUUID(),
    generation: 1,
    preparation: automatic ? 'automatic' : 'explicit',
    target,
    targetTag,
    trigger,
    ...(tone ? { tone } : {}),
    ...(override ? { override } : {}),
    ...(includeContact !== undefined ? { includeContact } : {}),
  })
  return parsed.success && parsed.data.kind === 'start' ? parsed.data : null
}

function requestMatches(r: Request, screen: ReplyEditorDetails, options: DraftOptions) {
  const first = r.start
  const target = options.target ?? screen.defaultTarget
  return (
    !screenChanged(r.screen, screen) &&
    first.trigger === 'draft' &&
    (options.trigger ?? 'draft') === 'draft' &&
    first.tone === options.tone &&
    first.override === options.override &&
    first.includeContact === options.includeContact &&
    first.target.kind === target.kind &&
    (target.kind !== 'explicit' || first.targetTag === target.tag) &&
    (options.targetTag === undefined || first.targetTag === options.targetTag)
  )
}

/** A replaceable suggestion, independent of the text being edited. Only
 * the current subscriber can change it. The history contains no draft,
 * credential, case, contact or review content and ends with this editor. */
export function createPreviewSession(ports: Ports, activity = createDraftActivity()) {
  const listeners = new Set<() => void>()
  let current: Request | null = null
  let screen: ReplyEditorDetails | null = null
  let grant = false
  let state = idle
  let detected: { input: string; tag: string } | null = null
  let automatic: ReturnType<typeof setTimeout> | undefined
  let draftNoticeVisible: (() => boolean) | null = null
  let expiry: ReturnType<typeof setTimeout> | undefined
  let attempted = false
  let retired = false
  const emit = (change: Partial<PreviewState>) => {
    state = { ...state, ...change }
    const { preview, visible } = state
    // A verified, shown decision about this written input can inform the
    // next menu even after dismissal or loading different library wording.
    if (
      visible &&
      preview &&
      screen?.route === 'written' &&
      preview.replyInputVersion === screen.replyInputVersion &&
      preview.target.kind === 'review_language' &&
      (preview.status === 'writer_preview' || preview.reason === 'explicit_template') &&
      preview.guestLanguage === preview.languageTag
    ) {
      detected = { input: preview.replyInputVersion, tag: preview.guestLanguage }
    }
    for (const notify of listeners) notify()
  }
  function note(r: Request, event: 'shown' | 'dismissed' | 'superseded') {
    if (!state.preview || (event === 'shown' ? r.log.shown : !r.log.shown)) return
    r.log[event] = true
    if (state.preview.status !== 'writer_preview') return
    ports.measure({ version: 'v3', requestKey: r.start.requestKey, event })
  }
  function stop(reason: 'accepted' | 'dismissed' | 'superseded') {
    clearTimeout(automatic)
    clearTimeout(expiry)
    const r = current
    current = null
    if (r) {
      if (reason !== 'accepted' && !r.saving) note(r, reason)
      activity.finish(r.log, 'cancelled')
      if (state.phase !== 'ready') void r.channel?.cancel().catch(() => undefined)
    }
    if (state !== idle) emit(idle)
  }
  function fail(r: Request, reason: DraftEnd['reason']) {
    if (current !== r) return
    const visible = state.visible
    activity.finish(r.log, reason === 'cancelled' ? 'cancelled' : 'unavailable')
    stop('superseded')
    if (visible) emit({ ...idle, visible, phase: 'failed', reason })
  }
  function promote(r: Request) {
    if (
      !r.attached ||
      r.promoting ||
      !r.channel ||
      !r.log.automatic ||
      !r.log.joined ||
      state.phase !== 'running'
    )
      return
    r.promoting = true
    void r.channel.promote().catch(() => {
      if (current === r && state.step === 'waiting') r.promoting = false
    })
  }
  function receiveControl(r: Request, event: Extract<DraftEvent, { status: 'control' }>) {
    if (event.state === 'attached') {
      r.attached = true
      promote(r)
    } else if (
      event.state === 'template_available' &&
      !r.chose &&
      r.screen.route === 'written'
    ) {
      emit({ phase: 'choice', step: 'template_choice' })
    } else if (
      event.state === 'unavailable' ||
      (!r.attached && event.state === 'in_progress')
    ) {
      fail(r, event.state)
    }
  }
  function receivePreview(r: Request, event: DraftPreview) {
    if (!previewMatches(r, event)) return fail(r, 'unavailable')
    clearTimeout(expiry)
    if (event.expiresAt <= Date.now()) return fail(r, 'expired')
    expiry = setTimeout(() => fail(r, 'expired'), event.expiresAt - Date.now())
    if (event.status === 'local_preview') r.log.route = event.reason
    activity.finish(
      r.log,
      event.status === 'writer_preview' ? 'delivered_writer' : 'delivered_local',
    )
    emit({ phase: 'ready', step: null, preview: event })
    if (state.visible) note(r, 'shown')
  }
  function receive(r: Request, event: DraftEvent) {
    if (current !== r) return
    switch (event.status) {
      case 'control':
        receiveControl(r, event)
        return
      case 'progress':
        if (state.phase === 'running') emit({ step: event.step })
        return
      case 'local_preview':
      case 'writer_preview':
        receivePreview(r, event)
        return
      default:
        fail(r, event.reason)
    }
  }
  function attach(r: Request) {
    const command = r.attachment
    const forward = (event: DraftEvent) => {
      if (r.attachment === command) receive(r, event)
    }
    const streaming = ports.useStream ?? typeof ReadableStream !== 'undefined'
    try {
      r.attached = !streaming
      r.channel = streaming
        ? openDraftPreviewChannel(ports.transport, command, forward)
        : openOrdinaryDraftChannel(ports.ordinary, command, forward)
      if (r.attached) promote(r)
      void r.channel.done.catch((error: unknown) => {
        if (current !== r || command !== r.attachment) return
        const elapsed = Date.now() - r.log.start
        if (
          streaming &&
          r.attached &&
          error instanceof DraftChannelError &&
          (error.code === 'incomplete' || error.code === 'unavailable') &&
          elapsed < REPLY_PREVIEW_TIMING.requestMillis &&
          command.generation < 3
        ) {
          r.attached = false
          clearTimeout(expiry)
          expiry = setTimeout(
            () => fail(r, 'unavailable'),
            Math.min(
              REPLY_PREVIEW_TIMING.waitMillis,
              REPLY_PREVIEW_TIMING.requestMillis - elapsed,
            ),
          )
          emit({ phase: 'disconnected', step: null })
          return
        }
        fail(r, 'unavailable')
      })
    } catch {
      fail(r, 'unavailable')
    }
  }
  function reconnect() {
    const r = current
    if (!r || state.phase !== 'disconnected') return
    const remaining = REPLY_PREVIEW_TIMING.requestMillis - (Date.now() - r.log.start)
    if (remaining <= 0) return fail(r, 'expired')
    clearTimeout(expiry)
    expiry = setTimeout(() => fail(r, 'expired'), remaining)
    r.attachment = {
      ...r.start,
      kind: 'reattach',
      generation: r.attachment.generation + 1,
    }
    r.promoting = false
    emit({ phase: 'running', step: 'reading' })
    attach(r)
  }
  function request(options: DraftOptions, background = false) {
    if (
      !screen ||
      retired ||
      (screen.route === 'written' && !grant) ||
      (background && !canPrepareAutomatically())
    )
      return
    clearTimeout(automatic)
    attempted = true
    const r = current
    if (r && !background && requestMatches(r, screen, options)) {
      r.log.joined = true
      emit({ visible: true })
      if (state.phase === 'ready') note(r, 'shown')
      else if (state.phase === 'disconnected') reconnect()
      else promote(r)
      return
    }
    stop('superseded')
    const start = startFor(screen, options, background)
    if (!start) return
    const next: Request = {
      screen,
      start,
      attachment: start,
      log: activity.start(start, screen.route),
      attached: false,
      promoting: false,
      chose: false,
    }
    current = next
    emit({
      ...idle,
      phase: 'running',
      visible: !background,
      step: 'reading',
      request: start,
    })
    expiry = setTimeout(() => fail(next, 'expired'), REPLY_PREVIEW_TIMING.requestMillis)
    attach(next)
  }
  function canPrepareAutomatically() {
    return (
      !!screen &&
      grant &&
      !screen.expectedReply &&
      screen.route !== 'manual' &&
      !screen.localReason &&
      (screen.route !== 'written' || draftNoticeVisible?.() === true)
    )
  }
  function scheduleAutomatic() {
    if (!canPrepareAutomatically()) {
      clearTimeout(automatic)
      automatic = undefined
    } else if (!attempted && !automatic) {
      automatic = setTimeout(() => {
        automatic = undefined
        request({}, true)
      }, 2000)
    }
  }
  function observe(next: ReplyEditorDetails | null, available: boolean) {
    if (retired) return
    const previous = screen
    const changed = previous && screenChanged(previous, next)
    if (next && (next.replyInputVersion !== detected?.input || next.route !== 'written'))
      detected = null
    screen = next
    grant = available
    if (
      current &&
      (changed ||
        (!grant && (current.log.automatic || current.screen.route === 'written')) ||
        (current.start.trigger === 'shorter' &&
          (!next?.action?.shorter ||
            next.action.shorterTarget !== current.start.target.kind)))
    )
      stop('superseded')
    if (previous && (!next || screenIdentity(previous) !== screenIdentity(next))) {
      attempted = true
      clearTimeout(automatic)
      automatic = undefined
    }
    scheduleAutomatic()
  }
  return {
    observe,
    setDraftNoticeVisibility(visible: (() => boolean) | null) {
      draftNoticeVisible = visible
      scheduleAutomatic()
    },
    request,
    reconnect,
    read: () => state,
    detectedLanguage: (input: string) =>
      detected?.input === input ? detected.tag : null,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    history: activity.history,
    choose() {
      const r = current
      if (!r || r.chose || !r.channel || state.phase !== 'choice' || !state.visible)
        return
      r.chose = true
      emit({ phase: 'running', step: 'checking' })
      void r.channel
        .chooseTemplate()
        .then((ack) => {
          if (ack.state === 'unavailable') fail(r, 'unavailable')
        })
        .catch(() => fail(r, 'unavailable'))
    },
    dismiss() {
      attempted = true
      stop('dismissed')
    },
    /** A save can update the screen before the click handler resumes. It
     * consumes the suggestion. A lost acknowledgement is retried by the
     * editor, never counted as a superseding request. */
    saving(request: DraftStart, preview: DraftPreview) {
      if (
        !current ||
        current.start !== request ||
        state.preview !== preview ||
        !state.visible ||
        state.phase !== 'ready' ||
        current.saving
      )
        return false
      current.saving = true
      return true
    },
    accepted() {
      stop('accepted')
    },
    supersede() {
      attempted = true
      stop('superseded')
    },
    dispose() {
      retired = true
      detected = null
      screen = null
      draftNoticeVisible = null
      listeners.clear()
      stop('superseded')
      activity.clear()
    },
  }
}
export type ReviewedPreviewSession = ReturnType<typeof createPreviewSession>
