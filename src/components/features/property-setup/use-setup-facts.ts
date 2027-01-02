import { useTenantScope } from '#/shared/hooks/useTenantScope'
import { useQueries, useQuery } from '@tanstack/react-query'
import type { MerchantAiNoticeDto } from '#/contexts/identity/consent/merchant-ai-notice.contracts'
import {
  portalKeys,
  propertyKeys,
  reviewKeys,
  createKeys,
} from '#/shared/queries/query-keys'
import type {
  PropertySetupFns,
  SetupImportedProperty,
  SetupMember,
} from './property-setup-contract'
import type { SetupFocus, SetupPropertyFacts } from './setup-plan'
import { hasFailed, isRetrying } from '#/components/hooks/is-retrying'
import { retainedAccess } from '#/components/layout/route-query-cache'

export type SetupFactsState =
  | Readonly<{ status: 'loading' }>
  | Readonly<{ status: 'error'; retry: () => void; retrying: boolean }>
  | Readonly<{
      status: 'ready'
      facts: readonly SetupPropertyFacts[]
      members: ReadonlyMap<string, SetupMember>
      notice: MerchantAiNoticeDto | null
    }>

/** One fresh read per imported property; the import just created them. */
function usePerProperty<TData>(
  properties: readonly SetupImportedProperty[],
  read: (propertyId: string) => Readonly<{
    queryKey: readonly unknown[]
    queryFn: () => Promise<TData>
  }>,
) {
  return useQueries({
    queries: properties.map((property) => ({
      ...read(property.propertyId),
      staleTime: 0,
    })),
  })
}

type SetupRead = Readonly<{
  data: unknown
  isError: boolean
  isFetching: boolean
  errorUpdateCount: number
  refetch: () => unknown
}>

/**
 * Loading until every read has data. Data outlives a failed background
 * refetch, so once everything has loaded the step stays ready; an error only
 * matters before that, and its retry reads only what failed.
 */
export function settleSetupReads(
  reads: readonly SetupRead[],
):
  | Readonly<{ status: 'loading' }>
  | Extract<SetupFactsState, { status: 'error' }>
  | Readonly<{ status: 'ready' }> {
  if (reads.every((read) => read.data !== undefined)) return { status: 'ready' }
  if (!reads.some((read) => hasFailed(read))) return { status: 'loading' }
  return {
    status: 'error',
    retry: () => {
      for (const read of reads) if (read.isError) void read.refetch()
    },
    retrying: isRetrying(reads),
  }
}

type SetupResult<K extends keyof PropertySetupFns> = Awaited<
  ReturnType<PropertySetupFns[K]>
>

function aiFacts(
  ai: SetupResult<'listMerchantAiOverview'>['properties'][number] | undefined,
  focus?: SetupFocus,
) {
  // A property outside the viewer's AI management scope is not asked.
  if (!ai) return { aiDecided: true }
  if (!focus)
    return { aiDecided: ai.state === 'enabled' || ai.decisionDeferredAt !== null }
  if (focus === 'ai' && !ai.googleBindingActive)
    return { aiDecided: true, aiNeedsGoogle: true }
  return {
    aiDecided:
      ai.state !== 'disabled' ||
      ai.noticeVersion !== null ||
      ai.decisionDeferredAt !== null ||
      !ai.googleBindingActive,
  }
}

function managerFacts(
  state: SetupResult<'listPropertyResponsibleManagers'> | undefined,
  focus?: SetupFocus,
) {
  return {
    ...(focus === 'alerts' && state ? { managerRevision: state.revision } : {}),
    managerIds: state?.assignments.map((assignment) => assignment.userId) ?? [],
    eligibleManagerIds: state?.eligibleManagers.map((manager) => manager.userId) ?? [],
  }
}

function replyFacts(
  setup: SetupResult<'getPropertySetup'> | undefined,
  library: SetupResult<'getReplyLibrary'> | undefined,
) {
  if (!setup || !library?.canManage) return {}
  // Protect existing defaults even when the checklist was read before a save.
  return {
    replyVoiceConfigured:
      setup.steps.some(
        (step) => step.key === 'reply_voice' && step.status === 'complete',
      ) ||
      library.voiceVersion.property > 0 ||
      (library.hasAccountDefaults ?? library.voiceVersion.account > 0),
    replyVoice: library.voice,
    replyVoiceVersion: library.voiceVersion,
  }
}

/**
 * Everything the setup questions depend on, read fresh: the import just
 * created these properties, so cached lists are stale by definition.
 */
