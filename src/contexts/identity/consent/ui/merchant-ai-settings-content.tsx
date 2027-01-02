import { SectionTitle } from '#/components/ui/section-title'
import type {
  CurrentMerchantAiCapability,
  MerchantAiState,
} from '#/contexts/identity/public-api'
import type { MerchantAiNoticeDto } from '#/contexts/identity/consent/merchant-ai-notice.contracts'
import { Alert, AlertDescription, AlertTitle } from '#/components/ui/alert'
import { ChevronDown, MessagesSquare, PenLine } from 'lucide-react'
import { HumanReviewNotice } from './merchant-ai-read-only-card'
import { Button } from '#/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#/components/ui/collapsible'
import { Checkbox } from '#/components/ui/checkbox'
import { ConsentCheckbox } from '#/components/forms/consent-checkbox'
import { Field, FieldGroup, FieldLabel } from '#/components/ui/field'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { MerchantAiDataHandling } from './merchant-ai-data-handling'
import { FormErrorBanner } from '#/components/forms/form-error-banner'
import { TouchInlineLink } from '#/components/ui/inline-touch-link'

export type MerchantAiPropertyOption = Readonly<{
  id: string
  name: string
  defaultReplyLanguage?: string | null
  googleBindingState:
    | 'unbound'
    | 'account_confirmation_required'
    | 'active'
    | 'disconnected'
}>

function MerchantAiGoogleSourceUnavailable() {
  const { can } = usePermissions()
  const canManageGoogleConnection = can('integration.manage')
  const canConfirmGoogleProperty = can('property.import_gbp_v2')

  return (
    <Alert variant="warning">
      <AlertTitle>Google source unavailable</AlertTitle>
      <AlertDescription>
        <p>
          Connect and confirm this property&apos;s Google Business Profile before enabling
          AI features. Existing authorization can still be turned off.
        </p>
        {canManageGoogleConnection || canConfirmGoogleProperty ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {canManageGoogleConnection ? (
              <TouchInlineLink to="/settings/integrations" className="text-xs">
                Open Google integrations
              </TouchInlineLink>
            ) : null}
            {canConfirmGoogleProperty ? (
              <TouchInlineLink to="/properties/import-google" className="text-xs">
                Review property import
              </TouchInlineLink>
            ) : null}
          </div>
        ) : null}
        {!canManageGoogleConnection || !canConfirmGoogleProperty ? (
          <p>
            Ask an account admin to connect Google and confirm this property&apos;s
            Business Profile.
          </p>
        ) : null}
      </AlertDescription>
    </Alert>
  )
}

export function MerchantAiSettingsContent({
  propertyName,
  sourceActive,
  paused,
  selectionChanged,
  state,
  notice,
  selectedCapabilities,
  acknowledged,
  pending,
  errorMessage,
  onToggleCapability,
  onAcknowledgedChange,
}: Readonly<{
  propertyName: string
  sourceActive: boolean
  paused?: boolean
  selectionChanged: boolean
  state: MerchantAiState
  notice: MerchantAiNoticeDto
  selectedCapabilities: ReadonlyArray<CurrentMerchantAiCapability>
  acknowledged: boolean
  pending: boolean
  errorMessage: string | null
  onToggleCapability: (capability: CurrentMerchantAiCapability, checked: boolean) => void
  onAcknowledgedChange: (acknowledged: boolean) => void
}>) {
  const isEnabled = state === 'enabled'
  const noticeForReference = isEnabled && !selectionChanged && !paused
  const showsInitialEnablement = state === 'disabled' || state === 'revoked'
  const { payload } = notice
  const proposed = payload.capabilities.filter(({ id }) =>
    selectedCapabilities.includes(id),
  )
  const fullNotice = (
    <div className="min-w-0 space-y-4">
      <div className="space-y-2">
        <SectionTitle>{payload.title}</SectionTitle>
        <p className="text-sm text-muted-foreground">{payload.summary}</p>
      </div>
      <MerchantAiDataHandling notice={notice} />
    </div>
  )
  return (
    <div className="flex min-w-0 flex-col gap-5">
      {!sourceActive ? <MerchantAiGoogleSourceUnavailable /> : null}
      {showsInitialEnablement ? (
        <p className="text-sm text-muted-foreground">
          Enabling AI turns on all the features below. You can change them individually
          afterward.
        </p>
      ) : null}

      <FieldGroup data-slot="checkbox-group" className="divide-y border-b">
        {payload.capabilities.map((capability) => {
          const checked =
            showsInitialEnablement || selectedCapabilities.includes(capability.id)
          const Icon = capability.id === 'review_analysis' ? MessagesSquare : PenLine
          return (
            <Field
              key={capability.id}
              orientation="horizontal"
              data-disabled={!isEnabled}
              className="py-3"
            >
              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent text-link">
                <Icon className="size-4" aria-hidden="true" />
              </span>
              <FieldLabel htmlFor={`merchant-ai-${capability.id}`}>
                <span className="flex min-w-0 flex-col gap-1">
                  <span>{capability.title}</span>
                  <span className="text-sm font-normal text-muted-foreground">
                    {capability.description}
                  </span>
                </span>
              </FieldLabel>
              <Checkbox
                id={`merchant-ai-${capability.id}`}
                checked={checked}
                disabled={!isEnabled || pending}
                onCheckedChange={(next) =>
                  onToggleCapability(capability.id, next === true)
                }
              />
            </Field>
          )
        })}
      </FieldGroup>

      {isEnabled && selectionChanged ? (
        <Alert variant="warning" role="status">
          <AlertTitle>Unsaved change</AlertTitle>
          <AlertDescription>
            {proposed.length === 0
              ? 'Select a feature or use Turn off AI features to stop all of them.'
              : `After you save, ${propertyName} will allow ${proposed.map(({ title }) => title).join(' and ')}.`}
          </AlertDescription>
        </Alert>
      ) : null}

      {/* Every path that can grant or change access shows the served notice
          in full before the acknowledgement. */}
      {noticeForReference ? (
        <Collapsible>
          <CollapsibleTrigger asChild>
            <Button type="button" variant="ghost">
              Read the full notice <ChevronDown aria-hidden="true" />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="pt-4">{fullNotice}</CollapsibleContent>
        </Collapsible>
      ) : (
        fullNotice
      )}
      <HumanReviewNotice />
      {/* A notice kept for reference leaves nothing to agree to. */}
      {noticeForReference ? null : (
        <ConsentCheckbox
          id="merchant-ai-acknowledgement"
          className={acknowledged ? 'bg-accent' : undefined}
          checked={acknowledged}
          disabled={pending}
          onCheckedChange={onAcknowledgedChange}
          description="Required to enable or change AI features. RepKey records who agreed and the notice version they read. Turning features off does not need it."
        >
          I have read this notice and agree to this data use for {propertyName} on behalf
          of my organization.
        </ConsentCheckbox>
      )}
      {/* A refusal of the command, not of the checkbox: it ends the body, directly
          above the actions. */}
      <FormErrorBanner error={errorMessage} />
    </div>
  )
}
