import { Activity, useEffect, useRef, useState, type ReactNode } from 'react'
import { canKeepDraft, SentNote } from './immersive-note-card'
import { ImmersiveBanner } from './immersive-banner'
import { GuestNoteField } from './immersive-note-form'
import type { PublicImmersiveLoaderData } from '#/contexts/guest/page/public-portal.contracts'
import type { GuestResponseView } from '#/contexts/guest/responses/contracts'
import type { GuestLocale } from '#/shared/domain/guest-locale'
import type { PortalVisitRecorder } from '../../portal-visit-recording'
import { guestCopyText } from '../guest-copy-format'
import type { SelectSecondaryLinkAction } from '../guest-response-form-types'
import type { GuestPortalCopy } from '../language-packs/guest-copy'
import { trackedLinkHref } from '../portal-link-href'
import { GuestHeader } from './guest-header'
import { GlassSurface } from './glass-surface'
import { GuestLanguageSwitcher } from './guest-language-switcher'
import { GuestTitleBlock } from './guest-title-block'
import type { GuestResponseActions } from '#/contexts/guest/page/ui/guest-response-actions'
import { ImmersiveFooter } from './immersive-footer'
import { immersiveFooterCopy } from './immersive-footer-copy'
import { ImmersiveLinktree } from './immersive-linktree'
import { bindLinkTapCounter } from './linktree-follow'
import { ImmersiveResponseStyles, ImmersiveResponseView } from './immersive-response-view'
import { ImmersiveShell } from './immersive-shell'
import { useGuestClock } from './use-guest-clock'
import { useGuestResponse } from '#/contexts/guest/page/ui/use-guest-response'

export type GuestPageRetry = Readonly<{
  onRetry: () => void
  retrying: boolean
  stale: boolean
  noteUnconfirmed?: boolean
}>

/** What the route hands a live Immersive Hub page: the loader's data, the pack and the bound actions. */
export type ImmersivePublicPortalProps = Readonly<{
  token: string
  check?: GuestPageRetry
  /** The public channel marker, kept when the guest switches language. */
  accessArtifactId?: string
  /** The one v2 pack of the page's language. */
  pack: GuestPortalCopy
  immersive: PublicImmersiveLoaderData
  selectedLocale: GuestLocale
  /** Every language the portal offers, in its own order. */
  availableLocales: readonly GuestLocale[]
  googleReview: Readonly<{ status: 'available' | 'unavailable' }>
  skipPrivateRating?: boolean
  /** The signed session's nonce and the guest's response so far. */
  csrfNonce: string
  initialResponse: GuestResponseView | null
  availability: 'available' | 'permission_denied' | 'error'
  /** The instant the server read the page: deadlines are written against it first, then it moves on with the time the page is open (`useGuestClock`). */
  servedAt: string
  actions: GuestResponseActions &
    Readonly<{
      selectSecondaryLink: SelectSecondaryLinkAction
    }>
  onPortalVisit: PortalVisitRecorder
}>

const loadingPage = {
  en: 'Loading…',
  bg: 'Зареждане…',
  es: 'Cargando…',
  it: 'Caricamento…',
  fr: 'Chargement…',
  de: 'Wird geladen…',
} satisfies Record<GuestLocale, string>

export const discardNote = {
  en: [
    'Reloading will delete your unsent note. Copy it first.',
    'Reload and discard note',
  ],
  bg: [
    'При презареждане неизпратеният ви текст ще се изтрие. Копирайте го първо.',
    'Презареждане и изтриване на текста',
  ],
  es: [
    'Al recargar se borrará la nota sin enviar. Cópiela primero.',
    'Recargar y descartar la nota',
  ],
  it: [
    'Ricaricando la pagina perderà la nota non inviata. La copi prima.',
    'Ricarica ed elimina la nota',
  ],
  fr: [
    'Le rechargement effacera votre message non envoyé. Copiez-le d’abord.',
    'Recharger et supprimer le message',
  ],
  de: [
    'Beim Neuladen wird Ihre ungesendete Nachricht gelöscht. Kopieren Sie sie zuerst.',
    'Neu laden und Nachricht verwerfen',
  ],
} satisfies Record<GuestLocale, [string, string]>

type UnconfirmedAction = 'confirm' | 'refresh' | 'rating' | 'remove-note' | 'remove-all'
export type EndedAction = UnconfirmedAction | 'sent'

