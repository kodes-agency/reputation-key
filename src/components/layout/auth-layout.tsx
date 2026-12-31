// Shared layout for the login/join/reset pages. For errors use FormErrorBanner (components/forms/).

import { useServedNow } from '#/components/hooks/served-clock'
import { ControlSize } from '#/components/ui/control-size'
import type { LucideIcon } from 'lucide-react'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#/components/ui/card'
import { InlineLink } from '#/components/ui/inline-link'

// The entry routes have their own frame. Session-aware invitations and
// unavailable pages keep the public Account menu and use just the card.
export function AuthScreen({ children }: Readonly<{ children: React.ReactNode }>) {
  const year = useServedNow().getUTCFullYear()
  return (
    <main
      data-auth-screen
      className="grid min-h-svh grid-rows-[auto_1fr] bg-muted p-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] lg:grid-rows-1 lg:p-4"
    >
      <div className="relative isolate flex flex-col gap-10 overflow-hidden rounded-xl bg-primary p-5 text-primary-foreground lg:gap-28 lg:p-12 dark:bg-background dark:text-foreground">
        <div className="flex items-center gap-3 text-lg font-bold tracking-tight">
          <img alt="" src="/auth/keyhole.svg" width="27" height="27" />
          Reputation Key
        </div>
        <p className="hidden max-w-sm font-display text-4xl leading-tight font-bold tracking-tight lg:block xl:text-5xl">
          <span aria-hidden className="mb-6 block h-1 w-12 bg-rating" />
          Every customer has a story to tell.
        </p>
        <img
          src="/auth/harbour-house.webp"
          width="1536"
          height="864"
          alt=""
          loading="lazy"
          className="absolute right-0 bottom-[4%] -z-10 hidden h-[54%] w-full object-cover object-[90%_50%] [mask-image:linear-gradient(transparent,black_24%,black_75%,transparent)] lg:block"
        />
      </div>
      <div className="flex min-w-0 flex-col items-center justify-between gap-5 pt-4 pb-2 lg:px-6 lg:pt-12">
        <div className="my-auto w-full">{children}</div>
        <p className="text-center text-xs text-muted-foreground">
          © {year} Fortunatus EOOD ·{' '}
          <InlineLink to="/privacy" underline="always">
            Privacy notice
          </InlineLink>
        </p>
      </div>
    </main>
  )
}

type AuthCardProps = Readonly<{
  icon?: LucideIcon
  title: string
  description: string
  children: React.ReactNode
}>

export function AuthCard({ title, description, children, icon: Icon }: AuthCardProps) {
  return (
    <div className="flex min-h-[60svh] items-center justify-center p-4 in-[[data-auth-screen]]:px-0">
      <Card className="w-full max-w-lg">
        <CardHeader>
          {Icon ? (
            <div className="mb-3 grid size-12 place-items-center rounded-xl bg-accent text-accent-foreground">
              <Icon aria-hidden />
            </div>
          ) : null}
          <CardTitle as="h1" className="font-display text-3xl tracking-tight">
            {title}
          </CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        <CardContent>
          <ControlSize value="touch">{children}</ControlSize>
        </CardContent>
      </Card>
    </div>
  )
}

type AuthFooterLinkProps = Readonly<{
  message: string
  linkText: string
  to: '/login' | '/join' | '/reset-password' | '/dashboard' | '/accept-invitation'
}>

export function AuthFooterLink({ message, linkText, to }: AuthFooterLinkProps) {
  return (
    <p className="mt-6 text-center text-sm text-muted-foreground">
      {message} <InlineLink to={to}>{linkText}</InlineLink>
    </p>
  )
}
