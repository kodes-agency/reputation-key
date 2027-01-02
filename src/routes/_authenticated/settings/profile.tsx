import { z } from 'zod/v4'
import { tenantScope } from '#/shared/queries/tenant-scope'
import { useTenantScope } from '#/shared/hooks/useTenantScope'
import { createFileRoute, useRouter } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { PageHeader } from '#/components/layout/page-header'
import { trailCrumbs } from '#/components/layout/page-identity'
import { useServerFn } from '@tanstack/react-start'
import { useActionMutation } from '#/components/hooks/use-action-mutation'
import {
  updateProfileFn,
  updateUserImageFn,
} from '#/contexts/identity/server/auth-settings'
import {
  requestAvatarUpload,
  finalizeAvatarUpload,
} from '#/contexts/identity/server/organizations.upload'
import { updateNotificationUserSettingsFn } from '#/contexts/feed/server/notifications'
import { ProfileSettingsPage } from '#/contexts/identity/members/ui/profile-settings-page'
import { TimezoneAndFormatCard } from '#/contexts/feed/preferences/ui/timezone-and-format-card'
import { notificationUserSettingsQuery } from '#/routes/-queries/route-queries'
import { createKeys } from '#/shared/queries/query-keys'
import { invalidateShellContext } from '#/shared/queries/shell-context-cache'

const NO_ACTIVE_ORGANIZATION = 'no-active-organization'

export const Route = createFileRoute('/_authenticated/settings/profile')({
  validateSearch: z.object({
    edit: z.enum(['details', 'format']).optional().catch(undefined),
  }),
  staticData: { page: { title: 'Profile', tier: 'narrow', under: 'settings' } },
  loader: async ({ context }) => {
    // Awaited, so the server renders the card the client hydrates: rendering
    // it on one side and its loading state on the other is a hydration
    // mismatch, and React then re-renders the page under the reader's first
    // click. `prefetchQuery` never throws, so a failed read shows in the card,
    // with Try again, and never takes the name and avatar down with it.
    // No retry here: a failing read would hold the whole page for it.
    await context.queryClient.prefetchQuery({
      ...notificationUserSettingsQuery(tenantScope(context)),
      retry: false,
    })
  },
  component: ProfileSettings,
})

function ProfileSettings() {
  const scope = useTenantScope()
  const { notificationKeys, identityKeys } = createKeys(scope)
  const ctx = Route.useRouteContext()
  const { edit } = Route.useSearch()
  const router = useRouter()
  const queryClient = useQueryClient()
  const organizationId = ctx.activeOrganization?.id ?? NO_ACTIVE_ORGANIZATION
  // The name and avatar are not a Query: the form's saved values and the top bar's
  // account menu are the `user` that `_authenticated`'s `beforeLoad` puts in the route
  // context. A save therefore has the router load again, which runs every `beforeLoad`
  // on the open page and so reads the session. The filter is what keeps that from being
  // the whole router: only `_authenticated` is marked stale (its own loader reads from
  // the Query cache), so every other page, open or cached, keeps the data it loaded.
  // The shell remembers the session for 30 seconds, so it is forgotten
  // first: otherwise `beforeLoad` would answer with the name from before the save.
  const readSignedInUserAgain = () => {
    invalidateShellContext(queryClient)
    return router.invalidate({ filter: (match) => match.routeId === '/_authenticated' })
  }
  const updateProfile = useActionMutation(updateProfileFn, {
    successMessage: 'Profile saved',
    // Two Query caches hold the name as well: the member list, which Members, Inbox,
    // Portals and Goals name a member from, and the invitations ("Sent … by …"). Neither
    // is on screen here, so this asks the server for nothing: the next page to show them
    // reads again, where it would have drawn the old name for the rest of its 30 seconds.
    invalidateKeys: [identityKeys.members(), identityKeys.organizationInvitations()],
    // Awaited: the save resolves with the saved name already the form's baseline, so
    // the form never shows saved edits as unsaved (dirty, with a Reset to the old name).
    onSuccess: readSignedInUserAgain,
  })
  // Both are immediate actions: the avatar setting says a refusal, so neither passes an
  // `errorMessage`. Neither waits for the read: the setting draws its own outcome the
  // moment the save lands and hands the focus on when Remove leaves with the picture,
  // and the top bar follows.
  const updateUserImage = useActionMutation(updateUserImageFn, {
    successMessage: 'Avatar updated',
    onSuccess: () => void readSignedInUserAgain(),
  })
  const removeUserImage = useActionMutation(updateUserImageFn, {
    successMessage: 'Avatar removed',
    onSuccess: () => void readSignedInUserAgain(),
  })
  const requestUpload = useServerFn(requestAvatarUpload)
  const finalizeUpload = useServerFn(finalizeAvatarUpload)
  // Timezone and date format are the person's clock: quiet hours, the
  // daily digest and every notification time go by them. They are kept per
  // Organization membership, so only an active Organization has them.
  const userSettings = useQuery(notificationUserSettingsQuery(scope))
  const updateUserSettings = useActionMutation(updateNotificationUserSettingsFn, {
    invalidateKeys: [notificationKeys.userSettings(organizationId)],
  })

  return (
    <>
      <PageHeader
        title="Profile"
        description="Your name and avatar are shared across properties. Your time zone and date format apply to you."
        breadcrumbs={trailCrumbs('settings', {}, 'Profile')}
      />
      <div className="mt-6 space-y-6">
        <ProfileSettingsPage
          user={ctx.user}
          role={ctx.role}
          edit={edit}
          updateProfile={updateProfile}
          updateUserImage={updateUserImage}
          removeUserImage={removeUserImage}
          requestAvatarUpload={requestUpload}
          finalizeAvatarUpload={finalizeUpload}
          clock={ctx.activeOrganization ? userSettings.data : null}
          formatting={
            ctx.activeOrganization && userSettings.data !== null ? (
              <TimezoneAndFormatCard
                settings={userSettings.data}
                failed={
                  userSettings.errorUpdateCount > 0 && userSettings.data === undefined
                }
                retrying={userSettings.isFetching}
                onRetry={() => void userSettings.refetch()}
                organizationId={ctx.activeOrganization.id}
                organizationName={ctx.activeOrganization.name}
                updateUserSettings={updateUserSettings}
              />
            ) : null
          }
        />
      </div>
    </>
  )
}
