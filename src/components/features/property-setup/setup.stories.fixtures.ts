// Story-only doubles for the "Set up properties" step. Not a story file: the
// Storybook glob matches only a final `.stories.` segment, and the import
// progress stories share these with the step's own stories.
import { fn, userEvent, within } from 'storybook/test'
import { MERCHANT_AI_NOTICE } from '#/contexts/identity/consent/merchant-ai-notice.contracts'
import type { InboxHistoryChoice } from '#/contexts/property/profile/inbox-history.contracts'
import type { PropertySetupFns, SetupMember } from './property-setup-contract'
import { replyLibraryFixture } from '../../../contexts/reputation/library/ui/reply-library.stories.fixtures'

export const STORY_ADMIN: SetupMember = {
  userId: 'user-admin',
  name: 'Mira Admin',
  email: 'mira@example.com',
}
export const STORY_MANAGER: SetupMember = {
  userId: 'user-manager',
  name: 'Theo Manager',
  email: 'theo@example.com',
}

/** Three imported properties, and the same three as the import names them. */
export const BERLIN = '20000000-0000-4000-8000-000000000001'
export const LISBON = '20000000-0000-4000-8000-000000000002'
export const ATHENS = '20000000-0000-4000-8000-000000000003'

export const batch = [
  { propertyId: BERLIN, name: 'Hotel Berlin Mitte', countryCode: 'DE' },
  { propertyId: LISBON, name: 'Casa Lisboa', countryCode: 'PT' },
  { propertyId: ATHENS, name: 'Athens Rooms', countryCode: 'GR' },
] as const

export const imported = batch.map((property) => ({
  propertyId: property.propertyId,
  propertyName: property.name,
}))

export type StorySetupProperty = Readonly<{
  propertyId: string
  name: string
  /** Undefined starts with the automatic name, the property's own; null has none. */
  publicDisplayName?: string | null
  /** A person saved the public display name, so the step does not ask it. */
  publicDisplayNameConfirmed?: boolean
  /** Null is not answered yet, so the step asks it; undefined is not asked. */
  inboxHistory?: InboxHistoryChoice | null
  countryCode: string | null
  defaultReplyLanguage?: string | null
  aiEnabled?: boolean
  managerIds?: readonly string[]
  eligibleManagerIds?: readonly string[]
  replyVoiceConfigured?: boolean
}>

type Options = Readonly<{
  properties: readonly StorySetupProperty[]
  /** Property ids whose reply language write fails. */
  failLanguageFor?: readonly string[]
  /** The list of properties never answers. */
  listFails?: boolean
}>

type Spied<T> = { [K in keyof T]: T[K] & ReturnType<typeof fn> }

