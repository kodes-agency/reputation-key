import { createFileRoute } from '@tanstack/react-router'
import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
import { ChevronDown } from 'lucide-react'
import { toast } from 'sonner'
import {
  useActionMutation,
  actionErrorMessage,
} from '#/components/hooks/use-action-mutation'
import { PropertyReplyLanguageCard } from '#/contexts/property/profile/ui/property-reply-language-card'
import type { ScenarioCommand } from '#/contexts/reputation/library/scenario-voice.contracts'
import { ReplyScenarioEditor } from '#/contexts/reputation/library/ui/reply-scenario-editor'
import { ReplyVoiceCard } from '#/contexts/reputation/library/ui/reply-voice-card'
import { ReplyTemplateLibraryCard } from '#/contexts/reputation/library/ui/reply-template-library-card'
import { updateProperty } from '#/contexts/property/server/properties'
import { propertiesQuery, propertyQuery } from '#/routes/-queries/route-queries'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { inboxKeys, propertyKeys, reviewKeys } from '#/shared/queries/query-keys'
import {
  accountVoiceRefreshKeys,
  propertyReplyLibraryQuery,
  scenarioOutcome,
} from './-reply-library-query'

type ReplyLibraryServer = typeof import('#/contexts/reputation/server/reply-library')

const saveReplyVoiceLazily = async (
  input: Parameters<ReplyLibraryServer['saveReplyVoiceFn']>[0],
): Promise<Awaited<ReturnType<ReplyLibraryServer['saveReplyVoiceFn']>>> =>
  (await import('#/contexts/reputation/server/reply-library')).saveReplyVoiceFn(input)

const saveReplyTemplateLazily = async (
  input: Parameters<ReplyLibraryServer['saveReplyTemplateFn']>[0],
): Promise<Awaited<ReturnType<ReplyLibraryServer['saveReplyTemplateFn']>>> =>
  (await import('#/contexts/reputation/server/reply-library')).saveReplyTemplateFn(input)

const setReplyTemplateHiddenLazily = async (
  input: Parameters<ReplyLibraryServer['setReplyTemplateHiddenFn']>[0],
): Promise<Awaited<ReturnType<ReplyLibraryServer['setReplyTemplateHiddenFn']>>> =>
  (await import('#/contexts/reputation/server/reply-library')).setReplyTemplateHiddenFn(
    input,
  )

const resetReplyTemplateLazily = async (
  input: Parameters<ReplyLibraryServer['resetReplyTemplateFn']>[0],
): Promise<Awaited<ReturnType<ReplyLibraryServer['resetReplyTemplateFn']>>> =>
  (await import('#/contexts/reputation/server/reply-library')).resetReplyTemplateFn(input)

export const Route = createFileRoute(
  '/_authenticated/properties/$propertyId/settings/replies',
)({
  loader: ({ params: { propertyId }, context }) =>
    import('./-gate').then(({ default: load }) => load(context, propertyId)),
  component: PropertyRepliesSettings,
})

function PropertyRepliesSettings() {
  const { propertyId } = Route.useParams()
  const { can: canDo } = usePermissions()
  const { data } = useSuspenseQuery(propertyQuery(propertyId))
  const { data: properties } = useSuspenseQuery(propertiesQuery)
  const updateReplyLanguage = useActionMutation(updateProperty, {
    successMessage: 'Reply language saved',
    invalidateKeys: [
      propertyKeys.list(),
      propertyKeys.detail(propertyId),
      reviewKeys.replyLibrary(propertyId),
      inboxKeys.details(),
    ],
  })
  const languageCard = canDo('property.update') ? (
    <PropertyReplyLanguageCard
      key={`${propertyId}:${data.property.defaultReplyLanguage ?? 'unconfigured'}`}
      property={data.property}
      updateProperty={updateReplyLanguage}
    />
  ) : null

  if (!canDo('reply.manage')) return languageCard

  return (
    <>
      {languageCard}
      <ReplyLibrarySettings
        propertyId={propertyId}
        propertyName={data.property.name}
        propertyNames={properties.properties.map(({ name }) => name)}
        canManage={canDo('reply_library.manage')}
      />
    </>
  )
}