function useSetupReads(
  properties: readonly SetupImportedProperty[],
  fns: PropertySetupFns,
  focus?: SetupFocus,
) {
  const wantsAi = !focus || focus === 'ai'
  const wantsManagers = !focus || focus === 'alerts'
  const wantsStyle = !focus || focus === 'style'
  const { identityKeys } = createKeys(useTenantScope())
  const list = useQuery({
    ...retainedAccess,
    queryKey: propertyKeys.list(),
    queryFn: () => fns.listProperties(),
    staleTime: 0,
  })
  const overview = useQuery({
    ...retainedAccess,
    enabled: wantsAi,
    queryKey: identityKeys.merchantAiOverview(),
    queryFn: () => fns.listMerchantAiOverview(),
    staleTime: 0,
  })
  const notice = useQuery({
    ...retainedAccess,
    enabled: wantsAi,
    queryKey: identityKeys.merchantAiNotice(),
    queryFn: async () => (await fns.getMerchantAiAuthorization({ data: {} })).notice,
    staleTime: 60_000,
  })
  const members = useQuery({
    enabled: wantsManagers,
    ...retainedAccess,
    queryKey: identityKeys.members(),
    queryFn: () => fns.listMembers(),
    staleTime: 30_000,
  })
  const managers = usePerProperty(wantsManagers ? properties : [], (propertyId) => ({
    ...retainedAccess,
    queryKey: propertyKeys.responsibleManagers(propertyId),
    queryFn: () => fns.listPropertyResponsibleManagers({ data: { propertyId } }),
  }))
  const experiences = usePerProperty(focus ? [] : properties, (propertyId) => ({
    queryKey: portalKeys.propertyExperience(propertyId),
    queryFn: () => fns.getPropertyPortalExperience({ data: { propertyId } }),
  }))
  const setups = usePerProperty(wantsStyle ? properties : [], (propertyId) => ({
    ...retainedAccess,
    queryKey: propertyKeys.setup(propertyId),
    queryFn: () => fns.getPropertySetup({ data: { propertyId } }),
  }))
  const replyLibraries = usePerProperty(wantsStyle ? properties : [], (propertyId) => ({
    ...retainedAccess,
    queryKey: reviewKeys.replyLibrary(propertyId),
    queryFn: () => fns.getReplyLibrary({ data: { propertyId } }),
  }))

  const settled = settleSetupReads([
    list,
    ...(wantsAi ? [overview, notice] : []),
    ...(wantsManagers ? [members] : []),
    ...managers,
    ...experiences,
    ...setups,
    ...replyLibraries,
  ])
  return {
    wantsAi,
    wantsManagers,
    wantsStyle,
    list,
    overview,
    notice,
    members,
    managers,
    experiences,
    setups,
    replyLibraries,
    settled,
  }
}

export function useSetupFacts(
  properties: readonly SetupImportedProperty[],
  fns: PropertySetupFns,
  focus?: SetupFocus,
): SetupFactsState {
  const {
    wantsAi,
    wantsManagers,
    wantsStyle,
    list,
    overview,
    notice,
    members,
    managers,
    experiences,
    setups,
    replyLibraries,
    settled,
  } = useSetupReads(properties, fns, focus)
  if (settled.status !== 'ready') return settled
  if (
    !list.data ||
    (wantsAi && (!overview.data || !notice.data)) ||
    (wantsManagers && !members.data)
  )
    return { status: 'loading' }

  const propertyById = new Map(
    list.data.properties.map((property) => [String(property.id), property]),
  )
  const aiById = new Map(
    overview.data?.properties.map((entry) => [entry.propertyId, entry]),
  )
  const facts = properties.flatMap((imported, index): SetupPropertyFacts[] => {
    const property = propertyById.get(imported.propertyId)
    const managerState = managers[index]?.data
    const experience = experiences[index]?.data
    const setup = setups[index]?.data
    const replyLibrary = replyLibraries[index]?.data
    // Removed since the import finished: nothing left to set up.
    if (
      !property ||
      (focus && property.lifecycleState !== 'active') ||
      (wantsManagers && !managerState) ||
      (!focus && !experience) ||
      (wantsStyle && (!setup || !replyLibrary))
    )
      return []
    const ai = aiById.get(imported.propertyId)
    return [
      {
        propertyId: imported.propertyId,
        propertyName: property.name,
        publicDisplayName: experience?.profile?.displayName ?? null,
        publicDisplayNameConfirmed: experience?.publicDisplayNameConfirmed ?? false,
        inboxHistoryChosen: property.inboxHistory !== null,
        countryCode: property.countryCode ?? null,
        replyLanguage: property.defaultReplyLanguage ?? null,
        ...aiFacts(ai, focus),
        ...managerFacts(managerState, focus),
        ...replyFacts(setup, replyLibrary),
      },
    ]
  })
  return {
    status: 'ready',
    facts,
    notice: wantsAi ? (notice.data ?? null) : null,
    members: new Map(
      members.data?.members.map((member) => [
        member.userId,
        { userId: member.userId, name: member.name, email: member.email },
      ]),
    ),
  }
}
