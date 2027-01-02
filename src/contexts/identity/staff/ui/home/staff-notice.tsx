import { Eye, LockKeyhole, Star, UsersRound, UserRound } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { TouchInlineLink } from '#/components/ui/inline-touch-link'
import { FormErrorBanner } from '#/components/forms/form-error-banner'

type Props = Readonly<{
  propertyName?: string
  pending: boolean
  error: unknown
  onAccept: () => void
}>

const LINES = [
  {
    icon: <UsersRound />,
    title: 'Offer it to every customer',
    text: 'Offer your code to every customer, not only those who seem happy. Never ask for a good rating, or for a customer to mention you.',
  },
  {
    icon: <Star />,
    title: 'There’s no reward for high ratings',
    text: "You aren't rewarded for high ratings. A high rating from very few customers, or no scans for a while, may prompt a chat.",
  },
  {
    icon: <Eye />,
    title: 'What your managers see',
    text: 'Your managers see your ratings and scans, the private notes customers leave through your code, and how many customers opened Google.',
  },
  {
    icon: <UserRound />,
    title: 'What colleagues can see',
    text: 'If your manager turns on the staff list, colleagues here can see your scan count.',
  },
]

export function StaffNotice(props: Props) {
  return <StaffNoticeContent {...props} />
}

export function StaffNoticeContent({ propertyName, pending, error, onAccept }: Props) {
  return (
    <section className="staff-step">
      <div className="staff-step__account">
        <LockKeyhole size={16} aria-hidden />
        Staff account
      </div>
      <h1 className="staff-step__title">Before you start</h1>
      {propertyName ? (
        <p className="staff-step__intro">How to use your code at {propertyName}</p>
      ) : null}
      <ul className="staff-step__list">
        {LINES.map((line) => (
          <li key={line.text}>
            <span className="staff-step__glyph" aria-hidden="true">
              {line.icon}
            </span>
            <div>
              <p className="font-semibold">{line.title}</p>
              <p className="mt-1 text-muted-foreground">{line.text}</p>
            </div>
          </li>
        ))}
      </ul>
      <div className="staff-step__foot">
        <FormErrorBanner error={error} />
        <Button pending={pending} pendingLabel="Saving…" onClick={onAccept}>
          Got it
        </Button>
        <TouchInlineLink to="/privacy">Privacy notice</TouchInlineLink>
      </div>
    </section>
  )
}