const visitEnded = {
  en: {
    refresh: 'Your visit ended. Your note was not sent.',
    confirm: 'Your visit ended. We couldn’t confirm whether your note was sent.',
    rating: 'Your visit ended. We couldn’t confirm your rating.',
    'remove-note': 'Your visit ended. We couldn’t confirm removal of your note.',
    'remove-all': 'Your visit ended. We couldn’t confirm removal of your response.',
  },
  bg: {
    refresh: 'Посещението ви приключи. Текстът ви не беше изпратен.',
    confirm:
      'Посещението ви приключи. Не успяхме да потвърдим дали текстът ви е изпратен.',
    rating: 'Посещението ви приключи. Не успяхме да потвърдим оценката ви.',
    'remove-note':
      'Посещението ви приключи. Не успяхме да потвърдим изтриването на текста ви.',
    'remove-all':
      'Посещението ви приключи. Не успяхме да потвърдим изтриването на отговора ви.',
  },
  es: {
    refresh: 'Su visita terminó. No se envió su nota.',
    confirm: 'Su visita terminó. No pudimos confirmar si se envió su nota.',
    rating: 'Su visita terminó. No pudimos confirmar su valoración.',
    'remove-note': 'Su visita terminó. No pudimos confirmar la eliminación de su nota.',
    'remove-all':
      'Su visita terminó. No pudimos confirmar la eliminación de su respuesta.',
  },
  fr: {
    refresh: 'Votre visite est terminée. Votre message n’a pas été envoyé.',
    confirm:
      'Votre visite est terminée. Nous n’avons pas pu confirmer l’envoi de votre message.',
    rating: 'Votre visite est terminée. Nous n’avons pas pu confirmer votre note.',
    'remove-note':
      'Votre visite est terminée. Nous n’avons pas pu confirmer la suppression de votre message.',
    'remove-all':
      'Votre visite est terminée. Nous n’avons pas pu confirmer la suppression de votre réponse.',
  },
  de: {
    refresh: 'Ihr Besuch ist beendet. Ihre Nachricht wurde nicht gesendet.',
    confirm:
      'Ihr Besuch ist beendet. Wir konnten nicht bestätigen, ob Ihre Nachricht gesendet wurde.',
    rating: 'Ihr Besuch ist beendet. Wir konnten Ihre Bewertung nicht bestätigen.',
    'remove-note':
      'Ihr Besuch ist beendet. Wir konnten die Löschung Ihrer Nachricht nicht bestätigen.',
    'remove-all':
      'Ihr Besuch ist beendet. Wir konnten die Löschung Ihrer Antwort nicht bestätigen.',
  },
  it: {
    refresh: 'La visita è terminata. La nota non è stata inviata.',
    confirm: 'La visita è terminata. Non abbiamo potuto confermare l’invio della nota.',
    rating: 'La visita è terminata. Non abbiamo potuto confermare la valutazione.',
    'remove-note':
      'La visita è terminata. Non abbiamo potuto confermare la rimozione della nota.',
    'remove-all':
      'La visita è terminata. Non abbiamo potuto confermare la rimozione della risposta.',
  },
} satisfies Record<GuestLocale, Record<UnconfirmedAction, string>>

const unconfirmedNote = {
  en: 'We couldn’t confirm whether your note was sent. Copy it before reloading, then check whether it arrived.',
  bg: 'Не успяхме да потвърдим дали текстът ви е изпратен. Копирайте го, преди да презаредите страницата, и после проверете дали е получен.',
  es: 'No pudimos confirmar si se envió su nota. Cópiela antes de recargar la página y compruebe si llegó.',
  it: 'Non abbiamo potuto confermare l’invio della nota. La copi prima di ricaricare la pagina, poi verifichi se è arrivata.',
  fr: 'Nous n’avons pas pu confirmer l’envoi de votre message. Copiez-le avant de recharger la page, puis vérifiez s’il est arrivé.',
  de: 'Wir konnten nicht bestätigen, ob Ihre Nachricht gesendet wurde. Kopieren Sie sie vor dem Neuladen und prüfen Sie danach, ob sie angekommen ist.',
} satisfies Record<GuestLocale, string>

type GuestCoverProps = Pick<ImmersivePublicPortalProps, 'immersive' | 'pack'>

