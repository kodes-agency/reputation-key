import { TouchInlineLink as InlineLink } from '#/components/ui/inline-touch-link'
import { StrongSectionTitle as SectionTitle } from '#/components/ui/section-title-strong'
import { useGuestVoice } from './guest-voice-context'
import { reviewDay } from './guest-voice-words'

/**
 * One review a count includes, as the Inbox can open it: the item, its day and its
 * stars. Nothing else is read from it, so a payload that still carries words (an old
 * quote, a recent row's text) cannot put them on screen.
 */
export type GuestVoiceExampleRow = Readonly<{
  inboxItemId: string
  /** Property-local day (`2026-10-18`) or an instant; the row prints the day. */
  localDate: string
  rating: 1 | 2 | 3 | 4 | 5
}>

/** A detail's examples as the server decided them for this reader (`GuestVoiceDetailEvidence`). */
export type GuestVoiceEvidenceView =
  | Readonly<{ access: 'permitted'; examples: readonly GuestVoiceExampleRow[] }>
  | Readonly<{ access: 'refused' }>

const REFUSED = { access: 'refused' } as const

/**
 * The evidence a detail may show now: its own server decision, unless a newer page read
 * refused this reader the Inbox. Either refusal removes every link and search.
 */
export function currentEvidence<E extends Readonly<{ access: 'permitted' | 'refused' }>>(
  evidence: E,
  pagePermitsSearch: boolean,
): E | typeof REFUSED {
  return pagePermitsSearch && evidence.access === 'permitted' ? evidence : REFUSED
}

/** The most examples a detail or a small page shows. */
const EXAMPLE_LIMIT = 3

function exampleLabel(rating: number, day: string | null): string {
  return day === null
    ? `Open the ${rating}-star review in the Inbox`
    : `Open the ${rating}-star review from ${day} in the Inbox`
}

/** Stars, day and the way to the review: shared by detail examples and recent rows. */
export function GuestVoiceExampleLink({
  example,
  propertyId,
}: Readonly<{ example: GuestVoiceExampleRow; propertyId: string }>) {
  const { inboxItemId, rating } = example
  const day = reviewDay(example.localDate)
  return (
    <p
      data-slot="guest-voice-example"
      className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm text-muted-foreground"
    >
      <span>
        <span aria-hidden="true" className="text-warn">
          {'★'.repeat(rating)}
          {'☆'.repeat(5 - rating)}
        </span>
        <span className="sr-only">{rating} stars</span>
      </span>
      {day === null ? null : <span>{day}</span>}
      <InlineLink
        underline="always"
        to="/inbox"
        search={{ propertyId, itemId: inboxItemId }}
        aria-label={exampleLabel(rating, day)}
      >
        Open in the Inbox
      </InlineLink>
    </p>
  )
}

/** Up to three example rows; renders nothing for an empty list. */
export function GuestVoiceExampleList({
  examples,
}: Readonly<{ examples: readonly GuestVoiceExampleRow[] }>) {
  const { propertyId } = useGuestVoice()
  if (!examples.length) return null
  return (
    <ul className="flex flex-col gap-2">
      {examples.slice(0, EXAMPLE_LIMIT).map((example) => (
        <li key={example.inboxItemId}>
          <GuestVoiceExampleLink example={example} propertyId={propertyId} />
        </li>
      ))}
    </ul>
  )
}

/**
 * A detail's example reviews. No review words are shown: this release cannot check a
 * whole review for names, so every example is a direct link only. The count above
 * never depends on how many examples can be opened.
 */
export function GuestVoiceEvidence({
  evidence,
}: Readonly<{ evidence: GuestVoiceEvidenceView }>) {
  return (
    <section data-slot="guest-voice-evidence" className="flex flex-col gap-3">
      <SectionTitle level={3}>Example reviews</SectionTitle>
      {evidence.access === 'refused' ? (
        <p className="text-sm text-muted-foreground">
          Examples aren’t available with your access.
        </p>
      ) : evidence.examples.length ? (
        <GuestVoiceExampleList examples={evidence.examples} />
      ) : (
        <p className="text-sm text-muted-foreground">No examples to show.</p>
      )}
    </section>
  )
}
