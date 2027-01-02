import type { ReactNode } from 'react'
import { DropdownMenuItem } from '#/components/ui/dropdown-menu'
import { Link } from '@tanstack/react-router'
import { FileText, RotateCcw } from 'lucide-react'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { Button } from '#/components/ui/button'
import { cn } from '#/shared/class-names/utils'
import { AiUnavailableReason, ReplyAiMenu, type ReplyAiMenuProps } from './reply-ai-menu'
import type { ReplySuggestionFixTarget } from './reply-suggestion-contract'
import {
  ReplyTemplateButton,
  ReplyTemplateMenuItems,
  type ReplyTemplateButtonProps,
  type ReplyTemplateMenuItemsProps,
} from './reply-template-menu'
import { useRetryCountdown } from './use-retry-countdown'

type SuggestionMode = 'ai' | 'template'

/**
 * Everything the AI menu, the template button and the template items take,
 * minus what is derived here, plus the draft's own actions and the error line
 * with its fix. One value feeds all three exports.
 */
export type ReplySuggestionProps = Omit<
  ReplyAiMenuProps & ReplyTemplateButtonProps & ReplyTemplateMenuItemsProps,
  'isPrimary' | 'draftItems' | 'unavailableReasonId' | 'open' | 'onOpenChange'
> &
  Readonly<{
    primaryMode: SuggestionMode
    hasAiDraft: boolean
    bodyWordCount?: number
    onShorter?: () => void
    aiError: string | null
    /** Our own AI capacity is busy until this instant (`use-reply-suggestion.ts`). */
    aiBusyUntil: number | null
    /** The refusal leaves the governed template as an explicit alternative. */
    aiOffersTemplate: boolean
    onUseTemplateInstead: () => void
    templateError: string | null
    errorFixTarget?: ReplySuggestionFixTarget | null
    onRetryAi?: () => void
  }>

/** `Shorter` and `Try again`, for an adopted AI draft. */
function DraftActionItems(props: ReplySuggestionProps) {
  const disabled = props.disabled || props.aiDisabled
  return (
    <>
      {(props.bodyWordCount ?? 0) > 12 && (
        <DropdownMenuItem disabled={disabled} onSelect={() => props.onShorter?.()}>
          Shorter
        </DropdownMenuItem>
      )}
      <DropdownMenuItem
        disabled={disabled}
        onSelect={() => void props.onRequestAi(undefined, 'try_again')}
      >
        Try again
      </DropdownMenuItem>
    </>
  )
}

/**
 * The first tool of the reply's row. `primaryMode` is `template` whenever the
 * review has no text or too little of it for AI (`reply-editor-compose.tsx`,
 * `usesTemplatePath`), and then the template is one tap and there is no AI
 * button to grey out.
 */
export function ReplySuggestionTool(
  props: ReplySuggestionProps &
    Pick<ReplyAiMenuProps, 'open' | 'onOpenChange'> &
    Readonly<{ unavailableReasonId: string }>,
) {
  if (props.primaryMode === 'template') return <ReplyTemplateButton {...props} />
  // On an adopted AI draft a tone rewrites it at once; elsewhere it only sets
  // the tone of the next draft.
  const rewrites = props.hasAiDraft && !props.aiDisabled
  return (
    <ReplyAiMenu
      {...props}
      isPrimary
      onToneChange={
        rewrites ? (tone) => void props.onRequestAi(tone, 'tone') : props.onToneChange
      }
      draftItems={props.hasAiDraft ? <DraftActionItems {...props} /> : undefined}
    />
  )
}

/** The template items of the reply's More menu. */
export function ReplySuggestionMoreItems(props: ReplySuggestionProps) {
  return <ReplyTemplateMenuItems {...props} />
}

/** Why the first tool cannot be used, or why it is not AI. */
export function unavailableToolReason(
  props: Pick<
    ReplySuggestionProps,
    'primaryMode' | 'templateUnavailableReason' | 'aiUnavailableReason'
  >,
): string | null {
  // Where the template is the first tool, what stops IT comes before why AI is
  // not offered: it is the one the manager can do something about.
  return (
    (props.primaryMode === 'template' ? props.templateUnavailableReason : null) ??
    props.aiUnavailableReason
  )
}

/**
 * The lines under the row: why the first tool cannot be used or why it is not
 * AI, that a template is loading, and what went wrong with the last draft or
 * template, with its fix.
 */
