import { ChevronDown } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { FormFieldFrame, describedByOf } from '#/components/forms/form-field-frame'
import { SettingSwitchRow } from '#/components/forms/setting-switch-row'
import { Button } from '#/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#/components/ui/collapsible'
import { DescriptionItem, DescriptionList } from '#/components/ui/description-list'
import { Input } from '#/components/ui/input'
import { SegmentedControl } from '#/components/ui/segmented-control'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#/components/ui/select'
import type { VoiceDraft } from './reply-voice-model'
import { GREETINGS, LEGACY_VOICE_LANGUAGES, VOICE_LANGUAGES } from './reply-voice-model'

type Change = <K extends keyof VoiceDraft>(key: K, value: VoiceDraft[K]) => void

const VOICE_LIST_LABEL: Readonly<Record<keyof VoiceDraft['lists']['en-Latn'], string>> = {
  positiveText: '4–5 stars with text',
  positiveRatingOnly: '4–5 stars without text',
  threeStar: '3 stars',
  negative: '1–2 stars',
  contactSentences: 'Contact sentences',
  positiveSignOff: 'Positive sign-off words',
  negativeSignOff: 'Negative sign-off words',
}

/** What replies are signed with now: the short name, else the name that stands in for it. */
const signedName = (draft: VoiceDraft, signingName: string) =>
  draft.businessName.trim() || signingName

export function ReadOnlyVoice({
  draft,
  signingName,
  reviewed = true,
}: Readonly<{ draft: VoiceDraft; signingName: string; reviewed?: boolean }>) {
  return (
    <DescriptionList stacked>
      <DescriptionItem term="Reviewer greeting">
        {draft.useFirstName ? 'First name' : 'No name'}
      </DescriptionItem>
      <DescriptionItem term="Greeting for 4–5 stars">
        {GREETINGS.find(({ value }) => value === draft.positiveGreeting)?.label}
      </DescriptionItem>
      <DescriptionItem term="Greeting for 1–3 stars">
        {GREETINGS.find(({ value }) => value === draft.negativeGreeting)?.label}
      </DescriptionItem>
      <DescriptionItem term="Name in signatures">
        {signedName(draft, signingName)}
      </DescriptionItem>
      <DescriptionItem term="1–3-star signer">
        {[draft.signerName, draft.signerTitle].filter(Boolean).join(', ') ||
          `${signedName(draft, signingName)} Management`}
      </DescriptionItem>
      <DescriptionItem term={reviewed ? 'Contact for 1–3-star replies' : 'Contact'}>
        {draft.contact || 'Not set'}
      </DescriptionItem>
      <DescriptionItem term={reviewed ? 'Emoji in 4–5-star replies' : 'Emoji'}>
        {draft.emojiMode === 'positive'
          ? draft.emojiSet || (reviewed ? 'On' : 'On for positive replies')
          : 'Off'}
      </DescriptionItem>
      <DescriptionItem term="Visit word">{draft.visitWordKey}</DescriptionItem>
      <DescriptionItem term="Health privacy mode">
        {draft.privacyMode ? 'On' : 'Off'}
      </DescriptionItem>
      {(reviewed ? VOICE_LANGUAGES : LEGACY_VOICE_LANGUAGES).flatMap(
        ({ value: language, label }) =>
          Object.entries(draft.lists[language]).map(([key, value]) => (
            <DescriptionItem
              key={`${language}-${key}`}
              term={`${!reviewed && language === 'es-Latn' ? 'Spanish' : label} · ${VOICE_LIST_LABEL[key as keyof typeof VOICE_LIST_LABEL]}`}
            >
              {value.split('\n').filter(Boolean).join(' · ') || 'Not set'}
            </DescriptionItem>
          )),
      )}
    </DescriptionList>
  )
}

type FieldsProps = Readonly<{
  draft: VoiceDraft
  saved: VoiceDraft
  /** The name that signs while no short name is set. */
  signingName: string
  pending: boolean
  change: Change
  /** The emoji set in use is too large, which blocks the save. */
  emojiInvalid: boolean
  reviewed?: boolean
  /** The wording lists, last under More options. */
  wording: ReactNode
}>

