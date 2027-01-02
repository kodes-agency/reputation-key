import { useState } from 'react'
import { Alert, AlertDescription } from '#/components/ui/alert'
import { DescriptionItem, DescriptionList } from '#/components/ui/description-list'
import { SegmentedControl } from '#/components/ui/segmented-control'
import type { ReplyLibraryDto } from '#/contexts/reputation/library/contracts'
import { renderReply } from '#/shared/reply-library/render-reply'
import type { ResolvedReplyVoice } from '#/shared/reply-library/reply-voice'
import {
  LEGACY_VOICE_LANGUAGES,
  VOICE_LANGUAGES,
  voiceLanguageLabel,
  type VoiceDraft,
  type VoiceLanguage,
} from './reply-voice-model'

const MISSING_BODY = '…'

const PREVIEWS = [
  { key: 'P-GEN', label: '5 stars · with text', rating: 5, hasText: true, wording: 0 },
  { key: 'RO5', label: '5 stars · star-only', rating: 5, hasText: false, wording: 2 },
  { key: 'N-SPEED', label: '1 star · with text', rating: 1, hasText: true, wording: 0 },
] as const

function previewParts(
  text: string,
  body: string,
  includeContact: boolean,
): readonly Readonly<{ label: string; text: string }>[] {
  const sections = text.split('\n\n').filter(Boolean)
  if (sections.length < 3) return [{ label: 'Body', text: body }]
  const signature = sections.at(-1)?.split('\n').filter(Boolean) ?? []
  const middle = sections.slice(2, -1)
  const contact = includeContact ? middle.shift() : undefined
  const closing = middle.join('\n\n')
  return [
    { label: 'Greeting', text: sections[0] ?? '' },
    { label: 'Body', text: sections[1] ?? body },
    ...(contact ? [{ label: 'Contact', text: contact }] : []),
    ...(closing ? [{ label: 'Closing', text: closing }] : []),
    ...(signature[0] ? [{ label: 'Sign-off', text: signature[0] }] : []),
    ...(signature.slice(1).length
      ? [{ label: 'Signer', text: signature.slice(1).join('\n') }]
      : []),
  ].filter((part) => part.text.trim().length > 0)
}

type PreviewSource = Readonly<{
  draft: VoiceDraft
  voice: ResolvedReplyVoice
  library: ReplyLibraryDto
  /** The name that signs while no short name is set. */
  signingName: string
}>

function sampleParts({
  example,
  draft,
  voice,
  library,
  signingName,
}: PreviewSource & Readonly<{ example: (typeof PREVIEWS)[number] }>) {
  const template = library.templates.find((item) => item.ref === `builtin:${example.key}`)
  const sample =
    template?.wordings[draft.language]?.[example.wording]?.body ??
    template?.wordings[draft.language]?.[0]?.body
  // Without a built-in sample in this language the outer parts still show,
  // around a body marked as missing.
  const body = sample ?? MISSING_BODY
  let text = body
  try {
    text = renderReply({
      body,
      voice,
      languageGroup: draft.language,
      rating: example.rating,
      hasText: example.hasText,
      reviewerDisplayName: 'Maria Lopez',
      propertyDisplayName: signingName,
      choices: { closing: 0, signOff: 0, contactSentence: 0, emoji: 0 },
    }).text
  } catch {
    /* Keep the body visible while a wording list is empty. */
  }
  return previewParts(
    text,
    body,
    voice.contact.value !== null && example.rating <= 3,
  ).map((part) =>
    part.label === 'Body' && sample === undefined
      ? {
          ...part,
          text: `No sample template in ${voiceLanguageLabel(draft.language)}.`,
        }
      : part,
  )
}

export function ReplyVoicePreviews({
  canManage,
  draft,
  voice,
  library,
  signingName,
  onLanguageChange,
}: PreviewSource &
  Readonly<{
    canManage: boolean
    onLanguageChange: (language: VoiceLanguage) => void
  }>) {
  const reviewed = library.reviewedReplies === true
  const [selected, setSelected] = useState<string>(PREVIEWS[0].key)
  const example = PREVIEWS.find(({ key }) => key === selected) ?? PREVIEWS[0]
  const parts = sampleParts({ example, draft, voice, library, signingName })
  return (
    <div
      className="flex min-w-0 flex-col gap-3"
      style={{ top: 'calc(var(--app-top-bar-height) + 1rem)' }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="font-medium">Live preview</p>
        {canManage || reviewed ? (
          <SegmentedControl
            aria-label="Preview language"
            value={draft.language}
            options={reviewed ? VOICE_LANGUAGES : LEGACY_VOICE_LANGUAGES}
            onValueChange={(value) => onLanguageChange(value as VoiceLanguage)}
          />
        ) : (
          <p className="text-sm text-muted-foreground">English</p>
        )}
      </div>
      {reviewed ? (
        <p className="text-sm text-muted-foreground">
          These samples use made-up reviews. No real review or AI is used.
        </p>
      ) : null}
      <SegmentedControl
        aria-label="Preview review"
        value={example.key}
        options={PREVIEWS.map(({ key, label }) => ({ value: key, label }))}
        onValueChange={setSelected}
      />
      <div className="rounded-lg border bg-muted/30 p-4">
        <DescriptionList stacked className="gap-2">
          {parts.map((part) => (
            <DescriptionItem key={part.label} term={part.label}>
              <span className="whitespace-pre-wrap leading-relaxed">{part.text}</span>
            </DescriptionItem>
          ))}
        </DescriptionList>
      </div>
      {!canManage ? (
        <Alert variant="info">
          <AlertDescription>Reply voice is read-only for your role.</AlertDescription>
        </Alert>
      ) : null}
    </div>
  )
}