function ReplyLibrarySettings({
  propertyId,
  propertyName,
  propertyNames,
  canManage,
}: Readonly<{
  propertyId: string
  propertyName: string
  propertyNames: readonly string[]
  canManage: boolean
}>) {
  const queryClient = useQueryClient()
  const { data: library } = useSuspenseQuery(propertyReplyLibraryQuery(propertyId))
  const reviewed = library.reviewedReplies === true
  const libraryKeys = [
    reviewKeys.replyLibrary(propertyId),
    propertyKeys.setup(propertyId),
  ]
  const rereadLibrary = () =>
    void queryClient.invalidateQueries({ queryKey: reviewKeys.replyLibrary(propertyId) })
  const saveVoice = useActionMutation(saveReplyVoiceLazily, {
    successMessage: 'Reply voice saved',
    invalidateKeys: [...accountVoiceRefreshKeys(propertyId)],
    onError: rereadLibrary,
  })
  const saveAccountDefaults = useActionMutation(saveReplyVoiceLazily, {
    successMessage: 'Account defaults saved',
    invalidateKeys: [...accountVoiceRefreshKeys(propertyId)],
    onError: rereadLibrary,
  })
  // Keep the preview and signed property change out of the mutation cache.
  // Only a changed save invalidates open Inbox drafts.
  const runScenarioCommand = async (data: ScenarioCommand) => {
    try {
      const result = await saveReplyVoiceLazily({ data })
      const outcome = scenarioOutcome(propertyId, data, result, library.scenarioFacts)
      if (outcome.message) toast.success(outcome.message)
      await Promise.all(
        outcome.refresh.map((queryKey) => queryClient.invalidateQueries({ queryKey })),
      )
      return result
    } catch (error) {
      rereadLibrary()
      throw error
    }
  }
  const saveTemplate = useActionMutation(saveReplyTemplateLazily, {
    successMessage: 'Reply template saved',
    invalidateKeys: libraryKeys,
    onError: rereadLibrary,
  })
  const setTemplateHidden = useActionMutation(setReplyTemplateHiddenLazily, {
    successMessage: 'Reply template visibility updated',
    errorMessage: actionErrorMessage,
    invalidateKeys: libraryKeys,
    onError: rereadLibrary,
  })
  const resetTemplate = useActionMutation(resetReplyTemplateLazily, {
    successMessage: 'Reply template reset',
    invalidateKeys: libraryKeys,
    onError: rereadLibrary,
  })
  const managed = { ...library, canManage: library.canManage === true && canManage }

  return (
    <>
      <ReplyVoiceCard
        key={propertyId}
        propertyId={propertyId}
        propertyName={propertyName}
        propertyNames={propertyNames}
        library={managed}
        action={saveVoice}
        accountAction={saveAccountDefaults}
      />
      {/* A native fold keeps its content mounted, and with it an unsaved situation edit. */}
      <details className="group/advanced">
        <summary className="focus-ring flex min-h-9 w-fit cursor-pointer items-center gap-2 font-semibold max-md:min-h-(--control-touch)">
          {reviewed ? 'Advanced: situations and templates' : 'Advanced: templates'}
          <ChevronDown
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground transition-transform group-open/advanced:rotate-180 motion-reduce:transition-none"
          />
        </summary>
        <div className="mt-3 space-y-5 md:space-y-8">
          {reviewed ? (
            <ReplyScenarioEditor
              key={`situations-${propertyId}`}
              propertyId={propertyId}
              library={managed}
              onCommand={runScenarioCommand}
            />
          ) : null}
          <ReplyTemplateLibraryCard
            propertyId={propertyId}
            propertyName={propertyName}
            propertyCount={propertyNames.length}
            library={managed}
            saveAction={saveTemplate}
            hideAction={setTemplateHidden}
            resetAction={resetTemplate}
          />
        </div>
      </details>
    </>
  )
}