export function ReplyVoiceFields(props: FieldsProps) {
  const { draft, signingName, pending, change, reviewed = true } = props
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormFieldFrame
          id="reply-voice-positive-greeting"
          label="Greeting for 4–5 stars"
          invalid={false}
        >
          <SegmentedControl
            aria-label="Greeting for 4–5 stars"
            value={draft.positiveGreeting}
            options={GREETINGS}
            onValueChange={(value) =>
              change('positiveGreeting', value as VoiceDraft['positiveGreeting'])
            }
            disabled={pending}
          />
        </FormFieldFrame>
        <FormFieldFrame
          id="reply-voice-negative-greeting"
          label="Greeting for 1–3 stars"
          invalid={false}
        >
          <SegmentedControl
            aria-label="Greeting for 1–3 stars"
            value={draft.negativeGreeting}
            options={GREETINGS}
            onValueChange={(value) =>
              change('negativeGreeting', value as VoiceDraft['negativeGreeting'])
            }
            disabled={pending}
          />
        </FormFieldFrame>
      </div>
      {/* One column: a label that wraps would leave two inputs out of line. */}
      <div className="grid gap-4">
        <FormFieldFrame
          id="reply-voice-signer-name"
          label="Who signs 1–3-star replies"
          optional
          description={`Leave empty to sign as “${signedName(draft, signingName)} Management”.${reviewed ? ' Never used at 4–5 stars.' : ''}`}
          invalid={false}
        >
          <Input
            id="reply-voice-signer-name"
            value={draft.signerName}
            placeholder="Name"
            aria-describedby={describedByOf('reply-voice-signer-name', true)}
            onChange={(event) => change('signerName', event.target.value)}
            disabled={pending}
          />
        </FormFieldFrame>
        <FormFieldFrame
          id="reply-voice-signer-title"
          label="Signer title"
          optional
          description={`Positive replies are signed “${signedName(draft, signingName)} Team”.`}
          invalid={false}
        >
          <Input
            id="reply-voice-signer-title"
            value={draft.signerTitle}
            placeholder="Title"
            aria-describedby={describedByOf('reply-voice-signer-title', true)}
            onChange={(event) => change('signerTitle', event.target.value)}
            disabled={pending}
          />
        </FormFieldFrame>
      </div>
      <FormFieldFrame
        id="reply-voice-contact"
        label="Contact for unhappy reviewers"
        optional
        description={
          reviewed
            ? 'Added to 1–2-star replies, and to 3-star replies when the reply includes it. Never added at 4–5 stars.'
            : 'Complaints answered with a way to reach you tend to do better.'
        }
        invalid={false}
      >
        <Input
          id="reply-voice-contact"
          value={draft.contact}
          placeholder="Email or phone"
          aria-describedby={describedByOf('reply-voice-contact', true)}
          onChange={(event) => change('contact', event.target.value)}
          disabled={pending}
        />
      </FormFieldFrame>
      <MoreVoiceOptions {...props} />
    </>
  )
}

function MoreVoiceOptions({
  draft,
  saved,
  signingName,
  pending,
  change,
  emojiInvalid,
  reviewed = true,
  wording,
}: FieldsProps) {
  const [open, setOpen] = useState(false)
  return (
    // An emoji error blocks the save, so it cannot be folded away.
    <Collapsible
      open={open || emojiInvalid}
      onOpenChange={(next) => setOpen(next || emojiInvalid)}
    >
      <CollapsibleTrigger asChild>
        <Button type="button" variant="ghost" className="group">
          More options
          <ChevronDown
            aria-hidden="true"
            className="transition-transform group-data-[state=open]:rotate-180 motion-reduce:transition-none"
          />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-4 flex flex-col gap-5">
        <SettingSwitchRow
          id="reply-voice-first-name"
          label="Greet reviewers by first name"
          description="Taken from their Google name. When the name doesn't look like a first name, the reply starts with “Hello,”."
          commit="deferred"
          checked={draft.useFirstName}
          unsaved={draft.useFirstName !== saved.useFirstName}
          onCheckedChange={(value) => change('useFirstName', value)}
          disabled={pending}
        />
        <FormFieldFrame
          id="reply-voice-business-name"
          label="Short name for signatures"
          optional
          description={
            reviewed
              ? 'Leave empty to use the public display name, or the property name while no public name is saved.'
              : 'Leave empty to use the property name.'
          }
          invalid={false}
        >
          <Input
            id="reply-voice-business-name"
            value={draft.businessName}
            placeholder={signingName}
            aria-describedby={describedByOf('reply-voice-business-name', true)}
            onChange={(event) => change('businessName', event.target.value)}
            disabled={pending}
          />
        </FormFieldFrame>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormFieldFrame
            id="reply-voice-emoji-mode"
            label="Emoji"
            {...(reviewed ? { description: 'Used in 4–5-star replies only.' } : {})}
            invalid={false}
          >
            <SegmentedControl
              aria-label="Emoji"
              value={draft.emojiMode}
              options={[
                { value: 'off', label: 'Off' },
                { value: 'positive', label: 'In positive replies' },
              ]}
              onValueChange={(value) =>
                change('emojiMode', value as VoiceDraft['emojiMode'])
              }
              disabled={pending}
            />
          </FormFieldFrame>
          {draft.emojiMode === 'positive' ? (
            <FormFieldFrame
              id="reply-voice-emojis"
              label="Property emoji"
              description="Add up to five, separated by spaces."
              invalid={emojiInvalid}
              errors={
                emojiInvalid ? [{ message: 'Use no more than five emoji.' }] : undefined
              }
            >
              <Input
                id="reply-voice-emojis"
                value={draft.emojiSet}
                maxLength={32}
                aria-describedby={describedByOf('reply-voice-emojis', true)}
                onChange={(event) => change('emojiSet', event.target.value)}
                disabled={pending}
              />
            </FormFieldFrame>
          ) : null}
        </div>
        <FormFieldFrame id="reply-voice-visit-word" label="Visit word" invalid={false}>
          <Select
            value={draft.visitWordKey}
            onValueChange={(value) => change('visitWordKey', value)}
            disabled={pending}
          >
            <SelectTrigger id="reply-voice-visit-word">
              <SelectValue>{draft.visitWordKey}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {['visit', 'stay', 'appointment', 'meal', 'trip', 'session'].map((word) => (
                <SelectItem key={word} value={word}>
                  {word}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormFieldFrame>
        <SettingSwitchRow
          id="reply-voice-privacy"
          label="Health business privacy mode"
          description="No names and no mention of appointments or treatments, for clinics, dental and med spas."
          commit="deferred"
          checked={draft.privacyMode}
          unsaved={draft.privacyMode !== saved.privacyMode}
          onCheckedChange={(value) => change('privacyMode', value)}
          disabled={pending}
        />
        {wording}
      </CollapsibleContent>
    </Collapsible>
  )
}
