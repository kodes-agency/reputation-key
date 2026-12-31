import { LockKeyhole, ShieldCheck } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '#/components/ui/alert'
import { SectionTitle } from '#/components/ui/section-title'
import { StatusBadge, type StatusMap } from '#/components/ui/status-badge'

const AI_ON_OFF: StatusMap<'on' | 'off'> = {
  on: { label: 'On', tone: 'positive' },
  off: { label: 'Off', tone: 'neutral' },
}

/** What is known of the property's AI: its state, or why that is not known. */
export type MerchantAiReadOnlyState = 'on' | 'off' | 'checking' | 'unavailable'

type Props = Readonly<{
  propertyName: string
  state: MerchantAiReadOnlyState
}>

/** The card's state from what the page knows: whether AI is on, once read, or that reading failed. */
export function merchantAiReadOnlyState(
  isOn: boolean | undefined,
  readFailed: boolean,
): MerchantAiReadOnlyState {
  if (isOn !== undefined) return isOn ? 'on' : 'off'
  return readFailed ? 'unavailable' : 'checking'
}

function describe(state: MerchantAiReadOnlyState, propertyName: string): string {
  switch (state) {
    case 'on':
      return `AI is on for ${propertyName}.`
    case 'off':
      return `AI is off for ${propertyName}.`
    case 'checking':
      return 'Checking whether AI is on…'
    case 'unavailable':
      return 'Whether AI is on could not be checked. Try again in a moment.'
  }
}

/**
 * A property's AI state for a role that cannot change it. Consent to AI is an
 * AccountAdmin's decision, so a PropertyManager is shown whether AI is on and
 * who decides, in place of the consent controls and instead of a refusal.
 */
export function MerchantAiReadOnlyCard({ propertyName, state }: Props) {
  return (
    <section className="min-w-0 space-y-5" aria-labelledby="merchant-ai-heading">
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <SectionTitle id="merchant-ai-heading">AI features</SectionTitle>
          {state === 'on' || state === 'off' ? (
            <StatusBadge status={state} map={AI_ON_OFF} />
          ) : null}
        </div>
        <p className="text-sm wrap-anywhere text-muted-foreground">
          {describe(state, propertyName)}
        </p>
      </div>
      <Alert>
        <LockKeyhole aria-hidden="true" />
        <AlertTitle>View only</AlertTitle>
        <AlertDescription>An account admin decides whether AI is on.</AlertDescription>
      </Alert>
      {state === 'on' ? <HumanReviewNotice /> : null}
    </section>
  )
}

export function HumanReviewNotice() {
  return (
    <Alert>
      <ShieldCheck aria-hidden="true" />
      <AlertTitle wrap>People approve and publish replies</AlertTitle>
      <AlertDescription>
        AI can prepare text. A person reviews the reply and confirms publication on
        Google.
      </AlertDescription>
    </Alert>
  )
}
