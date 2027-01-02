import { ControlSize } from '#/components/ui/control-size'
import { useMemo, useState } from 'react'
import type { Action } from '#/components/hooks/use-action'
import { FormActions } from '#/components/forms/form-actions'
import { Button } from '#/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '#/components/ui/card'
import { ConfirmationDialog } from '#/components/ui/confirmation-dialog'
import { ReplyVoiceScope, ReplyVoiceLeavePrompt } from './reply-voice-scope'
import { SegmentedControl } from '#/components/ui/segmented-control'
import type {
  ReplyLibraryDto,
  SaveReplyVoiceInput,
} from '#/contexts/reputation/library/contracts'
import {
  BUILTIN_REPLY_VOICE,
  resolveVoice,
  type ResolvedReplyVoice,
} from '#/shared/reply-library/reply-voice'
import {
  AccountDefaultsConfirmation,
  AccountDefaultsNotice,
} from './reply-voice-card-account'
import { useVoiceDraft, type VoiceDraftState } from './reply-voice-card-state'
import { ReadOnlyVoice, ReplyVoiceFields } from './reply-voice-fields'
import {
  accountDefaultsSaveInput,
  changedVoiceLabels,
  emojiSetTooLarge,
  initialVoiceDraft,
  propertyOwnedVoiceFields,
  propertyVoiceSaveInput,
  resolveDraftVoice,
  voiceDraftChanged,
  voiceSaveHasChanges,
  type VoiceDraft,
} from './reply-voice-model'
import { ReplyVoicePreviews } from './reply-voice-previews'
import { ReplyVoiceWording } from './reply-voice-wording'

type SaveVoiceAction = Action<{ data: SaveReplyVoiceInput }, ReplyLibraryDto>
type Editing = 'property' | 'account'

const BUILTIN_DRAFT = initialVoiceDraft(resolveVoice(BUILTIN_REPLY_VOICE, null, null))

/** Editing account defaults starts from the account's own values. */
function editableAccountVoice(library: ReplyLibraryDto) {
  return library.reviewedReplies && library.canManage ? library.accountVoice : undefined
}

function VoiceScopeNotice({
  scope,
  propertyName,
  ownFields,
}: {
  scope: Editing
  propertyName: string
  ownFields: ReturnType<typeof propertyOwnedVoiceFields>
}) {
  if (scope === 'account')
    return <AccountDefaultsNotice propertyName={propertyName} ownFields={ownFields} />
  return (
    <p className="text-sm text-muted-foreground">
      These settings apply to {propertyName} only.
    </p>
  )
}

function VoiceSettingsControls({
  active,
  canManage,
  signingName,
  pending,
  reviewed,
}: {
  active: VoiceDraftState
  canManage: boolean
  signingName: string
  pending: boolean
  reviewed: boolean
}) {
  if (!canManage)
    return (
      <ReadOnlyVoice draft={active.draft} signingName={signingName} reviewed={reviewed} />
    )
  const change = <K extends keyof VoiceDraft>(key: K, value: VoiceDraft[K]) =>
    active.setDraft((current) => ({ ...current, [key]: value }))
  return (
    <ReplyVoiceFields
      draft={active.draft}
      saved={active.saved}
      signingName={signingName}
      pending={pending}
      reviewed={reviewed}
      change={change}
      emojiInvalid={invalidEmoji(active.draft)}
      wording={
        <ReplyVoiceWording
          draft={active.draft}
          defaults={BUILTIN_DRAFT}
          pending={pending}
          reviewed={reviewed}
          setDraft={active.setDraft}
        />
      }
    />
  )
}

