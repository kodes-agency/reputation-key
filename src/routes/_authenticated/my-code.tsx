import { createFileRoute, stripSearchParams } from '@tanstack/react-router'
import { validateStaffHomeSearch } from '#/shared/routing/staff-home-search'

export const Route = createFileRoute('/_authenticated/my-code')({
  validateSearch: validateStaffHomeSearch,
  // Compare off is the default, so the address never spells it out.
  search: { middlewares: [stripSearchParams({ compare: false })] },
  staticData: { page: { title: 'My code', tier: 'narrow' } },
  beforeLoad: async ({ location, context }) => {
    const { staffHomeEntry } = await import('../-staff-home-entry')
    return staffHomeEntry(location.href, context?.queryClient, 'embedded')
  },
})
