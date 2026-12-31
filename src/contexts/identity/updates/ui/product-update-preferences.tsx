import { Sparkles } from 'lucide-react'
import { InlineLink } from '#/components/ui/inline-link'
import type { ProductUpdatesClientGetter } from '#/shared/whats-new/types'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Card, CardContent, CardHeader, CardTitle } from '#/components/ui/card'
import { SettingSwitchRow } from '#/components/forms/setting-switch-row'
import { RegionError } from '#/components/ui/region-error'
import { hasFailed, isRetrying } from '#/components/hooks/is-retrying'
import {
  useActionMutation,
  actionFailureMessage,
} from '#/components/hooks/use-action-mutation'
import type { Action } from '#/components/hooks/use-action'
import { usePropertyId } from '#/components/hooks/use-property-id'
import { useHydrated } from '#/components/hooks/use-hydrated'
import { createKeys } from '#/shared/queries/query-keys'
import { useTenantScope } from '#/shared/hooks/useTenantScope'
import { productUpdatesQuery } from './queries'

import { optimisticAutoShow } from './preferences-cache'

export function ProductUpdatePreferencesCard({
  autoShow,
  save,
}: Readonly<{ autoShow: boolean; save: Action<boolean, void> }>) {
  const propertyId = usePropertyId()
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">Product updates</CardTitle>
      </CardHeader>
      <CardContent>
        <SettingSwitchRow
          id="product-updates-auto-show"
          label="Show updates automatically"
          description="Open What's new by itself when something important changes. You can always find updates in the account menu."
          checked={autoShow}
          commit="immediate"
          pending={save.isPending}
          onCheckedChange={save}
        />
        <div className="mt-4 border-t pt-4 text-sm">
          <InlineLink
            standalone
            to="/whats-new"
            search={{ propertyId: propertyId ?? undefined }}
          >
            <span className="flex items-center gap-2">
              <Sparkles aria-hidden className="size-4" /> View all updates
            </span>
          </InlineLink>
        </div>
      </CardContent>
    </Card>
  )
}

export function ProductUpdatePreferences({
  getClient,
}: Readonly<{ getClient: ProductUpdatesClientGetter }>) {
  const client = useQueryClient()
  const scope = useTenantScope()
  const { productUpdateKeys } = createKeys(scope)
  const query = useQuery(productUpdatesQuery(scope, usePropertyId(), getClient))
  const hydrated = useHydrated()
  const save = useActionMutation(
    async (autoShow: boolean) => (await getClient()).setAutoShow({ data: { autoShow } }),
    {
      errorMessage: actionFailureMessage("Couldn't save your update preference."),
      optimistic: (autoShow) => optimisticAutoShow(client, scope, autoShow),
      invalidateKeys: [productUpdateKeys.all],
    },
  )
  if (hydrated && hasFailed(query))
    return (
      <RegionError
        message="Your update preference couldn’t be loaded."
        retrying={isRetrying(query)}
        onRetry={() => void query.refetch()}
      />
    )
  // The server renders the loading line; so must the first client render.
  if (!hydrated || !query.data)
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Loading update preference…
      </p>
    )
  return <ProductUpdatePreferencesCard autoShow={query.data.autoShow} save={save} />
}
