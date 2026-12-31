// Login form component.
// Per conventions: receives mutation as prop, uses TanStack Form + Zod schema from DTO.
// Never imports server functions directly (dependency rules).

import { AuthCard, AuthScreen } from '#/components/layout/auth-layout'
import { Mail } from 'lucide-react'
import { InlineLink } from '#/components/ui/inline-link'
import { useState } from 'react'
import { useForm } from '@tanstack/react-form'
import { FieldGroup } from '#/components/ui/field'
import { SubmitButton } from '#/components/forms/submit-button'
import { FormErrorBanner } from '#/components/forms/form-error-banner'
import { submitHandler } from '#/components/forms/form-submit'
import { FormTextField } from '#/components/forms/form-text-field'
import type { BaseFieldApi } from '#/components/forms/form-text-field'
import { signInInputSchema } from '#/contexts/identity/members/invitation.contracts'
import { isEmailNotVerified } from './email-not-verified'
import { UnverifiedEmailNotice } from './unverified-email-notice'

type SignInVariables = { email: string; password: string }

import type { Action } from '#/components/hooks/use-action'

type Props = Readonly<{
  mutation: Action<{ data: SignInVariables }>
  /** Mails a fresh verification link, for an address sign-in found unverified. */
  resendVerification: (input: { data: { email: string } }) => Promise<unknown>
}>

export function LoginScreen(props: Props) {
  return (
    <AuthScreen>
      <AuthCard
        title="Welcome back"
        description="Sign in to your Reputation Key account."
      >
        <LoginForm {...props} />
        <div className="mt-6 space-y-1 border-t pt-5 text-sm">
          <p className="font-semibold">New to Reputation Key?</p>
          <p className="text-muted-foreground">
            Open the invitation email from your account admin to create your account.
          </p>
        </div>
      </AuthCard>
    </AuthScreen>
  )
}

export function LoginForm({ mutation, resendVerification }: Props) {
  // The attempt that was just made: the field may be edited afterwards, but the
  // notice is about the attempt. Its id keys the notice, so each attempt gets a
  // fresh one: what a resend did for one attempt (link sent, or refused by the
  // rate limit) is never shown for the next, even when the refusal comes back
  // before React has rendered the pending state in between.
  const [attempt, setAttempt] = useState({ id: 0, email: '' })
  const form = useForm({
    defaultValues: {
      email: '',
      password: '',
    } satisfies SignInVariables,
    validators: {
      onSubmit: signInInputSchema,
    },
    onSubmit: async ({ value }: { value: SignInVariables }) => {
      setAttempt((previous) => ({ id: previous.id + 1, email: value.email }))
      await mutation({ data: value })
    },
  })

  return (
    <form method="post" onSubmit={submitHandler(form)} className="space-y-4">
      <FieldGroup>
        <form.Field name="email">
          {(field: BaseFieldApi) => (
            <FormTextField
              field={field}
              label="Email"
              id="login-email"
              type="email"
              leadingIcon={<Mail aria-hidden />}
              placeholder="you@example.com"
              autoComplete="email"
            />
          )}
        </form.Field>

        <form.Field name="password">
          {(field: BaseFieldApi) => (
            <FormTextField
              field={field}
              label="Password"
              id="login-password"
              type="password"
              revealPassword="password"
              description={<InlineLink to="/reset-password">Forgot password?</InlineLink>}
              placeholder="Enter your password"
              autoComplete="current-password"
            />
          )}
        </form.Field>
      </FieldGroup>

      {isEmailNotVerified(mutation.error) ? (
        <UnverifiedEmailNotice
          key={attempt.id}
          email={attempt.email}
          resendVerification={resendVerification}
        />
      ) : (
        <FormErrorBanner error={mutation.error} />
      )}
      <SubmitButton mutation={mutation} form={form} className="w-full">
        Sign in
      </SubmitButton>
    </form>
  )
}
