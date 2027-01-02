import { Check, Inbox, QrCode, ShieldCheck, X } from 'lucide-react'
import type { BetaInteractiveRole } from '#/shared/domain/beta-interactive-role'
import { PageHeader } from '#/components/layout/page-header'
import { BackButton } from '#/components/ui/back-link'
import { Button } from '#/components/ui/button'
import { SectionTitle } from '#/components/ui/section-title'
import { Alert, AlertDescription } from '#/components/ui/alert'
import { MANAGER_LIMIT, roleLabel } from '#/contexts/identity/members/ui/role-utils'

const choices = [
  {
    role: 'PropertyManager',
    title: 'Answer reviews',
    label: 'Add a manager',
    Icon: Inbox,
    rights: [
      'Reads and answers reviews',
      'Looks after portals, goals and staff',
      'Opens only the properties you choose',
    ],
    limits: [MANAGER_LIMIT],
  },
  {
    role: 'Member',
    title: 'Collect ratings',
    label: 'Add staff',
    Icon: QrCode,
    rights: ['Shows customers their own QR code', 'Sees their own scans and ratings'],
    limits: ['Can’t read or answer reviews', 'Can’t open settings'],
  },
  {
    role: 'AccountAdmin',
    title: 'Run everything',
    label: `Add an ${roleLabel('AccountAdmin')}`,
    Icon: ShieldCheck,
    rights: [
      'Does everything a manager does',
      'Opens every property, new ones too',
      'Connects Google and turns on AI',
      'Adds managers and other admins',
    ],
    limits: [],
  },
] as const

export function AddPerson({
  back,
  invite,
  addStaff,
  admins,
}: Readonly<{
  back: () => void
  invite?: (role: BetaInteractiveRole) => void
  addStaff?: () => void
  admins: readonly string[]
}>) {
  return (
    <div className="space-y-6">
      <BackButton autoFocus label="Team" flush onClick={back} />
      <PageHeader
        title="What will this person do?"
        titleOnPhone
        description="Choose one. You can give more access later."
      />
      <div className="grid gap-4 lg:grid-cols-3">
        {choices.map(({ role, title, label, Icon, rights, limits }) => {
          const select =
            role === 'Member' ? addStaff : invite ? () => invite(role) : undefined
          return (
            <section
              key={role}
              className="flex min-w-0 flex-col gap-4 rounded-xl border p-4 md:p-6"
            >
              <div className="flex items-center gap-3 lg:flex-col lg:items-start">
                <div className="rounded-lg bg-accent p-3 text-primary">
                  <Icon aria-hidden className="size-5" />
                </div>
                <div>
                  <SectionTitle>{title}</SectionTitle>
                  <p className="text-sm text-muted-foreground">
                    {role === 'Member' ? 'Staff' : roleLabel(role)}
                  </p>
                </div>
              </div>
              <ul className="space-y-2 text-sm">
                {rights.map((right) => (
                  <li key={right} className="flex gap-2">
                    <Check aria-hidden className="size-4 shrink-0 text-primary" />
                    {right}
                  </li>
                ))}
                {limits.map((limit) => (
                  <li key={limit} className="flex gap-2 text-muted-foreground">
                    <X aria-hidden className="size-4 shrink-0" />
                    {limit}
                  </li>
                ))}
              </ul>
              <div className="mt-auto grid gap-2">
                {!select ? (
                  <p className="text-sm text-muted-foreground">
                    {role === 'Member'
                      ? 'Staff accounts are unavailable.'
                      : admins.length
                        ? `Ask ${admins.join(' or ')} to send this invitation.`
                        : `Only an ${roleLabel('AccountAdmin')} can send this invitation.`}
                  </p>
                ) : null}
                <Button variant="outline" disabled={!select} onClick={select}>
                  {label}
                </Button>
              </div>
            </section>
          )
        })}
      </div>
      {invite && addStaff ? (
        <Alert variant="info">
          <AlertDescription>
            Does someone answer reviews and collect ratings? Add them as a manager first.
            Once they’ve joined, add them to staff with the same email address to give
            them a QR code.
          </AlertDescription>
        </Alert>
      ) : null}
    </div>
  )
}
