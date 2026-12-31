import { useEffect, useRef, type RefObject } from 'react'
import type { GuestResponseView } from '#/contexts/guest/responses/contracts'
import { GlassSurface } from './glass-surface'
import { ImmersiveAfterRating } from './immersive-after-rating'
import { ImmersiveRatingCard } from './immersive-rating-card'
import { ImmersiveGoogleCard } from './immersive-google-card'
import { ImmersiveRemovedResponse } from './immersive-removed-response'
import type { ImmersiveResponseViewProps } from './immersive-response-types'
import {
  IMMERSIVE_RESPONSE_CSS,
  IMMERSIVE_RESPONSE_STYLE_HREF,
} from './immersive-response-styles'

export type {
  ImmersiveResponseFailure,
  ImmersiveResponseNotice,
  ImmersiveResponseViewProps,
  YourResponseActions,
} from './immersive-response-types'

export function ImmersiveResponseStyles() {
  return (
    <style href={IMMERSIVE_RESPONSE_STYLE_HREF} precedence="default">
      {IMMERSIVE_RESPONSE_CSS}
    </style>
  )
}

/**
 * The response area of the Immersive Hub, a pure view of its props. Before a
 * rating it is the rating card, or the Google card on a published direct
 * Portal with Google available. After one it is, in this order and at every
 * rating: the receipt strip, the Google card, the private note card when the
 * server says the guest may write one (`privateFeedbackEligible`) and the
 * Portal still collects notes, and "Your response". An existing note stays
 * visible. The threshold is the server's; the view never compares a rating.
 *
 * It binds no action: the container hands in the finished
 * state, which is what lets a preview, a story and the anti-gating test render
 * the markup a guest gets.
 */
export function ImmersiveResponseView(props: ImmersiveResponseViewProps) {
  return (
    <>
      <ImmersiveResponseStyles />
      <ResponseBody {...props} />
    </>
  )
}

/** Where the guest is in the response: the part of the page that is on screen. */
type Stage = 'arrival' | 'rated' | 'removed'

function stageOf(response: GuestResponseView | null): Stage {
  if (response === null) return 'arrival'
  if (response.dropped) return 'rated'
  return response.status === 'deleted' || response.rating === null ? 'removed' : 'rated'
}

/**
 * An action that replaces the part of the page the guest was in takes their
 * focus with it, and a live region that arrives already holding its words is
 * often not read out. So focus follows the guest to what replaced it, and the
 * screen reader reads it on arrival: a rating sent goes to the receipt heading,
 * "Start over" to the page's "ready for the next guest" line, and a removed
 * response to the heading of its notice. A page that loads in any of these
 * keeps focus where it is.
 */
function useFocusOnStageChange(stage: Stage) {
  const receiptHeading = useRef<HTMLHeadingElement>(null)
  const startedOver = useRef<HTMLParagraphElement>(null)
  const removedHeading = useRef<HTMLHeadingElement>(null)
  const previous = useRef(stage)

  useEffect(() => {
    if (previous.current !== stage) {
      const target = {
        rated: receiptHeading,
        arrival: startedOver,
        removed: removedHeading,
      }[stage]
      target.current?.focus()
    }
    previous.current = stage
  }, [stage])

  return { receiptHeading, startedOver, removedHeading }
}

function ResponseBody(props: ImmersiveResponseViewProps) {
  const { pack, response, availability = 'available' } = props
  const stage = stageOf(response)
  const { receiptHeading, startedOver, removedHeading } = useFocusOnStageChange(stage)

  if (response === null && props.skipPrivateRating && props.googleReviewAvailable) {
    return (
      <div className="ih-response" data-ih-response="direct">
        <StartedOverNotice pack={pack} notice={props.notice} focusRef={startedOver} />
        <ImmersiveGoogleCard
          pack={pack}
          displayName={props.displayName}
          available
          direct
          pending={props.pending === true}
          openFailed={props.failure === 'google'}
          onOpen={props.onGoogleReview}
        />
      </div>
    )
  }
  if (availability === 'loading') {
    return (
      <GlassSurface
        variant="card"
        as="section"
        aria-busy="true"
        className="ih-placeholder"
      >
        <div className="ih-placeholder__line" />
        <div className="ih-placeholder__block" />
      </GlassSurface>
    )
  }
  if (availability === 'unavailable') {
    return (
      <GlassSurface variant="card" as="section" role="status" className="ih-notice">
        <h2 className="ih-display ih-card-title">{pack.copy.ratingUnavailableTitle}</h2>
        <p className="ih-card-body">{pack.copy.ratingUnavailableBody}</p>
      </GlassSurface>
    )
  }
  if (
    !response?.dropped &&
    (response?.status === 'deleted' || response?.rating === null)
  ) {
    return (
      <ImmersiveRemovedResponse
        pack={pack}
        response={response}
        pending={props.pending === true}
        failed={props.failure === 'start-over'}
        headingRef={removedHeading}
        onStartOver={props.yourResponse?.onStartOver}
      />
    )
  }
  if (response === null) {
    return (
      <div className="ih-response" data-ih-response="arrival">
        <StartedOverNotice pack={pack} notice={props.notice} focusRef={startedOver} />
        <ImmersiveRatingCard
          pack={pack}
          displayName={props.displayName}
          pending={props.pending === true}
          saveFailed={props.failure === 'rating'}
          onSubmit={props.onSubmitRating}
        />
      </div>
    )
  }
  return (
    <ImmersiveAfterRating
      {...props}
      response={response}
      rating={response.rating}
      receiptHeading={receiptHeading}
    />
  )
}

function StartedOverNotice({
  pack,
  notice,
  focusRef,
}: Pick<ImmersiveResponseViewProps, 'pack' | 'notice'> & {
  focusRef: RefObject<HTMLParagraphElement | null>
}) {
  if (notice !== 'started-over' && notice !== 'started-over-after-removal') return null
  return (
    <p role="status" tabIndex={-1} ref={focusRef} className="ih-yr__ready">
      {notice === 'started-over'
        ? pack.copy.startOverDone
        : pack.copy.startOverDoneAfterRemoval}
    </p>
  )
}
