import { useState } from 'react'
import { Button } from '#/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#/components/ui/select'
import { FormFieldFrame } from '#/components/forms/form-field-frame'
import { SettingSwitchRow } from '#/components/forms/setting-switch-row'
import { Input } from '#/components/ui/input'
import { SegmentedControl } from '#/components/ui/segmented-control'
import {
  QuestionnaireChoice,
  QuestionnaireChoiceDescription,
  QuestionnaireChoices,
  QuestionnaireDescription,
  QuestionnaireItem,
  QuestionnaireTitle,
} from '#/components/ui/questionnaire'
import { renderReply } from '#/shared/reply-library/render-reply'
import type { ResolvedReplyVoice } from '#/shared/reply-library/reply-voice'
import {
  initialReplyVoice,
  type ReplyVoiceAnswer,
  type SetupPropertyFacts,
  type SetupAnswers,
} from './setup-plan'

function withAnswer(
  voice: ResolvedReplyVoice,
  answer: ReplyVoiceAnswer,
): ResolvedReplyVoice {
  const field = <T,>(value: T) => ({ value, source: 'property' as const })
  return {
    ...voice,
    ...(answer.greeting
      ? { greetingStyle: field({ positive: answer.greeting, negative: answer.greeting }) }
      : {}),
    useFirstName: field(answer.useFirstName),
    signerName: field(answer.signerName.trim() || null),
    signerTitle: field(answer.signerTitle.trim() || null),
    contact: field(answer.contact.trim() || null),
    emojiMode: field(answer.emojiMode),
  }
}

type VoiceAnswers = NonNullable<SetupAnswers['replyVoice']>
const openings = [
  { value: 'dear', label: 'Formal', example: 'Dear Maria,' },
  { value: 'hello', label: 'Neutral', example: 'Hello Maria,' },
  { value: 'hi', label: 'Conversational', example: 'Hi Maria,' },
] as const