function UseAccountDefaults({
  propertyId,
  propertyName,
  version,
  ownStyle,
  action,
  disabled,
}: Readonly<{
  propertyId: string
  propertyName: string
  version: ReplyLibraryDto['voiceVersion']
  ownStyle: readonly string[]
  action: SaveVoiceAction
  disabled: boolean
}>) {
  if (ownStyle.length === 0) return null
  return (
    <div className="flex flex-col items-start gap-2">
      <p className="text-sm">
        {propertyName} sets its own {ownStyle.join(', ')}.
      </p>
      <ConfirmationDialog
        key={version.property + ':' + version.account}
        trigger={
          <Button type="button" variant="outline" disabled={disabled}>
            Use account defaults
          </Button>
        }
        title={'Use account defaults for ' + propertyName + '?'}
        description="The property will follow current and future account defaults for these settings. Its short name for signatures, signer, contact and templates stay the same."
        cancelLabel="Cancel"
        confirmLabel="Use account defaults"
        pendingLabel="Updating…"
        onConfirm={async () => {
          await action({
            data: {
              propertyId,
              scope: 'property',
              expectedVersion: version.property,
              inheritStyleFromVersion: version.account,
              set: {},
              reset: [],
            },
          })
        }}
      >
        <p className="text-sm">{ownStyle.join(', ')}</p>
      </ConfirmationDialog>
    </div>
  )
}

// Keep each scope’s unsaved draft while switching between them. The preview
// follows the active draft, while leaving the page protects both.
function useVoiceEditor(propertyId: string, library: ReplyLibraryDto) {
  const accountVoice = editableAccountVoice(library)
  const [editing, setEditing] = useState<Editing>('property')
  const property = useVoiceDraft(library.voice)
  const account = useVoiceDraft(accountVoice ?? library.voice)
  const activeAccount = editing === 'account' ? accountVoice : undefined
  const scope: Editing = activeAccount ? 'account' : 'property'
  const active = activeAccount ? account : property
  const base: ResolvedReplyVoice = activeAccount ?? library.voice
  const voice = useMemo(() => resolveDraftVoice(base, active.draft), [base, active.draft])
  // Unsaved is what a save would write. A typed space is not: Reset takes it away, but
  // nobody is asked to save it.
  const propertyUnsaved = voiceSaveHasChanges(
    propertyVoiceSaveInput(propertyId, property.draft, property.saved, library),
  )
  const accountUnsaved =
    accountVoice !== undefined &&
    voiceSaveHasChanges(
      accountDefaultsSaveInput(propertyId, account.draft, account.saved, library),
    )
  return {
    accountVoice,
    setEditing,
    scope,
    active,
    property,
    account,
    voice,
    propertyUnsaved,
    unsaved: propertyUnsaved || accountUnsaved,
  }
}

