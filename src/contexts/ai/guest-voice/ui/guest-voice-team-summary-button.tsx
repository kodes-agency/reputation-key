import { useEffect, useRef, useState } from 'react'
import { Copy, Check } from 'lucide-react'
import { SummaryButton as Button } from '#/components/ui/button-layouts'
import { Textarea } from '#/components/ui/textarea'
import { copyToClipboard } from '#/shared/clipboard/clipboard'
import { guestVoiceTeamSummary, type TeamSummaryInput } from './guest-voice-team-summary'

/** How long "Copied" stays before the button reads as ready again. */
const COPIED_MS = 3000

type CopyResult = Readonly<{ outcome: 'copied' | 'failed'; text: string }>

export type GuestVoiceTeamSummaryButtonProps = Readonly<{
  read: TeamSummaryInput
  copy?: typeof copyToClipboard
}>

export function GuestVoiceTeamSummaryButton({
  read,
  copy = copyToClipboard,
}: GuestVoiceTeamSummaryButtonProps) {
  // The note is worked out from the current read on every render: the clipboard and the
  // manual fallback always carry the same, latest permitted text.
  const text = guestVoiceTeamSummary(read)
  const [result, setResult] = useState<CopyResult | null>(null)
  const [copying, setCopying] = useState(false)
  const manual = useRef<HTMLTextAreaElement>(null)
  // An outcome describes only the text it was reached for: a changed summary is idle again.
  const outcome = result !== null && result.text === text ? result.outcome : 'idle'
  useEffect(() => {
    if (outcome === 'failed') {
      manual.current?.focus()
      manual.current?.select()
    }
    if (outcome !== 'copied') return
    const timer = setTimeout(() => setResult(null), COPIED_MS)
    return () => clearTimeout(timer)
  }, [outcome])
  return (
    <div className="flex flex-col items-start gap-2">
      <Button
        type="button"
        variant={outcome === 'copied' ? 'secondary' : 'outline'}
        pending={copying}
        pendingLabel="Copying…"
        onClick={async () => {
          setCopying(true)
          try {
            const copied = await copy(text).catch(() => false)
            setResult({ outcome: copied ? 'copied' : 'failed', text })
          } finally {
            setCopying(false)
          }
        }}
      >
        {outcome === 'copied' ? (
          <Check aria-hidden="true" className="text-positive" />
        ) : (
          <Copy aria-hidden="true" />
        )}
        {outcome === 'copied' ? 'Copied' : 'Copy team summary'}
      </Button>
      <p role="status" className="text-sm text-muted-foreground">
        {outcome === 'failed'
          ? 'Couldn’t copy. Select and copy the note below.'
          : outcome === 'copied'
            ? 'Team summary copied.'
            : 'A short note with the dates, how many comments were assessed and the topic counts. No customers’ words.'}
      </p>
      {outcome === 'failed' ? (
        <Textarea
          ref={manual}
          aria-label="Team summary for manual copy"
          readOnly
          value={text}
          rows={8}
        />
      ) : null}
    </div>
  )
}
