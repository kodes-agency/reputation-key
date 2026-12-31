// Login page
import { createFileRoute, redirect, useNavigate, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useQueryClient } from '@tanstack/react-query'
import { getSession, ensureActiveOrg } from '#/shared/auth/auth.functions'
import { LoginScreen } from '#/contexts/identity/members/ui/login/login-form'
import {
  resendVerificationEmail,
  signInUser,
} from '#/contexts/identity/server/organizations.registration'
import { useActionMutation } from '#/components/hooks/use-action-mutation'
import { safeReturnPath } from '#/shared/auth/safe-return-path'
import { z } from 'zod/v4'
import { clearTenantCacheBeforeNavigation } from '#/shared/queries/tenant-cache-transition'

// The index sends signed-in visitors through Login too. Neither path makes
// progress as a sign-in continuation.
function returnPath(value: unknown) {
  const path = safeReturnPath(value)
  const [page] = (path ?? '').split(/[?#]/u, 1)
  if (!page || page === '/' || page === '/login' || page === '/login/') return undefined
  return path
}

const loginSearchSchema = z.object({
  redirect: z.string().optional().catch(undefined).transform(returnPath),
})

export const Route = createFileRoute('/login')({
  validateSearch: loginSearchSchema,
  beforeLoad: async ({ search }) => {
    const session = await getSession()
    if (session) {
      if (search.redirect) throw redirect({ href: search.redirect })
      const { signInDestination } = await import('./-sign-in-destination')
      throw redirect(await signInDestination())
    }
  },
  component: LoginPage,
})

function LoginPage() {
  const search = Route.useSearch()
  const navigate = useNavigate()
  const router = useRouter()
  const queryClient = useQueryClient()
  const resendVerification = useServerFn(resendVerificationEmail)

  const mutation = useActionMutation(useServerFn(signInUser), {
    onSuccess: async () => {
      await ensureActiveOrg()
      await clearTenantCacheBeforeNavigation(queryClient, async () => {
        if (search.redirect) {
          router.history.push(search.redirect)
          return
        }
        const { signInDestination } = await import('./-sign-in-destination')
        const destination = await signInDestination()
        await navigate(destination)
      })
    },
  })

  return <LoginScreen mutation={mutation} resendVerification={resendVerification} />
}