export function SetupReplyVoiceQuestion({
  properties,
  answer,
  disabled,
  onAnswerChange,
}: Readonly<{
  properties: readonly SetupPropertyFacts[]
  answer: VoiceAnswers | null
  disabled: boolean
  onAnswerChange: (answer: VoiceAnswers | null) => void
}>) {
  const [selected, selectProperty] = useState<string>()
  const property =
    properties.find((entry) => entry.propertyId === selected) ?? properties[0]
  if (!property?.replyVoice) return null
  const { propertyId } = property
  const current = answer?.[propertyId] ?? initialReplyVoice(property.replyVoice)
  function update(next: ReplyVoiceAnswer) {
    onAnswerChange({ ...answer, [propertyId]: next })
  }
  const change = <K extends keyof ReplyVoiceAnswer>(key: K, value: ReplyVoiceAnswer[K]) =>
    update({ ...current, [key]: value })
  const copyGreeting = () => {
    if (!current.greeting) return
    const next = { ...answer }
    for (const location of properties) {
      if (!location.replyVoice) continue
      const prior = next[location.propertyId] ?? initialReplyVoice(location.replyVoice)
      next[location.propertyId] = { ...prior, greeting: current.greeting }
    }
    onAnswerChange(next)
  }
  let preview = 'Thank you for sharing your experience with us.'
  try {
    preview = renderReply({
      body: preview,
      voice: withAnswer(property.replyVoice, current),
      languageGroup: 'en-Latn',
      rating: 5,
      hasText: true,
      reviewerDisplayName: 'Maria Lopez',
      propertyDisplayName: property.propertyName,
      choices: { closing: 0, signOff: 0, contactSentence: 0, emoji: 0 },
    }).text
  } catch {
    /* The saved voice always provides a valid fallback. */
  }
  return (
    <QuestionnaireItem
      name="reply-voice"
      onStatusChange={(status) => {
        if (status === 'skipped') onAnswerChange(null)
      }}
    >
      <QuestionnaireTitle>Which greeting sounds like you?</QuestionnaireTitle>
      <QuestionnaireDescription>
        Compare private examples for {property.propertyName}. Saving setup changes only
        the properties listed here. You can review each answer before saving.
      </QuestionnaireDescription>
      {properties.length > 1 && (
        <Select value={propertyId} onValueChange={selectProperty} disabled={disabled}>
          <SelectTrigger aria-label="Property for reply voice">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {properties.map((entry) => (
              <SelectItem key={entry.propertyId} value={entry.propertyId}>
                {entry.propertyName}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <QuestionnaireChoices>
        <QuestionnaireChoice
          value="configured"
          checked={!!answer?.[propertyId] && !current.greeting}
          disabled={disabled}
          onChange={() => {
            const { greeting: _previous, ...base } = current
            update(base)
          }}
        >
          Use current greetings
          <QuestionnaireChoiceDescription>
            Keep the current greetings for positive and critical reviews.
          </QuestionnaireChoiceDescription>
        </QuestionnaireChoice>
        {openings.map(({ value, label, example }) => (
          <QuestionnaireChoice
            key={value}
            value={value}
            checked={current.greeting === value}
            disabled={disabled}
            onChange={() => change('greeting', value)}
          >
            {label}
            <QuestionnaireChoiceDescription>
              {example} Thank you for telling us about your experience.
            </QuestionnaireChoiceDescription>
          </QuestionnaireChoice>
        ))}
      </QuestionnaireChoices>
      {properties.length > 1 && current.greeting && (
        <div className="space-y-1">
          <Button
            type="button"
            variant="outline"
            disabled={disabled}
            onClick={copyGreeting}
          >
            Use this greeting for all {properties.length} properties
          </Button>
          <p className="text-sm text-muted-foreground">
            Signatures and contact details stay separate for each property.
          </p>
        </div>
      )}
      <div className="grid gap-5">
        <div className="flex flex-col gap-4">
          <SettingSwitchRow
            id="setup-reply-first-name"
            label="Greet reviewers by first name"
            commit="deferred"
            checked={current.useFirstName}
            onCheckedChange={(value) => change('useFirstName', value)}
            disabled={disabled}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <FormFieldFrame
              id="setup-reply-signer-name"
              label="Who signs 1–3-star replies"
              optional
              invalid={false}
            >
              <Input
                id="setup-reply-signer-name"
                maxLength={120}
                value={current.signerName}
                placeholder="Name"
                onChange={(event) => change('signerName', event.target.value)}
                disabled={disabled}
              />
            </FormFieldFrame>
            <FormFieldFrame
              id="setup-reply-signer-title"
              label="Signer title"
              optional
              invalid={false}
            >
              <Input
                id="setup-reply-signer-title"
                maxLength={120}
                value={current.signerTitle}
                placeholder="Title"
                onChange={(event) => change('signerTitle', event.target.value)}
                disabled={disabled}
              />
            </FormFieldFrame>
          </div>
          <FormFieldFrame
            id="setup-reply-contact"
            label="Contact for unhappy reviewers"
            optional
            invalid={false}
          >
            <Input
              id="setup-reply-contact"
              maxLength={200}
              value={current.contact}
              placeholder="Email or phone"
              onChange={(event) => change('contact', event.target.value)}
              disabled={disabled}
            />
          </FormFieldFrame>
          <FormFieldFrame id="setup-reply-emoji" label="Emoji" invalid={false}>
            <SegmentedControl
              aria-label="Emoji"
              value={current.emojiMode}
              options={[
                { value: 'off', label: 'Off' },
                { value: 'positive', label: 'In positive replies' },
              ]}
              onValueChange={(value) =>
                change('emojiMode', value as ReplyVoiceAnswer['emojiMode'])
              }
              disabled={disabled}
            />
          </FormFieldFrame>
        </div>
        <div>
          <p className="mb-2 font-medium">Live preview</p>
          <div
            role="region"
            aria-label="Reply preview"
            className="rounded-lg border bg-muted/30 p-4"
          >
            <p className="whitespace-pre-wrap text-sm leading-relaxed">{preview}</p>
          </div>
        </div>
      </div>
    </QuestionnaireItem>
  )
}
