import { QueryCache } from '@tanstack/react-query'
import { isUnavailableRead } from '#/shared/security/expected-refusal'

// A transient error may retain an editor's last successful read. A refusal
// must reach the cache immediately, before a retry can mask it as an outage.
export const retainedAccess = {
  meta: { forgetOnRefusal: true },
  retry: (failures: number, error: Error) => failures < 1 && !isUnavailableRead(error),
}

export function createRouteQueryCache() {
  return new QueryCache({
    onError(error, query) {
      if (query.meta?.forgetOnRefusal !== true || !isUnavailableRead(error)) return
      // Keep the failure for mounted observers. Even if a manual retry fails
      // differently, only a new successful read can supply the data again.
      if (query.state.data !== undefined)
        query.setState({ data: undefined, dataUpdatedAt: 0 })
    },
  })
}
