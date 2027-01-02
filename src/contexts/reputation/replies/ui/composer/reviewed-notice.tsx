// What the reviewed reply box tells the manager about the saved reply and the review, over
// the text, with the choices that only they can make.
import { Alert, AlertDescription } from '#/components/ui/alert'
import { Button } from '#/components/ui/button'
import { cn } from '#/shared/class-names/utils'
import { useIsWritingView } from './composer-presentation'
import type { ReviewedBase } from './reviewed-acknowledgement'
import type { ReviewedSession } from './use-reviewed-editor'

export const NOTICE = {
  guest:
    'The customer changed the review. Read the new review and rating above before continuing.',
  reply: 'The saved reply changed while you were editing. Choose which words to review.',
  unavailable: 'We couldn’t verify the latest review. Your words are still here.',
  review_only:
    'These words are for review only. Edit them or choose a new suggestion to save a reply.',
  load: 'We couldn’t confirm the template load. Check the latest saved reply before continuing.',
  retry: 'We couldn’t confirm the save. Try saving again or check the latest reply.',
  preview: 'That preview is no longer available. Request another one.',
  submit: 'We couldn’t send the reply. Check the saved draft before trying again.',
  access: 'Access to this review changed.',
} as const

const WITHDRAWN =
  'This wording is no longer available. Edit it or choose a new suggestion before sending.'

/** The saved words came from a suggestion that may no longer be sent. */
function isWithdrawn({ base, dirty }: ReviewedSession['state']): boolean {
  return base.screen.action?.staleSelection === true && !dirty
}

/** Why the words cannot be sent as they are saved. Typing over them answers it. */
export function savedTextProblem(state: ReviewedSession['state']): string | null {
  if (isWithdrawn(state)) return WITHDRAWN
  const warnings = state.base.reply?.warnings ?? []
  // The repair stands under the text, which fills a low view.
  return warnings.length > 0 && !state.dirty
    ? 'Check the highlighted details below the reply before sending.'
    : null
}

export function ReviewNotice({
  live,
  displayed,
}: {
  live: ReviewedSession
  displayed: ReviewedBase['screen'] | null
}) {
  const isWriting = useIsWritingView()
  const { editor, state } = live
  const { problem, busy } = state
  const stale = isWithdrawn(state)
  if (!problem && !stale) return null
  // The writing view says these in its message line: they need no decision.
  if (isWriting && (problem === null || problem === 'retry' || problem === 'preview'))
    return null
  const review = problem && problem !== 'access' && problem !== 'preview'
  // As wide as the notice: by itself a choice stands in the narrow column of the icon.
  const placeOfChoices = isWriting ? 'col-span-full mt-2 justify-self-start' : undefined
  return (
    <div className={isWriting ? 'px-4 pt-2' : 'px-3 pt-2'}>
      <Alert variant="warning">
        <AlertDescription>{problem ? NOTICE[problem] : WITHDRAWN}</AlertDescription>
        {review && !displayed && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className={placeOfChoices}
            disabled={!!busy}
            onClick={() => void editor.reviewLatest(true, null)}
          >
            Refresh review
          </Button>
        )}
        {review && displayed && (
          <div className={cn('flex flex-wrap gap-2', placeOfChoices)}>
            {problem !== 'review_only' && problem !== 'retry' && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!!busy}
                onClick={() => void editor.reviewLatest(true, displayed)}
              >
                {problem === 'guest'
                  ? 'I reviewed the changes'
                  : 'Keep my text for review'}
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={!!busy}
              onClick={() => void editor.reviewLatest(false, displayed)}
            >
              Use latest saved reply
            </Button>
          </div>
        )}
      </Alert>
    </div>
  )
}
