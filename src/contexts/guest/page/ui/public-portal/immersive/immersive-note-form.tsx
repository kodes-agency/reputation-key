import { useForm } from '@tanstack/react-form'
import { createContext, useContext, useEffect, useRef, type RefObject } from 'react'
import { submitHandler } from '#/components/forms/form-submit'
import { guestPrivateFeedbackFormDto } from '#/contexts/guest/responses/guest-response-form.contracts'
import { PRIVATE_FEEDBACK_MAX_LENGTH } from '#/contexts/guest/responses/private-feedback.contracts'
import type { GuestPortalCopy } from '../language-packs/guest-copy'
import { ImmersiveBanner } from './immersive-banner'
import { ImmersiveHoneypot } from './immersive-honeypot'

export type NoteSubmission = Readonly<{ text: string; honeypot: string }>

// Activity detaches refs during a failed check. The form stays mounted even
// when a correction replaces its editor with a read-only copy.
export const GuestNoteField = createContext<{
  remember: (form: HTMLFormElement) => void
  remaining: () => number
  revealed: boolean
  setRevealed: (revealed: boolean) => void
} | null>(null)

/**
 * The open note: a labelled field, its hint, "Send note" and "Not
 * now". The words are the form's own state, validated on submit by the DTO the
 * server function checks (`guestPrivateFeedbackFormDto`); an empty or blank note
 * asks for words and sends nothing. The server call is the caller's.
 */
export function ImmersiveNoteForm({
  pack,
  idPrefix,
  copyReason,
  initialText,
  fieldRef,
  pending,
  sendFailed,
  onSubmit,
  onDismiss,
}: Readonly<{
  pack: GuestPortalCopy
  idPrefix: string
  copyReason: 'portal' | 'rating' | null
  initialText: string
  fieldRef: RefObject<HTMLTextAreaElement | null>
  pending: boolean
  sendFailed: boolean
  /** Resolves true when the note was accepted. */
  onSubmit: (value: NoteSubmission) => Promise<boolean>
  onDismiss: () => void
}>) {
  const visit = useContext(GuestNoteField)
  const form = useForm({
    defaultValues: { text: initialText, honeypot: '' },
    validators: { onSubmit: guestPrivateFeedbackFormDto },
    onSubmit: async ({ value }) => {
      const parsed = guestPrivateFeedbackFormDto.parse(value)
      const accepted = await onSubmit({
        text: parsed.text,
        honeypot: parsed.honeypot ?? '',
      })
      if (accepted) form.reset()
    },
  })

  if (copyReason)
    return (
      <form hidden={pending} onSubmit={(event) => event.preventDefault()}>
        <CopyDraft
          reason={copyReason}
          pack={pack}
          text={form.state.values.text}
          onDismiss={onDismiss}
        />
      </form>
    )
  return (
    <form className="ih-note__form" onSubmit={submitHandler(form)} noValidate>
      <form.Field name="text">
        {(field) => (
          <>
            <label className="ih-note__label" htmlFor={`${idPrefix}-text`}>
              {pack.copy.noteLabel}
            </label>
            <textarea
              id={`${idPrefix}-text`}
              ref={fieldRef}
              className="ih-note__field"
              name={field.name}
              rows={4}
              maxLength={PRIVATE_FEEDBACK_MAX_LENGTH}
              value={field.state.value}
              disabled={pending}
              aria-describedby={
                field.state.meta.isValid
                  ? `${idPrefix}-hint`
                  : `${idPrefix}-hint ${idPrefix}-error`
              }
              aria-invalid={!field.state.meta.isValid}
              onBlur={field.handleBlur}
              onChange={(event) => {
                if (event.currentTarget.form) visit?.remember(event.currentTarget.form)
                field.handleChange(event.currentTarget.value)
              }}
            />
            <p id={`${idPrefix}-hint`} className="ih-note__fine">
              {pack.copy.noteHint}
            </p>
            {!field.state.meta.isValid && (
              <ImmersiveBanner
                id={`${idPrefix}-error`}
                message={pack.copy.noteRequired}
              />
            )}
          </>
        )}
      </form.Field>
      {sendFailed && <ImmersiveBanner message={pack.copy.noteSendFailed} />}
      <form.Field name="honeypot">
        {(field) => (
          <ImmersiveHoneypot
            id={`${idPrefix}-website`}
            label={pack.copy.honeypotLabel}
            value={field.state.value ?? ''}
            onChange={field.handleChange}
          />
        )}
      </form.Field>
      <div className="ih-note__actions">
        <button type="submit" className="ih-button ih-button--primary" disabled={pending}>
          {pending ? pack.copy.sending : pack.copy.noteSend}
        </button>
        <button
          type="button"
          className="ih-text-button"
          disabled={pending}
          onClick={onDismiss}
        >
          {pack.copy.noteDismiss}
        </button>
      </div>
    </form>
  )
}