export function ReplyVoiceCard({
  propertyId,
  propertyName,
  propertyNames,
  library,
  action,
  accountAction,
}: Readonly<{
  propertyId: string
  propertyName: string
  /** Every property account defaults reach, named in the account confirmation. */
  propertyNames: readonly string[]
  library: ReplyLibraryDto
  /** Saves this property's own values. */
  action: SaveVoiceAction
  /** Saves account defaults after the explicit confirmation. */
  accountAction: SaveVoiceAction
}>) {
  const canManage = library.canManage === true
  const reviewed = library.reviewedReplies === true
  const {
    accountVoice,
    setEditing,
    scope,
    active,
    property,
    account,
    voice,
    propertyUnsaved,
    unsaved,
  } = useVoiceEditor(propertyId, library)
  // With reviewed replies the server says which name signs (the saved public display
  // name, else the property name); everywhere else it is the property name.
  const signingName = library.scenarioFacts?.propertyName ?? propertyName
  const ownFields = useMemo(
    () => propertyOwnedVoiceFields(library.voice),
    [library.voice],
  )
  const ownStyle = propertyOwnedVoiceFields(library.voice, true)
  const pending = action.isPending || accountAction.isPending
  const footer =
    scope === 'account' ? (
      <AccountFooter
        propertyId={propertyId}
        propertyNames={propertyNames}
        library={library}
        state={account}
        action={accountAction}
      />
    ) : (
      <PropertyFooter
        propertyId={propertyId}
        library={library}
        state={property}
        action={action}
      />
    )

  return (
    <ControlSize value="touch">
      <ReplyVoiceLeavePrompt dirty={canManage && unsaved} />
      <Card>
        <CardHeader>
          <CardTitle as="h2">Reply voice</CardTitle>
          <CardDescription>
            {reviewed
              ? 'Choose default greetings, closings and signatures. Written templates load just the body.'
              : 'Set how every template and AI draft greets, closes, and signs.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-6 xl:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-5">
            {canManage && !accountVoice ? (
              <ReplyVoiceScope active="property" propertyId={propertyId} />
            ) : null}
            {accountVoice ? (
              <SegmentedControl
                aria-label="Settings to edit"
                value={scope}
                options={[
                  { value: 'property', label: propertyName },
                  { value: 'account', label: 'Account defaults' },
                ]}
                onValueChange={(value) => setEditing(value as Editing)}
              />
            ) : null}
            <VoiceScopeNotice
              scope={scope}
              propertyName={propertyName}
              ownFields={ownFields}
            />
            {canManage && scope === 'property' ? (
              <UseAccountDefaults
                propertyId={propertyId}
                propertyName={propertyName}
                version={library.voiceVersion}
                ownStyle={ownStyle}
                action={action}
                disabled={pending || propertyUnsaved}
              />
            ) : null}
            <VoiceSettingsControls
              active={active}
              canManage={canManage}
              signingName={signingName}
              pending={pending}
              reviewed={reviewed}
            />
          </div>
          <ReplyVoicePreviews
            canManage={canManage}
            draft={active.draft}
            voice={voice}
            library={library}
            signingName={signingName}
            onLanguageChange={(language) =>
              active.setDraft((current) => ({ ...current, language }))
            }
          />
        </CardContent>
        {canManage ? <CardFooter>{footer}</CardFooter> : null}
      </Card>
    </ControlSize>
  )
}

type FooterProps = Readonly<{
  propertyId: string
  library: ReplyLibraryDto
  state: VoiceDraftState
  action: SaveVoiceAction
}>

const invalidEmoji = (draft: VoiceDraft) =>
  draft.emojiMode === 'positive' && emojiSetTooLarge(draft.emojiSet)

function PropertyFooter({ propertyId, library, state, action }: FooterProps) {
  const { draft, saved } = state
  const input = propertyVoiceSaveInput(propertyId, draft, saved, library)
  const save = async () => {
    if (voiceSaveHasChanges(input) && !(await action({ data: input }))) return
    state.markSaved(draft)
  }
  return (
    <FormActions
      dirty={voiceDraftChanged(draft, saved)}
      onReset={() => state.setDraft(saved)}
      error={action.error}
      pending={action.isPending}
    >
      <Button
        type="button"
        disabled={!voiceSaveHasChanges(input) || invalidEmoji(draft)}
        pending={action.isPending}
        pendingLabel="Saving…"
        onClick={() => void save().catch(() => undefined)}
      >
        Save reply voice
      </Button>
    </FormActions>
  )
}

function AccountFooter({
  propertyId,
  propertyNames,
  library,
  state,
  action,
}: FooterProps & Readonly<{ propertyNames: readonly string[] }>) {
  const { draft, saved } = state
  const input = accountDefaultsSaveInput(propertyId, draft, saved, library)
  const confirm = async () => {
    // A refusal rejects here, so the dialog stays open and says why.
    await action({ data: input })
    state.markSaved(draft)
  }
  return (
    <FormActions
      dirty={voiceDraftChanged(draft, saved)}
      onReset={() => state.setDraft(saved)}
      pending={action.isPending}
    >
      <AccountDefaultsConfirmation
        propertyNames={propertyNames}
        changes={changedVoiceLabels(input)}
        disabled={!voiceSaveHasChanges(input) || invalidEmoji(draft)}
        onConfirm={confirm}
      />
    </FormActions>
  )
}
