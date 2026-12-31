import { createFileRoute, redirect } from '@tanstack/react-router'

// Preserve existing bookmarks and alert deep links.
export const Route = createFileRoute(
  '/_authenticated/properties/$propertyId/settings/people',
)({
  beforeLoad: ({ params }) => {
    throw redirect({ to: '/properties/$propertyId/people', params, replace: true })
  },
})
