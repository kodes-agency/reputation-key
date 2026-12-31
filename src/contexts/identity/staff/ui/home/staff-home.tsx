import { useEffect, useMemo, useState } from 'react'
import { useTenantScope } from '#/shared/hooks/useTenantScope'
import { StaffSurface } from './staff-surface'
import { StaffInstallContent, useStaffInstall } from './staff-install'
import { StaffHomeView } from './staff-home-view'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { RegionError } from '#/components/ui/region-error'
import {
  actionErrorMessage,
  useActionMutation,
} from '#/components/hooks/use-action-mutation'
import { STAFF_NOTICE_VERSION } from '#/contexts/identity/public-api'
import { createKeys } from '#/shared/queries/query-keys'
import { useStaffRefusal } from './use-staff-refusal'
import { StaffNotice } from './staff-notice'
import type { StaffHomeData, StaffHomeFns, StaffHomeSearch } from './types'

export function ownStaffParticipation(home: StaffHomeData, id: string | undefined) {
  return (
    home.participations.find((row) => row.participationId === id) ??
    home.participations[0]
  )
}

type StaffHomeProps = Readonly<{
  userId: string
  home: StaffHomeData
  search: StaffHomeSearch
  onSearch: (search: StaffHomeSearch) => void | Promise<void>
  fns: StaffHomeFns
  embedded?: boolean
}>
export function StaffHome(props: StaffHomeProps) {
  // Losing access clears the staff cache. Unmount every staff read before
  // revalidation so initialData cannot restore a revoked pass or start a loop.
  const refused = useStaffRefusal()
  if (refused)
    return (
      <StaffSurface embedded={props.embedded}>
        <RegionError
          message="Your staff access changed."
          description="Try again to check for an available code."
          retrying={false}
          onRetry={() => window.location.reload()}
        />
      </StaffSurface>
    )
  return <LiveStaffHome {...props} />
}

function LiveStaffHome({
  home,
  userId,
  search,
  onSearch,
  fns,
  embedded = false,
}: StaffHomeProps) {
  const scope = useTenantScope()
  const { staffSelfKeys } = useMemo(() => createKeys(scope), [scope])
  const [switching, setSwitching] = useState(false)
  const install = useStaffInstall(!embedded)
  const client = useQueryClient()
  const liveHome = useQuery({
    queryKey: staffSelfKeys.home(userId),
    queryFn: () => fns.getMyStaffHome(),
    initialData: home,
    retry: false,
    refetchOnWindowFocus: 'always',
    refetchInterval: 30_000,
  })
  // Passes stay warm across tabs. Forget obsolete images and in-flight reads
  // even when a change arrives while My results is open.
  useEffect(() => {
    for (const { participationId, codeVersion } of liveHome.data.participations) {
      client.removeQueries({
        queryKey: staffSelfKeys.code(participationId),
        predicate: (query) => query.queryKey.at(-1) !== codeVersion,
      })
    }
  }, [client, liveHome.data, staffSelfKeys])
  const acknowledge = useActionMutation(fns.acknowledgeStaffNotice, {
    onSuccess: () => client.invalidateQueries({ queryKey: staffSelfKeys.home(userId) }),
  })
  const participation = ownStaffParticipation(liveHome.data, search.p)
  const change = async (next: StaffHomeSearch) => {
    if (switching) return
    if (!next.p || next.p === search.p || next.p === participation?.participationId)
      return onSearch(next)
    // Keep a pass warm between tabs at the same hotel. A switch, including
    // switching back, must wait for that property's current live code.
    setSwitching(true)
    client.removeQueries({ queryKey: staffSelfKeys.code(next.p) })
    try {
      await onSearch(next)
    } finally {
      setSwitching(false)
    }
  }
  if (liveHome.isError && !liveHome.data)
    return (
      <StaffSurface embedded={embedded}>
        <RegionError
          message={actionErrorMessage(liveHome.error)}
          onRetry={() => void liveHome.refetch()}
          retrying={liveHome.isFetching}
        />
      </StaffSurface>
    )
  if (!participation)
    return (
      <StaffSurface embedded={embedded}>
        <p className="staff-message">Your code is paused. Ask your manager.</p>
      </StaffSurface>
    )
  if (!participation.noticeAcknowledged)
    return (
      <StaffSurface participation={participation} embedded={embedded}>
        <StaffNotice
          propertyName={participation.propertyName}
          pending={acknowledge.isPending}
          error={acknowledge.error}
          onAccept={() =>
            void acknowledge({ data: { version: STAFF_NOTICE_VERSION } }).catch(
              () => undefined,
            )
          }
        />
      </StaffSurface>
    )
  if (install.kind)
    return (
      <StaffSurface participation={participation} embedded={embedded}>
        <StaffInstallContent
          kind={install.kind}
          pending={install.pending}
          error={install.error}
          onShown={install.remember}
          onInstall={() => void install.install()}
          onSkip={install.finish}
        />
      </StaffSurface>
    )
  return (
    <StaffHomeView
      home={liveHome.data}
      participation={participation}
      search={search}
      onSearch={change}
      switching={switching}
      fns={fns}
      embedded={embedded}
    />
  )
}
