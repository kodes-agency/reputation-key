import type {
  CurrentMerchantAiCapability,
  MerchantAiState,
} from '#/contexts/identity/public-api'
import type { MerchantAiNoticeDto } from '#/contexts/identity/consent/merchant-ai-notice.contracts'
import { Alert, AlertDescription, AlertTitle } from '#/components/ui/alert'
import { StatusBadge, type StatusMap } from '#/components/ui/status-badge'
import { Sparkles } from 'lucide-react'
import { SectionTitle } from '#/components/ui/section-title'
import { MerchantAiSettingsActions } from './merchant-ai-settings-actions'
import { MerchantAiSettingsContent } from './merchant-ai-settings-content'

const AI_STATE_STATUS: StatusMap<MerchantAiState> = {
  disabled: { label: 'Off', tone: 'neutral' },
  enabled: { label: 'On', tone: 'positive' },
  revoked: { label: 'Off', tone: 'neutral' },
}

type Props = Readonly<{
  propertyName: string
  paused?: boolean
  pauseReason?: string
  state: MerchantAiState
  sourceActive: boolean
  notice: MerchantAiNoticeDto
  selectedCapabilities: ReadonlyArray<CurrentMerchantAiCapability>
  acknowledged: boolean
  pending: boolean
  errorMessage: string | null
  canSubmit: boolean
  canSave: boolean
  selectionChanged: boolean
  onToggleCapability: (capability: CurrentMerchantAiCapability, checked: boolean) => void
  onAcknowledgedChange: (acknowledged: boolean) => void
  onEnable: () => Promise<unknown>
  onChange: () => void
  onRevoke: () => Promise<unknown>
  onResetSelection: () => void
}>

export function MerchantAiAuthorizationCard(props: Props) {
  return (
    <section className="min-w-0 space-y-5" aria-labelledby="merchant-ai-heading">
      <div className="space-y-2">
        <SectionTitle id="merchant-ai-heading">AI features</SectionTitle>
        <p className="text-sm wrap-anywhere text-muted-foreground">
          {props.paused
            ? `AI is paused for ${props.propertyName}.`
            : props.state === 'enabled'
              ? `Manage how ${props.propertyName} uses AI.`
              : `${props.propertyName} does not use AI.`}
        </p>
      </div>
      {props.paused ? (
        <Alert variant="warning">
          <AlertTitle wrap>Paused — needs attention</AlertTitle>
          {props.pauseReason ? (
            <AlertDescription>{props.pauseReason}</AlertDescription>
          ) : null}
        </Alert>
      ) : null}
      <div className="flex items-center gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent text-link">
          <Sparkles className="size-4" aria-hidden="true" />
        </span>
        <span className="flex-1 text-sm font-medium">Property authorization</span>
        {props.paused ? (
          <StatusBadge tone="warn" label="Paused" />
        ) : (
          <StatusBadge status={props.state} map={AI_STATE_STATUS} />
        )}
      </div>

      <MerchantAiSettingsContent
        propertyName={props.propertyName}
        sourceActive={props.sourceActive}
        selectionChanged={props.selectionChanged}
        paused={props.paused}
        state={props.state}
        notice={props.notice}
        selectedCapabilities={props.selectedCapabilities}
        acknowledged={props.acknowledged}
        pending={props.pending}
        errorMessage={props.errorMessage}
        onToggleCapability={props.onToggleCapability}
        onAcknowledgedChange={props.onAcknowledgedChange}
      />
      <MerchantAiSettingsActions
        propertyName={props.propertyName}
        enableCallToAction={props.notice.payload.ctaTemplate}
        canRevoke={props.state === 'enabled'}
        isEnabled={props.state === 'enabled'}
        canEnable={props.canSubmit}
        canSave={props.canSave}
        selectionChanged={props.selectionChanged}
        pending={props.pending}
        onEnable={props.onEnable}
        onChange={props.onChange}
        onRevoke={props.onRevoke}
        onResetSelection={props.onResetSelection}
      />
    </section>
  )
}