/** The heading stays in place during a check. Only the live page offers a language choice. */
function GuestPageCover({
  immersive: { brand, content, presentation },
  pack,
  languageSwitcher,
  children,
}: GuestCoverProps & { languageSwitcher?: ReactNode; children: ReactNode }) {
  return (
    <ImmersiveShell
      presentation={presentation}
      brand={brand}
      heroAlt={{
        value: content.heroAlt.value,
        lang: content.heroAlt.fallbackFrom ?? undefined,
      }}
      lang={pack.locale}
      height="page"
    >
      <GuestHeader
        wordmark={brand.wordmark}
        logo={brand.logo}
        logoAlt={guestCopyText(pack, 'logoAlt', { name: brand.displayName })}
      >
        {languageSwitcher}
      </GuestHeader>
      <GuestTitleBlock
        title={{
          value: content.title.value,
          lang: content.title.fallbackFrom ?? undefined,
        }}
        displayName={brand.displayName}
      />
      {children}
    </ImmersiveShell>
  )
}

type UnsentNote = Readonly<{ text: string; remainingMs: number }>

// The rating extends the signed visit to the response withdrawal deadline.
// Dismissed forms and notes already accepted by the server are never recovered.
function draftRemaining(response: GuestResponseView | null, now: number) {
  if (!canKeepDraft(response)) return 0
  const expiresAt = Date.parse(response?.responseWithdrawalDeadline ?? '')
  return now < expiresAt ? expiresAt - now : 0
}

export function unsentNoteForReload(
  response: GuestResponseView | null,
  field: Pick<HTMLTextAreaElement, 'isConnected' | 'value'> | undefined,
  now: number,
): UnsentNote | undefined {
  if (!field?.isConnected || !field.value.trim()) return undefined
  const remainingMs = draftRemaining(response, now)
  return remainingMs ? { text: field.value, remainingMs } : undefined
}

/** Keep the next visit's own receipt separate from the previous outcome. */
export function GuestVisitEnded({
  immersive,
  pack,
  action,
  onContinue,
}: GuestCoverProps & { action: EndedAction; onContinue: () => void }) {
  return (
    <GuestPageCover immersive={immersive} pack={pack}>
      <ImmersiveResponseStyles />
      <GlassSurface variant="card" className="ih-notice">
        {action === 'sent' ? (
          <SentNote pack={pack} displayName={immersive.brand.displayName} />
        ) : (
          <ImmersiveBanner message={visitEnded[pack.locale][action]} />
        )}
        <button
          type="button"
          className="ih-button ih-button--primary"
          onClick={onContinue}
        >
          {pack.copy.visitNoticeAcknowledge}
        </button>
      </GlassSurface>
    </GuestPageCover>
  )
}

export function GuestPageCheck({
  immersive,
  pack,
  onRetry,
  retrying = false,
  noteUnconfirmed,
  recoverNote,
}: GuestCoverProps & {
  onRetry?: () => void
  retrying?: boolean
  noteUnconfirmed?: boolean
  recoverNote?: () => UnsentNote | undefined
}) {
  const [note, setNote] = useState<UnsentNote>()
  const [unsent, discard] = discardNote[pack.locale]
  const warning = noteUnconfirmed ? unconfirmedNote[pack.locale] : unsent
  useEffect(() => {
    if (!note) return
    const hide = () => setNote(undefined)
    const timeout = setTimeout(hide, note.remainingMs)
    document.addEventListener('visibilitychange', hide)
    return () => {
      clearTimeout(timeout)
      document.removeEventListener('visibilitychange', hide)
    }
  }, [note])
  const retry = () => {
    const draft = !note && recoverNote?.()
    if (draft) setNote(draft)
    else onRetry?.()
  }

  return (
    <GuestPageCover immersive={immersive} pack={pack}>
      <ImmersiveResponseStyles />
      <GlassSurface variant="card" className="ih-notice">
        {onRetry ? (
          <>
            <p role="alert" className="ih-card-body">
              {note ? warning : pack.copy.errorGeneric}
            </p>
            {note && (
              <textarea
                readOnly
                className="ih-note__field"
                rows={4}
                aria-label={pack.copy.noteLabel}
                value={note.text}
              />
            )}
            <button
              type="button"
              className="ih-button ih-button--primary"
              disabled={retrying}
              aria-busy={retrying}
              key={note ? 'discard' : 'retry'}
              onClick={retry}
            >
              {retrying
                ? loadingPage[pack.locale]
                : note
                  ? discard
                  : pack.copy.unavailableRetry}
            </button>
          </>
        ) : (
          <p role="status" className="ih-card-body">
            {loadingPage[pack.locale]}
          </p>
        )}
      </GlassSurface>
    </GuestPageCover>
  )
}