/** Server-function doubles over one in-memory organization. */
export function createSetupFnsFixture(options: Options): Spied<PropertySetupFns> {
  const properties = new Map(
    options.properties.map((property) => [property.propertyId, { ...property }]),
  )
  const { voice, voiceVersion, templates, supportedLanguages } = replyLibraryFixture()
  const replyLibrary = {
    voice,
    voiceVersion,
    templates,
    supportedLanguages,
    canManage: true,
  }
  const failingLanguage = new Set(options.failLanguageFor ?? [])
  let failuresLeft = failingLanguage.size

  const fixture = {
    listProperties: fn(async () => {
      if (options.listFails) throw new Error('The properties could not be read.')
      return {
        properties: [...properties.values()].map((property) => ({
          id: property.propertyId,
          name: property.name,
          countryCode: property.countryCode,
          defaultReplyLanguage: property.defaultReplyLanguage ?? null,
          inboxHistory: property.inboxHistory,
        })),
      }
    }),
    listMembers: fn(async () => ({
      members: [STORY_ADMIN, STORY_MANAGER].map((member, index) => ({
        id: `member-${index}`,
        userId: member.userId,
        role: index === 0 ? 'AccountAdmin' : 'PropertyManager',
        rawRole: index === 0 ? 'owner' : 'member',
        email: member.email,
        name: member.name,
        image: null,
        createdAt: new Date('2026-08-01T10:00:00.000Z'),
      })),
      requestingRole: 'AccountAdmin',
    })),
    listPropertyResponsibleManagers: fn(
      async ({ data }: { data: { propertyId: string } }) => {
        const property = properties.get(data.propertyId)
        return {
          assignments: (property?.managerIds ?? []).map((userId) => ({ userId })),
          eligibleManagers: (
            property?.eligibleManagerIds ?? [STORY_ADMIN.userId, STORY_MANAGER.userId]
          ).map((userId) => ({ userId })),
          revision: 1,
          responsibilityNeeded: (property?.managerIds ?? []).length === 0,
          responsibilityNeededSince: null,
        }
      },
    ),
    listMerchantAiOverview: fn(async () => ({
      properties: [...properties.values()].map((property) => ({
        propertyId: property.propertyId,
        propertyName: property.name,
        state: property.aiEnabled ? 'enabled' : 'disabled',
        capabilities: property.aiEnabled ? ['review_analysis'] : [],
        noticeVersion: property.aiEnabled ? MERCHANT_AI_NOTICE.version : null,
        reconsentRequired: false,
        decisionDeferredAt: null,
        googleBindingActive: true,
      })),
    })),
    getMerchantAiAuthorization: fn(async () => ({
      authorization: null,
      notice: MERCHANT_AI_NOTICE,
    })),
    getReviewAnalysisProgress: fn(async () => ({
      status: 'analysing',
      queued: 82,
      inProgress: 2,
      analysed: 12,
      notAnalysable: 0,
      verifiedThroughEpochMillis: null,
    })),
    getPropertyPortalExperience: fn(
      async ({ data }: { data: { propertyId: string } }) => {
        const property = properties.get(data.propertyId)
        const displayName =
          property?.publicDisplayName === undefined
            ? (property?.name ?? null)
            : property.publicDisplayName
        const confirmed = displayName !== null && property?.publicDisplayNameConfirmed
        return {
          profile:
            displayName === null
              ? null
              : {
                  id: `brand-${data.propertyId}`,
                  organizationId: 'org-story',
                  propertyId: data.propertyId,
                  displayName,
                  logoUrl: null,
                  defaultHeroImageUrl: null,
                  primaryColor: '#2563EB',
                  backgroundColor: '#FFFFFF',
                  textColor: '#111827',
                  version: 1,
                  updatedBy: confirmed
                    ? STORY_ADMIN.userId
                    : 'system:public-display-name-default',
                  createdAt: new Date('2026-09-15T08:00:00.000Z'),
                  updatedAt: new Date('2026-09-15T08:00:00.000Z'),
                },
          content: [],
          overrides: [],
          canManagePropertyBrand: true,
          publicDisplayNameConfirmed: confirmed === true,
        }
      },
    ),
    getPropertySetup: fn(async ({ data }: { data: { propertyId: string } }) => {
      const configured = properties.get(data.propertyId)?.replyVoiceConfigured !== false
      return {
        propertyId: data.propertyId,
        steps: [
          {
            key: 'reply_voice',
            status: configured ? 'complete' : 'todo',
            asked: true,
            section: 'replies',
          },
        ],
        attentionCount: configured ? 0 : 1,
      }
    }),
    getReplyLibrary: fn(async () => replyLibrary),
    savePropertyPublicDisplayName: fn(
      async ({ data }: { data: { propertyId: string; displayName: string } }) => {
        const property = properties.get(data.propertyId)
        if (property) {
          properties.set(data.propertyId, {
            ...property,
            publicDisplayName: data.displayName,
            publicDisplayNameConfirmed: true,
          })
        }
        return { id: `brand-${data.propertyId}`, displayName: data.displayName }
      },
    ),
    updateProperty: fn(
      async ({
        data,
      }: {
        data: {
          propertyId: string
          defaultReplyLanguage?: string
          inboxHistory?: InboxHistoryChoice
        }
      }) => {
        const { propertyId, defaultReplyLanguage, inboxHistory } = data
        if (defaultReplyLanguage && failingLanguage.has(propertyId) && failuresLeft > 0) {
          failuresLeft -= 1
          throw new Error('The property could not be reached. Try again.')
        }
        const property = properties.get(propertyId)
        if (property) {
          properties.set(propertyId, {
            ...property,
            ...(defaultReplyLanguage ? { defaultReplyLanguage } : {}),
            ...(inboxHistory ? { inboxHistory } : {}),
          })
        }
        return { property: { id: propertyId } }
      },
    ),
    updatePropertyResponsibleManagers: fn(
      async ({ data }: { data: { propertyId: string; managerUserIds: string[] } }) => {
        const property = properties.get(data.propertyId)
        if (property) {
          properties.set(data.propertyId, {
            ...property,
            managerIds: data.managerUserIds,
          })
        }
        return { revision: 2 }
      },
    ),
    enableMerchantAiForProperties: fn(
      async ({ data }: { data: { propertyIds: string[] } }) => {
        for (const propertyId of data.propertyIds) {
          const property = properties.get(propertyId)
          if (property) properties.set(propertyId, { ...property, aiEnabled: true })
        }
        return []
      },
    ),
    deferMerchantAiDecision: fn(async ({ data }: { data: { propertyId: string } }) => ({
      propertyId: data.propertyId,
      decisionDeferredAt: '2026-09-15T08:00:00.000Z',
    })),
    saveReplyVoice: fn(async () => replyLibrary),
  }
  return fixture as unknown as Spied<PropertySetupFns>
}

export async function next(canvasElement: HTMLElement) {
  await userEvent.click(within(canvasElement).getByRole('button', { name: /^next$/i }))
}

export async function skip(canvasElement: HTMLElement) {
  await userEvent.click(
    within(canvasElement).getByRole('button', { name: /skip for now/i }),
  )
}

/** Answer one property on its own: turn off "same answer for all 3", then pick its option. */
export async function answerOneProperty(
  canvasElement: HTMLElement,
  field: RegExp,
  option: string,
) {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('switch', { name: /same answer for all 3/i }))
  await userEvent.click(canvas.getByRole('combobox', { name: field }))
  await userEvent.click(
    await within(canvasElement.ownerDocument.body).findByRole('option', { name: option }),
  )
}

/** Answer the AI question, open the review, and hand back the review region. */
export async function reviewWithAiAnswer(canvasElement: HTMLElement, choice: RegExp) {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('radio', { name: choice }))
  await userEvent.click(canvas.getByRole('button', { name: /review answers/i }))
  return within(await canvas.findByRole('region', { name: 'Review and save' }))
}
