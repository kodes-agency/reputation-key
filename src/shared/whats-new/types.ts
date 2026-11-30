import type { Capability } from '#/shared/governance/capability-fate'
import type { MerchantAiNoticeUpdateClient } from '#/shared/merchant-ai-notice/merchant-ai-notice-announcements'

// Deliberately finite: copy validation checks these against Lucide and the router.
export const PRODUCT_UPDATE_ICONS = [
  'MessageCircle',
  'MessagesSquare',
  'ListFilter',
  'QrCode',
  'Check',
  'ChartLine',
] as const
export const PRODUCT_UPDATE_ROUTES = [
  '/properties/$propertyId/guests',
  '/properties/$propertyId/settings/replies',
  '/properties/$propertyId/portals',
  '/properties/$propertyId/people',
  '/inbox',
  '/properties/$propertyId/google',
] as const

export type ProductUpdate = Readonly<{
  id: string
  publishedOn: string
  kind: 'highlight' | 'fix'
  audience: 'everyone' | 'account-admins'
  requires?: Readonly<{ capability?: Capability }>
  title: string
  body: string
  icon: (typeof PRODUCT_UPDATE_ICONS)[number]
  showMe?: Readonly<{
    to: (typeof PRODUCT_UPDATE_ROUTES)[number]
    needsProperty?: boolean
  }>
}>

export type ProductUpdatesView = Readonly<{
  entries: readonly ProductUpdate[]
  unseenIds: readonly string[]
  autoShow: boolean
  shouldAutoOpen: boolean
}>

export type ProductUpdatesClient = Readonly<{
  get: (input: { data: { propertyId?: string } }) => Promise<ProductUpdatesView>
  claim: (input: { data: { propertyId?: string } }) => Promise<boolean>
  markSeen: (input: {
    data: { propertyId?: string; entryIds: string[] }
  }) => Promise<void>
  setAutoShow: (input: { data: { autoShow: boolean } }) => Promise<void>
  /** The AI update an AccountAdmin is told first; only a person who may read it asks. */
  aiNoticeUpdate: MerchantAiNoticeUpdateClient
}>
export type ProductUpdatesClientGetter = () => Promise<ProductUpdatesClient>
