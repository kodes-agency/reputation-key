import { type RefObject, useEffect, useId, useRef, useState } from 'react'
import type { GuestResponseView } from '#/contexts/guest/responses/contracts'
import { guestCopyText } from '../guest-copy-format'
import type { GuestPortalCopy } from '../language-packs/guest-copy'
import { CheckIcon, LockIcon, PencilIcon } from './immersive-icons'
import { ImmersiveNoteForm, type NoteSubmission } from './immersive-note-form'

export type { NoteSubmission } from './immersive-note-form'

// Retain the current form if a correction changes its eligibility. An empty
// or dismissed form stays closed. Withdrawal or confirmation retires the draft.
export function canKeepDraft(response: GuestResponseView | null) {
  return (
    response !== null &&
    response.status !== 'deleted' &&
    !response.feedbackSubmittedAt &&
    !response.feedbackWithdrawnAt &&
    !response.hasPrivateFeedback &&
    (response.privateFeedbackEligible || !!response.correctedAt)
  )
}

// If Google returns, a Google-first page stops accepting notes. Keep the
// existing composer mounted for a copy without offering a new one.
export function noteCardMode(response: GuestResponseView, direct = false) {
  if (response.hasPrivateFeedback) return 'sent'
  if (!canKeepDraft(response)) return 'closed'
  if (response.privateFeedbackEligible && !direct) return 'write'
  return 'copy'
}

/** The note the page starts with: closed and empty, unless a story or preview says otherwise. */
export type NoteDraft = Readonly<{ open?: boolean; text?: string }>

/**
 * The private note card (boards G04, G06, G07), offered after the Google card
 * and only when the server says the guest may write one. It starts collapsed,
 * opens into a field, and once the note is sent becomes a confirmation.
 */
export function ImmersiveNoteCard({
  pack,
  displayName,
  response,
  direct,
  pending,
  sendFailed,
  initial,
  onSubmit,
}: Readonly<{
  pack: GuestPortalCopy
  displayName: string
  response: GuestResponseView
  direct?: boolean
  pending: boolean
  sendFailed: boolean
  initial?: NoteDraft
  /** Resolves true when the note was accepted. */
  onSubmit: (value: NoteSubmission) => Promise<boolean>
}>) {
  const mode = noteCardMode(response, direct)
  const sent = mode === 'sent'
  const confirmation = useRef<HTMLParagraphElement>(null)
  const wasSent = useRef(sent)

  // The form the guest was in is gone once the note is accepted, taking focus
  // with it: the confirmation takes it, and a screen reader reads it out. A page
  // that loads with the note already sent keeps focus where it is.
  useEffect(() => {
    if (sent && !wasSent.current) confirmation.current?.focus()
    wasSent.current = sent
  }, [sent])

  if (sent) {
    return <SentNote pack={pack} displayName={displayName} textRef={confirmation} />
  }
  if (mode === 'closed') return null
  return (
    <NoteComposer
      pack={pack}
      copyReason={
        mode === 'write' ? null : response.privateFeedbackEligible ? 'portal' : 'rating'
      }
      pending={pending}
      sendFailed={sendFailed}
      initial={initial}
      onSubmit={onSubmit}
    />
  )
}

export function SentNote({
  pack,
  displayName,
  textRef,
}: Readonly<{
  pack: GuestPortalCopy
  displayName: string
  textRef?: RefObject<HTMLParagraphElement | null>
}>) {
  return (
    <div className="ih-note ih-note--sent" role="status">
      <span className="ih-disc">
        <CheckIcon size={20} />
      </span>
      <p ref={textRef} tabIndex={-1} className="ih-note__confirmation">
        {guestCopyText(pack, 'noteSent', { name: displayName })}
      </p>
    </div>
  )
}

function NoteComposer({
  pack,
  copyReason,
  pending,
  sendFailed,
  initial,
  onSubmit,
}: Readonly<{
  pack: GuestPortalCopy
  copyReason: 'portal' | 'rating' | null
  pending: boolean
  sendFailed: boolean
  initial?: NoteDraft
  onSubmit: (value: NoteSubmission) => Promise<boolean>
}>) {
  const id = useId()
  const [open, setOpen] = useState(!copyReason && initial?.open === true)
  // Returning to rating mode must not reveal a concealed draft. Only an
  // explicit dismissal can end the copy step and offer a fresh editor.
  const [held, setHeld] = useState<typeof copyReason>(null)
  if (open && copyReason && !held) setHeld(copyReason)
  const reason = held ?? copyReason
  const canWrite = !reason
  const field = useRef<HTMLTextAreaElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  // Focus moves only when the guest opens or closes the note, never on first render.
  const moveFocus = useRef(false)

  useEffect(() => {
    if (!moveFocus.current) return
    moveFocus.current = false
    ;(open ? field.current : opener.current)?.focus()
  }, [open])

  const toggle = (next: boolean) => {
    moveFocus.current = true
    setOpen(next)
    setHeld(null)
  }

  if (!open && !canWrite) return null
  return (
    <section className="ih-note" aria-labelledby={canWrite ? `${id}-title` : undefined}>
      {canWrite && (
        <>
          <h2
            id={`${id}-title`}
            className="ih-display ih-card-title ih-card-title--small"
          >
            {pack.copy.noteOfferTitle}
          </h2>
          <p className="ih-note__hint">
            <LockIcon size={16} />
            <span>{pack.copy.noteOfferBody}</span>
          </p>
        </>
      )}
      {open ? (
        <ImmersiveNoteForm
          pack={pack}
          idPrefix={id}
          copyReason={reason}
          initialText={initial?.text ?? ''}
          fieldRef={field}
          pending={pending}
          sendFailed={sendFailed}
          onSubmit={onSubmit}
          onDismiss={() => toggle(false)}
        />
      ) : (
        <button
          ref={opener}
          type="button"
          className="ih-button ih-button--outline"
          onClick={() => toggle(true)}
        >
          <PencilIcon size={18} />
          {pack.copy.noteOfferAction}
        </button>
      )}
    </section>
  )
}