/** A tenant that cannot take a response, and a failed read, read the same to a guest. */
const AVAILABILITY = {
  available: 'available',
  permission_denied: 'unavailable',
  error: 'unavailable',
} as const

/**
 * The live guest page of a schema version 3 or 4 portal: the Immersive Hub bound to
 * its token. The header, title, response area, Linktree and footer are the
 * pure pieces slices 12 to 17 built; this wires them to the session, to the
 * server actions and to visit recording, and chooses nothing about how they look.
 *
 * Every tile navigates through the click route and counts a tap in the
 * background, independently of the response state.
 */
export function ImmersivePublicPortal(props: ImmersivePublicPortalProps) {
  const { token, pack, immersive, selectedLocale } = props
  const { brand, content } = immersive
  const session = useGuestResponse({
    token,
    csrfNonce: props.csrfNonce,
    initialResponse: props.initialResponse,
    googleReviewAvailable: props.googleReview.status === 'available',
    availability: AVAILABILITY[props.availability],
    actions: props.actions,
  })
  const { csrfNonce, yourResponse, ...response } = session
  const { now, readNow } = useGuestClock(props.servedAt, session.response)
  const noteForm = useRef<WeakRef<HTMLFormElement> | null>(null)
  // Activity suspends the form's visibility listener. End a reveal here
  // before covering the page so recovery always needs a new gesture.
  const [revealed, setRevealed] = useState(false)
  if (revealed && (props.check || session.pending)) setRevealed(false)
  const canRecover =
    props.check?.stale && canKeepDraft(session.response) && !session.pending
  const recoverNote = () =>
    unsentNoteForReload(
      session.response,
      noteForm.current?.deref()?.querySelector('textarea') ?? undefined,
      readNow(),
    )

  const portal = (
    <GuestPageCover
      immersive={immersive}
      pack={pack}
      languageSwitcher={
        <GuestLanguageSwitcher
          locales={props.availableLocales}
          selectedLocale={selectedLocale}
          token={token}
          accessArtifactId={props.accessArtifactId}
          copy={pack.copy}
        />
      }
    >
      <ImmersiveResponseView
        {...response}
        skipPrivateRating={props.skipPrivateRating}
        pack={pack}
        displayName={brand.displayName}
        yourResponse={{
          ...yourResponse,
          clock: { now, timeZone: immersive.timeZone },
        }}
      />
      <ImmersiveLinktree
        enabled={immersive.linktree.enabled}
        title={content.linktreeTitle}
        defaultTitle={pack.copy.linktreeDefaultTitle}
        links={immersive.links}
        hrefFor={(linkId) => trackedLinkHref(token, linkId)}
        countTap={bindLinkTapCounter({
          token,
          csrfNonce,
          selectSecondaryLink: props.actions.selectSecondaryLink,
        })}
      />
      <ImmersiveFooter
        copy={immersiveFooterCopy(pack, brand.displayName)}
        scopeKey={token}
        sessionKey={csrfNonce}
        onPortalVisit={props.onPortalVisit}
      />
    </GuestPageCover>
  )

  // The signed session and its rating live here even when the last read had
  // no receipt. Keep the form mounted, but never reveal an unchecked receipt.
  return (
    <>
      {props.check && (
        <GuestPageCheck
          key={canRecover ? 'unsent' : 'checking'}
          immersive={immersive}
          pack={pack}
          onRetry={props.check.onRetry}
          retrying={props.check.retrying || session.pending}
          noteUnconfirmed={props.check.noteUnconfirmed}
          recoverNote={canRecover ? recoverNote : undefined}
        />
      )}
      <Activity mode={props.check ? 'hidden' : 'visible'}>
        <GuestNoteField
          value={{
            revealed,
            setRevealed,
            remember: (form) => {
              noteForm.current = new WeakRef(form)
            },
            remaining: () => draftRemaining(session.response, readNow()),
          }}
        >
          {portal}
        </GuestNoteField>
      </Activity>
    </>
  )
}
