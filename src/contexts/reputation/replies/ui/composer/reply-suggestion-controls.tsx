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
  'isPrimary' | 'draftItems' | 'unavailableReasonId'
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
  props: ReplySuggestionProps & Readonly<{ unavailableReasonId: string }>,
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

/**
 * The lines under the row: why the first tool cannot be used or why it is not
 * AI, that a template is loading, and what went wrong with the last draft or
 * template, with its fix.
 */
export function ReplySuggestionNotices(
  props: ReplySuggestionProps &
    Readonly<{ unavailableReasonId: string; showUnavailableReason: boolean }>,
) {
  // Where the template is the first tool, what stops IT comes before why AI is
  // not offered: it is the one the manager can do something about.
  const reason =
    (props.primaryMode === 'template' ? props.templateUnavailableReason : null) ??
    props.aiUnavailableReason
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
 * The fixes made on the Property's AI settings page: what an account admin is
 * offered, and what anyone else is told to ask for.
 */
const AI_SETTINGS_FIX: Readonly<
  Record<
    Exclude<ReplySuggestionFixTarget, 'public_display_name'>,
    Readonly<{ action: string; askAdmin: string }>
  >
> = {
  ai_settings: {
    action: 'Turn on AI replies',
    askAdmin: 'Ask an account admin to enable AI reply drafting for this property.',
  },
  ai_notice: {
    action: 'Review the AI notice',
    askAdmin: 'Ask an account admin to confirm the updated AI notice.',
  },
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
 * fix. It reads the two permissions itself because only the fix links need
 * them — a manager who cannot reach the setting is told who can. It is the
 * CONTENT of the row's status region, which stays mounted without it.
 */
function SuggestionErrorLine(props: SuggestionErrorLineProps) {
  const { can } = usePermissions()
  const canManagePortalBrand = can('portal.admin')
  const canManageAi = can('ai.manage')
  const aiSettingsFix =
    props.errorFixTarget == null || props.errorFixTarget === 'public_display_name'
      ? null
      : AI_SETTINGS_FIX[props.errorFixTarget]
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
      {props.errorFixTarget === 'public_display_name' &&
        (canManagePortalBrand ? (
          <Button asChild size="xs" touch variant="link">
            <Link
              to="/properties/$propertyId/settings/profile"
              params={{ propertyId: props.propertyId }}
            >
              Set the public display name
            </Link>
          </Button>
        ) : (
          <p>Ask an account admin to set this property&rsquo;s public display name.</p>
        ))}
      {aiSettingsFix &&
        (canManageAi ? (
          <Button asChild size="xs" touch variant="link">
            <Link
              to="/properties/$propertyId/settings/ai"
              params={{ propertyId: props.propertyId }}
            >
              {aiSettingsFix.action}
            </Link>
          </Button>
        ) : (
          <p>{aiSettingsFix.askAdmin}</p>
        ))}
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
