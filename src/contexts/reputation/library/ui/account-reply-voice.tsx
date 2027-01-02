import { Globe } from 'lucide-react'
import type { Action } from '#/components/hooks/use-action'
import { FormActions } from '#/components/forms/form-actions'
import { ControlSize } from '#/components/ui/control-size'
import { Alert, AlertDescription, AlertTitle } from '#/components/ui/alert'
import { Button } from '#/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#/components/ui/collapsible'
import { ConfirmationDialog } from '#/components/ui/confirmation-dialog'
import { DescriptionItem, DescriptionList } from '#/components/ui/description-list'
import { InlineLink } from '#/components/ui/inline-link'
import { BUILTIN_REPLY_VOICE, resolveVoice } from '#/shared/reply-library/reply-voice'
import {
  saveAccountReplyVoiceSchema,
  type AccountReplyVoice,
  type SaveAccountReplyVoice,
  type VoicePropertySummary,
} from '../contracts'
import { AccountVoiceFields } from './account-voice-fields'
import { useVoiceDraft } from './reply-voice-card-state'
import {
  accountStyleChanges,
  initialVoiceDraft,
  OWNED_FIELD_LABEL,
  voiceDraftChanged,
  voiceSaveHasChanges,
  VOICE_LANGUAGES,
  accountVoiceDiff,
} from './reply-voice-model'
import { ReplyVoiceWording } from './reply-voice-wording'
import { ReplyVoiceScope, ReplyVoiceLeavePrompt } from './reply-voice-scope'

const BUILTIN_DRAFT = initialVoiceDraft(resolveVoice(BUILTIN_REPLY_VOICE, null, null))

function localSettings({ fields, languages }: VoicePropertySummary) {
  return [
    ...fields.map((field) => OWNED_FIELD_LABEL[field]),
    ...languages.map(
      (language) =>
        (VOICE_LANGUAGES.find(({ value }) => value === language)?.label ?? language) +
        ' wording',
    ),
  ].join(', ')
}

function PropertiesSummary({ properties }: Pick<AccountReplyVoice, 'properties'>) {
  const count = properties.length
  const following = properties.filter(
    ({ fields, languages }) => !fields.length && !languages.length,
  ).length
  const title =
    count === 0
      ? 'Set the defaults for your first property.'
      : following === count
        ? count === 1
          ? 'One property follows these defaults.'
          : 'All ' + count + ' properties follow these defaults.'
        : following === 0
          ? 'Every property has some local settings.'
          : following + ' of ' + count + ' properties follow all defaults.'
  return (
    <Alert>
      <Globe aria-hidden />
      <AlertTitle wrap>{title}</AlertTitle>
      <AlertDescription spaced>
        <p>Each property keeps its own changes. New properties follow these defaults.</p>
        {count > 0 ? (
          <Collapsible>
            <CollapsibleTrigger asChild>
              <Button type="button" size="sm" variant="outline">
                Review properties ({count})
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <ul className="mt-3 divide-y">
                {properties.map((property) => (
                  <li
                    key={property.id}
                    className="flex flex-wrap justify-between gap-2 py-2 wrap-anywhere"
                  >
                    <InlineLink
                      to="/properties/$propertyId/settings/replies"
                      params={{ propertyId: property.id }}
                    >
                      {property.name}
                    </InlineLink>
                    <span>{localSettings(property) || 'Follows all defaults'}</span>
                  </li>
                ))}
              </ul>
            </CollapsibleContent>
          </Collapsible>
        ) : null}
      </AlertDescription>
    </Alert>
  )
}

export function AccountReplyVoicePanel({
  account,
  action,
  propertyId,
}: Readonly<{
  account: AccountReplyVoice
  action: Action<{ data: SaveAccountReplyVoice }, AccountReplyVoice>
  propertyId: string | undefined
}>) {
  const state = useVoiceDraft(account.voice)
  const { draft, saved, setDraft } = state
  const input = accountStyleChanges(account, draft, saved)
  const changes = accountVoiceDiff(input, draft, saved)
  const checked = saveAccountReplyVoiceSchema.safeParse(input)
  const pending = action.isPending
  const confirm = async () => {
    if (!checked.success) return
    await action({ data: checked.data })
    state.markSaved(draft)
  }
  return (
    <ControlSize value="touch">
      {/* Asks only about what a save would write; Reset also takes away a typed space. */}
      <ReplyVoiceLeavePrompt dirty={voiceSaveHasChanges(input)} />
      <div className="grid min-w-0 gap-6">
        {propertyId ? <ReplyVoiceScope active="account" propertyId={propertyId} /> : null}
        <PropertiesSummary properties={account.properties} />
        <AccountVoiceFields state={state} pending={pending} />
        <ReplyVoiceWording
          label="Own wording"
          draft={draft}
          defaults={BUILTIN_DRAFT}
          setDraft={setDraft}
          pending={pending}
        />
        {changes.length && !checked.success ? (
          <Alert variant="destructive">
            <AlertDescription>
              Check your emoji choices and wording before saving. Keep each option on its
              own line.
            </AlertDescription>
          </Alert>
        ) : null}
        <div className="border-t pt-4">
          <FormActions
            dirty={voiceDraftChanged(draft, saved)}
            pending={pending}
            onReset={() => setDraft(saved)}
            error={action.error}
          >
            <ConfirmationDialog
              key={account.version + ':' + account.propertiesRevision}
              trigger={
                <Button type="button" disabled={!checked.success || pending}>
                  Check changes
                </Button>
              }
              title="Save for all properties?"
              description="This changes replies at every property following these defaults."
              cancelLabel="Back to editing"
              confirmLabel="Save for all properties"
              pendingLabel="Saving…"
              onConfirm={confirm}
            >
              <DescriptionList stacked>
                {changes.map(({ label, from, to }) => (
                  <DescriptionItem key={label} term={label}>
                    <span className="whitespace-pre-line wrap-anywhere text-muted-foreground">
                      {from}
                    </span>
                    <span aria-hidden> → </span>
                    <span className="sr-only"> changes to </span>
                    <strong className="whitespace-pre-line wrap-anywhere">{to}</strong>
                  </DescriptionItem>
                ))}
                <DescriptionItem term="Applies to">
                  {account.properties.length
                    ? account.properties.map(({ name }) => name).join(', ') +
                      ', and every property you add later.'
                    : 'Every property you add.'}{' '}
                  Each property keeps its own settings.
                </DescriptionItem>
              </DescriptionList>
              <p className="text-sm text-muted-foreground">
                Who signs and which contact is shown stay the same.
              </p>
            </ConfirmationDialog>
          </FormActions>
        </div>
      </div>
    </ControlSize>
  )
}
