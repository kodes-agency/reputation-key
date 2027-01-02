import { useQueryClient, queryOptions, useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { useActionMutation } from '#/components/hooks/use-action-mutation'
import { propertyIdFromLocation } from '#/components/hooks/use-property-id'
import { PageHeader } from '#/components/layout/page-header'
import { trailCrumbs } from '#/components/layout/page-identity'
import {
  appLocationStore,
  useAppLocationOwner,
} from '#/components/layout/shell-continuity'
import { AccountReplyVoicePanel } from '#/contexts/reputation/library/ui/account-reply-voice'
import type { SaveAccountReplyVoice } from '#/contexts/reputation/library/contracts'
import { roleUnavailable } from '#/shared/auth/route-notice'
import { can } from '#/shared/domain/permissions'
import { useTenantScope } from '#/shared/hooks/useTenantScope'
import { inboxKeys, propertyKeys, reviewKeys } from '#/shared/queries/query-keys'
import { tenantScope, type TenantScope } from '#/shared/queries/tenant-scope'

function accountVoiceQuery(scope: TenantScope) {
  return queryOptions({
    queryKey: [...reviewKeys.all, 'account-reply-voice', scope] as const,
    queryFn: async () =>
      (await import('#/contexts/reputation/server/reply-library')).getAccountReplyVoiceFn(
        { data: {} },
      ),
    staleTime: 0,
  })
}

export const Route = createFileRoute('/_authenticated/settings/reply-voice')({
  staticData: {
    page: { title: 'Reply voice', tier: 'narrow', under: 'settings', headerLines: 0 },
  },
  beforeLoad: ({ context }) => {
    if (!can(context.role, 'reply_library.manage'))
      throw roleUnavailable('Reply voice', 'profile')
  },
  loader: ({ context }) =>
    context.queryClient.ensureQueryData(accountVoiceQuery(tenantScope(context))),
  component: ReplyVoiceRoute,
})

function ReplyVoiceRoute() {
  const scope = useTenantScope()
  const client = useQueryClient()
  const query = accountVoiceQuery(scope)
  const { data } = useSuspenseQuery(query)
  const selection = appLocationStore.getSelection(useAppLocationOwner())
  const previous = propertyIdFromLocation(selection?.pathname, selection?.search)
  const property = data.properties.find(({ id }) => id === previous)
  const action = useActionMutation(
    async (input: { data: SaveAccountReplyVoice }) =>
      (
        await import('#/contexts/reputation/server/reply-library')
      ).saveAccountReplyVoiceFn(input),
    {
      successMessage: 'Reply defaults saved',
      invalidateKeys: [
        reviewKeys.all,
        inboxKeys.details(),
        propertyKeys.setupSummaries(),
        ...data.properties.map(({ id }) => propertyKeys.setup(id)),
      ],
      onError: () => void client.invalidateQueries({ queryKey: query.queryKey }),
    },
  )
  return (
    <>
      <PageHeader
        title="Reply voice"
        breadcrumbs={trailCrumbs('settings', {}, 'Reply voice')}
      />
      <AccountReplyVoicePanel
        key={scope.userId + ':' + scope.organizationId}
        account={data}
        action={action}
        propertyId={property?.id}
      />
    </>
  )
}
