import { Alert, AlertDescription, AlertTitle } from '#/components/ui/alert'
import { Button } from '#/components/ui/button'
import { ConfirmationDialog } from '#/components/ui/confirmation-dialog'
import { DescriptionItem, DescriptionList } from '#/components/ui/description-list'

const STAR_LIMITS =
  'The signer and title sign 1–3-star replies only. The contact appears in 1–2-star replies, and in 3-star replies when the reply includes it. Emoji appear in 4–5-star replies only.'

function propertiesReached(propertyNames: readonly string[]): string {
  const names = propertyNames.length > 0 ? propertyNames.join(', ') : 'Every property'
  return `${names}, and any property added later`
}

/** What account defaults reach, shown before any account value is edited. */
export function AccountDefaultsNotice({
  propertyName,
  ownFields,
}: Readonly<{ propertyName: string; ownFields: readonly string[] }>) {
  return (
    <Alert variant="info">
      <AlertTitle wrap>Account defaults</AlertTitle>
      <AlertDescription spaced>
        <p>
          These values apply to every property that has not set its own, including
          properties added later.
        </p>
        <p>{STAR_LIMITS}</p>
        {ownFields.length > 0 ? (
          <p>
            {propertyName} sets its own {ownFields.join(', ')}. Account changes to these
            values do not reach {propertyName}.
          </p>
        ) : null}
      </AlertDescription>
    </Alert>
  )
}

/** The deliberate step between editing account defaults and saving them. */
export function AccountDefaultsConfirmation({
  propertyNames,
  changes,
  disabled,
  onConfirm,
}: Readonly<{
  propertyNames: readonly string[]
  changes: readonly string[]
  disabled: boolean
  onConfirm: () => Promise<void>
}>) {
  return (
    <ConfirmationDialog
      trigger={
        <Button type="button" disabled={disabled}>
          Review account defaults
        </Button>
      }
      title="Save account defaults?"
      description="Replies change at every property that follows account defaults."
      cancelLabel="Cancel"
      confirmLabel="Save account defaults"
      pendingLabel="Saving…"
      onConfirm={onConfirm}
    >
      <DescriptionList stacked>
        <DescriptionItem term="Applies to">
          {propertiesReached(propertyNames)}
        </DescriptionItem>
        <DescriptionItem term="Changes">{changes.join(', ')}</DescriptionItem>
        <DescriptionItem term="Star limits">{STAR_LIMITS}</DescriptionItem>
      </DescriptionList>
    </ConfirmationDialog>
  )
}
