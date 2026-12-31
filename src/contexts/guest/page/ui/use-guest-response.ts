import { useState } from 'react'
import type { GuestResponseView } from '#/contexts/guest/responses/contracts'
import { useActionMutation } from '#/components/hooks/use-action-mutation'
import {
  buildGuestResponseHandlers,
  type GuestResponseActions,
} from './guest-response-actions'
import type {
  ImmersiveResponseFailure,
  ImmersiveResponseNotice,
  ImmersiveResponseViewProps,
} from '#/contexts/guest/page/ui/public-portal/immersive/immersive-response-types'

// One signed visit permits one rating, one correction, one note and
// withdrawals. A slower read or write must not undo any of those events.
export function latestGuestReceipt(
  current: GuestResponseView | null,
  incoming: GuestResponseView | null,
) {
  if (!current || !incoming || incoming.status === 'deleted') return incoming
  if (
    current.status === 'deleted' ||
    (current.correctedAt && !incoming.correctedAt) ||
    (current.feedbackSubmittedAt && !incoming.feedbackSubmittedAt) ||
    (current.feedbackWithdrawnAt && !incoming.feedbackWithdrawnAt)
  )
    return current
  return incoming
}

/** The part of the response view's props the session decides; the page adds the pack and the name. */
export type ImmersiveSessionProps = Omit<
  ImmersiveResponseViewProps,
  'pack' | 'displayName' | 'yourResponse'
> &
  Readonly<{
    /** The session's current nonce: a tile's tap counter is bound to it. */
    csrfNonce: string
    /** The handlers "Your response" binds; the page adds the clock. */
    yourResponse: Omit<NonNullable<ImmersiveResponseViewProps['yourResponse']>, 'clock'>
  }>

/**
 * Binds the guest's actions to a session and returns the response view's props:
 * the response, the nonce a start-over rotates, the message to show and the
 * handlers. The state lives here and the calls in `buildGuestResponseHandlers`,
 * so the view never sees an action.
 */
export function useGuestResponse(
  input: Readonly<{
    token: string
    csrfNonce: string
    initialResponse: GuestResponseView | null
    googleReviewAvailable: boolean
    availability: ImmersiveResponseViewProps['availability']
    actions: GuestResponseActions
  }>,
): ImmersiveSessionProps {
  const [response, setResponse] = useState(input.initialResponse)
  const [checked, setChecked] = useState(input.initialResponse)
  // Corrections and withdrawals in another tab keep the same session key.
  // Refresh the receipt in place so an unchanged visit keeps its open form.
  if (checked !== input.initialResponse) {
    setChecked(input.initialResponse)
    setResponse(latestGuestReceipt(response, input.initialResponse))
  }
  const [csrfNonce, setCsrfNonce] = useState(input.csrfNonce)
  const [failure, setFailure] = useState<
    ImmersiveResponseFailure | 'first-rating' | null
  >(null)
  const [notice, setNotice] = useState<ImmersiveResponseNotice | null>(null)
  // The route hands in a composed callback for start-over (it also refreshes
  // the route's cache), so it is wrapped here to report whether it is pending.
  const startNewResponse = useActionMutation(input.actions.startNewResponse)
  const actions = { ...input.actions, startNewResponse }
  const pending = Object.values(actions).some((action) => action.isPending === true)

  const handlers = buildGuestResponseHandlers({
    actions,
    token: input.token,
    csrfNonce,
    googleReviewAvailable: input.googleReviewAvailable,
    currentResponse: response,
    setResponse: (next) => setResponse((previous) => latestGuestReceipt(previous, next)),
    setCsrfNonce,
    setFailure: (next) =>
      setFailure(next === 'rating' && !response ? 'first-rating' : next),
    setNotice,
    navigate: (url) => window.location.assign(url),
  })

  // A verified receipt wins over a lost mutation response, even if the
  // error handler finishes after the read or the read resumes on reconnect.
  const removed = failure === 'remove-note' && response?.feedbackWithdrawnAt
  const visibleFailure =
    failure === 'first-rating' ? (response ? null : 'rating') : failure

  return {
    csrfNonce,
    availability: input.availability,
    response,
    googleReviewAvailable: input.googleReviewAvailable,
    pending,
    failure: removed ? null : visibleFailure,
    notice: removed ? 'note-removed' : notice,
    yourResponse: {
      onChangeRating: handlers.onChangeRating,
      onRemoveNote: handlers.onRemoveNote,
      onRemoveResponse: handlers.onRemoveResponse,
      onStartOver: handlers.onStartOver,
    },
    onSubmitRating: handlers.onSubmitRating,
    onSubmitNote: handlers.onSubmitNote,
    onGoogleReview: handlers.onGoogleReview,
  }
}