const changedRating = {
  en: ['Your rating changed. Your note was not sent.', 'Show note', 'Discard note'],
  bg: [
    'Оценката ви се промени. Текстът ви не беше изпратен.',
    'Показване на текста',
    'Изтриване на текста',
  ],
  es: ['Su valoración cambió. No se envió su nota.', 'Mostrar nota', 'Descartar nota'],
  fr: [
    'Votre note a changé. Votre message n’a pas été envoyé.',
    'Afficher le message',
    'Supprimer le message',
  ],
  de: [
    'Ihre Bewertung hat sich geändert. Ihre Nachricht wurde nicht gesendet.',
    'Nachricht anzeigen',
    'Nachricht verwerfen',
  ],
  it: [
    'La valutazione è cambiata. La nota non è stata inviata.',
    'Mostra la nota',
    'Elimina la nota',
  ],
} satisfies Record<GuestPortalCopy['locale'], [string, string, string]>

const notesStopped = {
  en: 'This page stopped accepting notes. Your note was not sent.',
  bg: 'Страницата спря да приема съобщения. Текстът ви не беше изпратен.',
  es: 'Esta página dejó de aceptar notas. No se envió su nota.',
  fr: 'Cette page a cessé d’accepter les messages. Votre message n’a pas été envoyé.',
  de: 'Diese Seite nahm keine Nachrichten mehr an. Ihre Nachricht wurde nicht gesendet.',
  it: 'Questa pagina ha smesso di accettare note. La nota non è stata inviata.',
} satisfies Record<GuestPortalCopy['locale'], string>

function CopyDraft({
  reason,
  pack,
  text,
  onDismiss,
}: Readonly<{
  pack: GuestPortalCopy
  reason: 'portal' | 'rating'
  text: string
  onDismiss: () => void
}>) {
  const visit = useContext(GuestNoteField)
  const visible = visit?.revealed
  const copy = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (visible) {
      copy.current?.focus()
      copy.current?.select()
    }
  }, [visible])
  const [message, show, discard] = changedRating[pack.locale]
  useEffect(() => {
    const remaining = visit?.remaining()
    if (!remaining || !text.trim()) {
      onDismiss()
      return
    }
    const hide = () => {
      if (!visit?.remaining()) onDismiss()
      else visit.setRevealed(false)
    }
    const timeout = setTimeout(onDismiss, remaining)
    document.addEventListener('visibilitychange', hide)
    return () => {
      clearTimeout(timeout)
      document.removeEventListener('visibilitychange', hide)
    }
  }, [visit, text, onDismiss])
  if (!visit || !text.trim()) return null
  const reveal = () => {
    if (!visit.remaining()) onDismiss()
    else visit.setRevealed(true)
  }
  return (
    <div className="ih-note__form">
      <ImmersiveBanner
        message={reason === 'portal' ? notesStopped[pack.locale] : message}
      />
      <div hidden={!visible}>
        <textarea
          readOnly
          rows={4}
          aria-label={pack.copy.noteLabel}
          className="ih-note__field"
          value={text}
          ref={copy}
        />
      </div>
      <div className="ih-note__actions">
        {!visible && (
          <button type="button" className="ih-button ih-button--outline" onClick={reveal}>
            {show}
          </button>
        )}
        <button
          type="button"
          className="ih-text-button"
          onClick={() => {
            visit.setRevealed(false)
            onDismiss()
          }}
        >
          {discard}
        </button>
      </div>
    </div>
  )
}