export function ReplySuggestionNotices(
  props: ReplySuggestionProps &
    Readonly<{ unavailableReasonId: string; showUnavailableReason: boolean }>,
) {
  const reason = unavailableToolReason(props)
  return (
    <>
      {props.showUnavailableReason && reason && (
        <AiUnavailableReason id={props.unavailableReasonId}>{reason}</AiUnavailableReason>
      )}
      {/* One region, always mounted, holding its message conditionally. A live
          region has to be in the document — and in the accessibility tree —
          before its text changes for a reader to be told; one inserted along
          with its first message is announced by nobody. `empty:sr-only` is what
          makes that free on a `flex-wrap` row: with nothing to say the element
          is truly empty, and `sr-only` takes it out of FLOW — so it costs
          neither a wrapped line nor a gap — rather than out of the TREE, which
          is what `hidden` would have done. */}
      <div
        role="status"
        className={cn(
          'basis-full px-1.5 text-xs empty:sr-only',
          // Busy is our own capacity, not a failure: it reads as a wait.
          props.aiBusyUntil != null && !props.templateError
            ? 'text-muted-foreground'
            : 'text-negative',
        )}
      >
        {props.isLoadingTemplate && (
          <p className="text-muted-foreground">Loading template…</p>
        )}
        {(props.templateError || props.aiError) && <SuggestionErrorLine {...props} />}
      </div>
    </>
  )
}

/**
 * The settings that stop a draft: what someone who can change one is offered, and what
 * anyone else is told to ask for.
 */
const SUGGESTION_FIX = {
  public_display_name: {
    permission: 'portal.admin',
    to: '/properties/$propertyId/settings/profile',
    action: 'Set the public display name',
    askAdmin: 'Ask an account admin to set this property’s public display name.',
  },
  ai_settings: {
    permission: 'ai.manage',
    to: '/properties/$propertyId/settings/ai',
    action: 'Turn on AI replies',
    askAdmin: 'Ask an account admin to enable AI reply drafting for this property.',
  },
  ai_notice: {
    permission: 'ai.manage',
    to: '/properties/$propertyId/settings/ai',
    action: 'Review the AI notice',
    askAdmin: 'Ask an account admin to confirm it.',
  },
} as const satisfies Record<ReplySuggestionFixTarget, unknown>

/** The link to the setting, or whom to ask for it. */
export function useSuggestionFix({
  errorFixTarget,
  propertyId,
}: Pick<ReplySuggestionProps, 'errorFixTarget' | 'propertyId'>): Readonly<{
  link: ReactNode
  askAdmin: string | null
}> {
  const { can } = usePermissions()
  if (errorFixTarget == null) return { link: null, askAdmin: null }
  const fix = SUGGESTION_FIX[errorFixTarget]
  if (!can(fix.permission)) return { link: null, askAdmin: fix.askAdmin }
  return {
    link: (
      <Link to={fix.to} params={{ propertyId }}>
        {fix.action}
      </Link>
    ),
    askAdmin: null,
  }
}

type SuggestionErrorLineProps = Pick<
  ReplySuggestionProps,
  | 'templateError'
  | 'aiError'
  | 'aiBusyUntil'
  | 'aiOffersTemplate'
  | 'onUseTemplateInstead'
  | 'errorFixTarget'
  | 'propertyId'
  | 'disabled'
  | 'aiDisabled'
  | 'onRequestAi'
  | 'onRetryAi'
>

/**
 * The row's error line: what went wrong, the choices a refusal leaves, and the
 * fix. It is the CONTENT of the row's status region, which stays mounted without it.
 */
function SuggestionErrorLine(props: SuggestionErrorLineProps) {
  const { link, askAdmin } = useSuggestionFix(props)
  return (
    <>
      {props.templateError && <p>{props.templateError}</p>}
      {props.aiError && <p>{props.aiError}</p>}
      {(props.aiBusyUntil != null || props.aiOffersTemplate) && (
        // A refusal is never answered with a substitute: the manager
        // chooses between waiting for AI and the governed template.
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
          {props.aiBusyUntil != null && (
            <RetryAfterButton
              key={props.aiBusyUntil}
              retryAtEpochMillis={props.aiBusyUntil}
              disabled={props.disabled || props.aiDisabled}
              onRetry={
                props.onRetryAi ?? (() => void props.onRequestAi(undefined, 'try_again'))
              }
            />
          )}
          {props.aiOffersTemplate && (
            <Button
              type="button"
              size="xs"
              touch
              variant="link"
              className="px-0"
              disabled={props.disabled}
              onClick={props.onUseTemplateInstead}
            >
              <FileText aria-hidden="true" />
              Use a template instead
            </Button>
          )}
        </div>
      )}
      {link && (
        <Button asChild size="xs" touch variant="link">
          {link}
        </Button>
      )}
      {askAdmin && <p>{askAdmin}</p>}
    </>
  )
}

function RetryAfterButton(
  props: Readonly<{
    retryAtEpochMillis: number
    disabled: boolean
    onRetry: () => void
  }>,
) {
  const seconds = useRetryCountdown(props.retryAtEpochMillis)
  return (
    <Button
      type="button"
      size="xs"
      touch
      variant="link"
      className="px-0"
      disabled={props.disabled || seconds > 0}
      onClick={props.onRetry}
    >
      <RotateCcw aria-hidden="true" />
      {seconds > 0 ? (
        <span>
          Try again in <span className="tabular-nums">{seconds}s</span>
        </span>
      ) : (
        'Try again'
      )}
    </Button>
  )
}
