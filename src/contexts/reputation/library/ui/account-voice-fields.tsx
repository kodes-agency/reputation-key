import { ChevronDown } from 'lucide-react'
import { FormFieldFrame, describedByOf } from '#/components/forms/form-field-frame'
import { SettingSwitchRow } from '#/components/forms/setting-switch-row'
import { Button } from '#/components/ui/button'
import { Input } from '#/components/ui/input'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#/components/ui/collapsible'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#/components/ui/select'
import { chosenLabel } from '#/components/ui/select-chosen-label'
import { GREETINGS, emojiSetTooLarge, type VoiceDraft } from './reply-voice-model'
import type { VoiceDraftState } from './reply-voice-card-state'

const VISIT_WORDS = ['visit', 'stay', 'appointment', 'meal', 'trip', 'session'].map(
  (value) => ({ value, label: value }),
)
const EMOJI = [
  { value: 'off', label: 'Off' },
  { value: 'positive', label: 'In positive replies' },
] as const

function VoiceChoice<T extends string>({
  id,
  label,
  options,
  value,
  onChange,
  disabled,
}: Readonly<{
  id: string
  label: string
  options: readonly { value: T; label: string }[]
  value: T
  onChange: (value: T) => void
  disabled: boolean
}>) {
  return (
    <FormFieldFrame id={id} label={label} invalid={false}>
      <Select
        value={value}
        onValueChange={(next) => {
          const choice = options.find((option) => option.value === next)
          if (choice) onChange(choice.value)
        }}
        disabled={disabled}
      >
        <div className="flex min-w-0">
          <SelectTrigger id={id} variant="property">
            <SelectValue>{chosenLabel(options, value)}</SelectValue>
          </SelectTrigger>
        </div>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </FormFieldFrame>
  )
}

export function AccountVoiceFields({
  state,
  pending,
}: Readonly<{ state: VoiceDraftState; pending: boolean }>) {
  const { draft, saved, setDraft } = state
  const change = <K extends keyof VoiceDraft>(key: K, value: VoiceDraft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }))
  return (
    <>
      <SettingSwitchRow
        id="voice-first-name"
        label="Greet by first name"
        description={
          draft.privacyMode
            ? 'Health privacy mode keeps names out of replies.'
            : 'Use a first name when available.'
        }
        commit="deferred"
        checked={draft.useFirstName}
        unsaved={draft.useFirstName !== saved.useFirstName}
        onCheckedChange={(value) => change('useFirstName', value)}
        disabled={pending}
      />
      <div className="grid gap-4 border-t pt-5 sm:grid-cols-2">
        <VoiceChoice
          id="voice-positive"
          label="Greeting for 4–5 stars"
          value={draft.positiveGreeting}
          options={GREETINGS}
          onChange={(value) => change('positiveGreeting', value)}
          disabled={pending}
        />
        <VoiceChoice
          id="voice-negative"
          label="Greeting for 1–3 stars"
          value={draft.negativeGreeting}
          options={GREETINGS}
          onChange={(value) => change('negativeGreeting', value)}
          disabled={pending}
        />
      </div>
      <p className="text-sm text-muted-foreground">
        Manage names, contacts and signatures in each property's reply settings.
      </p>
      <Collapsible>
        <CollapsibleTrigger asChild>
          <Button type="button" variant="ghost">
            More options
            <ChevronDown aria-hidden />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="mt-4 flex flex-col gap-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <VoiceChoice
              id="voice-emoji"
              label="Emoji"
              value={draft.emojiMode}
              options={EMOJI}
              onChange={(value) => change('emojiMode', value)}
              disabled={pending}
            />
            <VoiceChoice
              id="voice-visit"
              label="Word for a visit"
              value={draft.visitWordKey}
              options={VISIT_WORDS}
              onChange={(value) => change('visitWordKey', value)}
              disabled={pending}
            />
            {draft.emojiMode === 'positive' && (
              <FormFieldFrame
                id="voice-emoji-set"
                label="Emoji choices"
                description="Use up to five, separated by spaces."
                invalid={emojiSetTooLarge(draft.emojiSet)}
                errors={
                  emojiSetTooLarge(draft.emojiSet)
                    ? [{ message: 'Choose up to five emoji.' }]
                    : undefined
                }
              >
                <Input
                  id="voice-emoji-set"
                  value={draft.emojiSet}
                  aria-describedby={describedByOf('voice-emoji-set', true)}
                  onChange={(event) => change('emojiSet', event.target.value)}
                  disabled={pending}
                />
              </FormFieldFrame>
            )}
          </div>
          <SettingSwitchRow
            id="voice-privacy"
            label="Health business privacy mode"
            description="Omit names and references to appointments or treatments in replies for clinics, dental practices and medical spas."
            commit="deferred"
            checked={draft.privacyMode}
            unsaved={draft.privacyMode !== saved.privacyMode}
            onCheckedChange={(value) => change('privacyMode', value)}
            disabled={pending}
          />
        </CollapsibleContent>
      </Collapsible>
    </>
  )
}
