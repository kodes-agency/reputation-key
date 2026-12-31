import { useTenantScope } from '#/shared/hooks/useTenantScope'
import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { renderQrPreviewDataUrl } from '#/components/features/portal/portal-share/portal-qr'
import { createKeys } from '#/shared/queries/query-keys'
import type { StaffHomeFns } from './types'

export function useStaffCode(
  read: StaffHomeFns['getMyCode'],
  participationId: string,
  codeVersion: number | null,
) {
  const { staffSelfKeys } = createKeys(useTenantScope())
  const paused = codeVersion === null
  const code = useQuery({
    queryKey: staffSelfKeys.codeVersion(participationId, codeVersion),
    queryFn: async () => {
      const answer = await read({ data: { participationId } })
      return answer.state === 'live'
        ? { ...answer, preview: await renderQrPreviewDataUrl(answer.qr) }
        : answer
    },
    staleTime: 0,
    gcTime: Infinity,
    retry: false,
    refetchOnWindowFocus: 'always',
    enabled: !paused,
  })
  const { refetch } = code
  useEffect(() => {
    const refresh = () => {
      if (!paused) void refetch({ cancelRefetch: false })
    }
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refetch, paused])
  return code
}
