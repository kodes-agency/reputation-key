// Password reset request and completion page
import { KeyRound } from 'lucide-react'
import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod/v4'
import { authClient } from '#/shared/auth/auth-client'
import { AuthScreen, AuthCard, AuthFooterLink } from '#/components/layout/auth-layout'
import { ResetPasswordForm } from '#/contexts/identity/members/ui/reset-password/reset-password-form'
import { SetNewPasswordForm } from '#/contexts/identity/members/ui/reset-password/set-new-password-form'
import { useActionMutation } from '#/components/hooks/use-action-mutation'
import { InlineLink } from '#/components/ui/inline-link'

// A value this page cannot read is dropped, never an error: the router reads
// `?token=123456` as a number, and this is where a locked-out person starts
// over. Without a readable token the page offers to send a new link.
const resetPasswordSearch = z.object({
  token: z.string().optional().catch(undefined),
  error: z.string().optional().catch(undefined),
})

export const Route = createFileRoute('/reset-password')({
  validateSearch: resetPasswordSearch,
  component: () => (
    <AuthScreen>
      <ResetPasswordPage />
    </AuthScreen>
  ),
})

function ResetPasswordPage() {
  const { token, error } = Route.useSearch()

  if (error) {
    return (
      <AuthCard
        title="Reset link expired"
        description="This password reset link is invalid or has expired. Request a new link to try again."
      >
        <div className="text-center">
          <InlineLink to="/reset-password" className="text-sm">
            Request a new reset link
          </InlineLink>
        </div>
      </AuthCard>
    )
  }

  if (token) return <CompletePasswordReset token={token} />

  return <RequestPasswordReset />
}

function CompletePasswordReset({ token }: Readonly<{ token: string }>) {
  const mutation = useActionMutation(
    async (input: { newPassword: string; confirmPassword: string }) => {
      const result = await authClient.resetPassword({
        newPassword: input.newPassword,
        token,
      })
      if (result.error) {
        const invalidToken = result.error.code === 'INVALID_TOKEN'
        throw Object.assign(
          new Error(
            invalidToken
              ? 'This reset link is invalid or expired.'
              : (result.error.message ?? 'Failed to reset password.'),
          ),
          {
            _tag: 'AuthClientError' as const,
            code: invalidToken
              ? ('invalid_reset_token' as const)
              : ('reset_failed' as const),
          },
        )
      }
      return result.data
    },
  )

  if (mutation.isSuccess) {
    return (
      <AuthCard
        title="Password updated"
        description="Your password has been reset and your email address is verified. You can now sign in with your new password."
      >
        <div className="text-center">
          <InlineLink to="/login" className="text-sm">
            Sign in
          </InlineLink>
        </div>
      </AuthCard>
    )
  }

  return (
    <AuthCard
      title="Choose a new password"
      description="Use at least 8 characters. Choose a password you don’t use anywhere else."
    >
      <SetNewPasswordForm mutation={mutation} />
      <AuthFooterLink message="" linkText="Back to sign in" to="/login" />
    </AuthCard>
  )
}

function RequestPasswordReset() {
  const mutation = useActionMutation(async (input: { email: string }) => {
    const result = await authClient.requestPasswordReset({
      email: input.email,
      redirectTo: `${window.location.origin}/reset-password`,
    })
    if (result.error) {
      throw Object.assign(
        new Error(result.error.message ?? 'Failed to send reset email.'),
        { _tag: 'AuthClientError' as const, code: 'reset_failed' as const },
      )
    }
    return input.email
  })

  if (mutation.data) {
    return (
      <AuthCard
        title="Check your email"
        description={`If an account exists for ${mutation.data}, you'll receive a password reset link shortly.`}
      >
        <div className="text-center">
          <InlineLink to="/login" className="text-sm">
            Back to sign in
          </InlineLink>
        </div>
      </AuthCard>
    )
  }

  return (
    <AuthCard
      icon={KeyRound}
      title="Forgot your password?"
      description="Enter the email address you use to sign in. We’ll send you a link to reset your password."
    >
      <ResetPasswordForm mutation={mutation} />
      <AuthFooterLink message="Remember your password?" linkText="Sign in" to="/login" />
    </AuthCard>
  )
}
