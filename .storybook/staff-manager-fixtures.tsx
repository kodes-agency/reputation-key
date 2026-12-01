import { useState, type ReactNode } from 'react'
import { StaffAccountsContext } from '#/contexts/identity/staff/ui/accounts/staff-accounts-context'
import {
  StaffAccountFunctionsContext,
  useStaffFunctions,
  type StaffAccountFunctions,
} from '#/contexts/identity/staff/ui/accounts/staff-account-functions'
import { StaffPersonSheet } from '#/contexts/identity/staff/ui/accounts/staff-person-sheet'
import { buildTestPortal } from '#/shared/testing/fixtures'
import { portalId, propertyId } from '#/shared/domain/ids'
import {
  avelaResults,
  measuresOf,
} from '#/components/features/portal/portal-overview/portal-overview-results-fixtures'
import type { PortalResultsPortalRow } from '#/contexts/reporting/public-api'
import type { StaffMember } from '#/contexts/identity/staff/ui/accounts/staff-account-view'

export const STAFF_STORY_NAMES = [
  'Ana Jones',
  'Bob Smith',
  'Li May',
  'Polly Jones',
  'Tom Okafor',
  'Zoe Park',
  'Amal Ali',
  'Ben Cole',
  'Clara Diaz',
  'Dan Evans',
  'Ella Fox',
  'Finn Green',
  'Gia Hall',
  'Hugo Ives',
  'Iva June',
]
export const STAFF_STORY_MEMBERS: readonly StaffMember[] = STAFF_STORY_NAMES.map(
  (displayName, index) => ({
    participationId: `person-${index}`,
    portalId: `portal-${index}`,
    operationId: null,
    displayName,
    email: `${displayName.toLowerCase().replaceAll(' ', '.')}@harbor.example`,
    access: index === 4 ? 'invite_expired' : index === 5 ? 'invited' : 'active',
    group: { id: index % 2 ? 'bar' : 'desk', name: index % 2 ? 'Bar' : 'Reception' },
    joinedAt: new Date('2026-09-01'),
    step: null,
    code: null,
  }),
)
/** The same days of the month before, as the Compare switch sets them (Nov 1–9 against Oct 1–9). */
const COMPARED_DAYS = {
  start: '2026-11-01',
  end: '2026-11-09',
  compareStart: '2026-10-01',
  compareEnd: '2026-10-09',
}

/** Each person: 47 scans (31 before), 12 ratings (10 before) at 4.8 (4.5 before). */
function withEarlierPeriod(
  row: PortalResultsPortalRow,
  fewRatings = false,
): PortalResultsPortalRow {
  const { kpis } = row
  return {
    ...row,
    kpis: {
      ...kpis,
      scans: { ...kpis.scans, priorValue: row.kpis.scans.value === 0 ? 0 : 31 },
      ratings: { ...kpis.ratings, priorValue: 10 },
      avgRating: {
        ...kpis.avgRating,
        priorValue: 4.5,
        priorSampleCount: 10,
        ratingMix: fewRatings ? [0, 0, 0, 1, 2] : [0, 0, 0, 2, 10],
        priorRatingMix: fewRatings ? [0, 0, 0, 1, 1] : [0, 0, 1, 4, 5],
      },
      feedback: { ...kpis.feedback, priorValue: 2 },
      googleOpens: { ...kpis.googleOpens, priorValue: 8 },
    },
  }
}

/** `fewRatings`: under 5 ratings in a period, so the average shows as counts only. */
export const staffStoryResults = (compare = false, fewRatings = false) => {
  const base = avelaResults()
  const portals = STAFF_STORY_MEMBERS.map((member, index) => ({
    portalId: portalId(member.portalId!),
    propertyId: propertyId('prop-1'),
    groupId: null,
    lastScanAt: index === 1 ? null : new Date(),
    ...measuresOf({
      scans: index === 1 ? 0 : 47,
      ratings: 12,
      average: 4.8,
      googleOpens: 8,
      notes: 2,
    }),
  }))
  return {
    ...base,
    portals: compare ? portals.map((row) => withEarlierPeriod(row, fewRatings)) : portals,
    ...(compare
      ? {
          properties: base.properties.map((property) => ({
            ...property,
            propertyId: propertyId('prop-1'),
            localDays: COMPARED_DAYS,
          })),
        }
      : {}),
  }
}
export function StaffManagerStory({
  children,
  members = STAFF_STORY_MEMBERS.slice(0, 6),
  initialPersonId,
  canInvite = true,
  fewRatings = false,
}: Readonly<{
  children?: ReactNode
  members?: readonly StaffMember[]
  initialPersonId?: string
  canInvite?: boolean
  fewRatings?: boolean
}>) {
  const base = useStaffFunctions()
  const [personId, setPersonId] = useState(initialPersonId ?? null)
  const functions: StaffAccountFunctions = {
    ...base,
    getPortalResultsOverviewFn: async ({ data }) =>
      staffStoryResults(data.compare, fewRatings),
    listPortalGroups: async () => ({
      groups: ['desk', 'bar'].map((id) => ({
        id: id as never,
        name: id === 'desk' ? 'Reception' : 'Bar',
        portalIds: [],
        propertyId: propertyId('prop-1'),
        organizationId: 'org' as never,
        sortKey: id,
        createdBy: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
      })),
    }),
    listPortals: async () => ({
      portals: [
        buildTestPortal({ name: 'Reception', publicationState: 'published' }),
        ...members.map((member) =>
          buildTestPortal({
            id: member.portalId!,
            name: member.displayName,
            kind: 'personal',
            publicationState: 'published',
          }),
        ),
      ],
    }),
    updatePersonalGuestPage: async () => ({ outcome: 'live' as const }),
    listPortalResponsibleManagers: async () => ({
      assignments: [
        {
          id: 'assignment',
          organizationId: 'org',
          propertyId: 'prop-1',
          portalId: 'portal-0',
          userId: 'manager',
          effectiveFrom: new Date(),
          effectiveTo: null,
          createdBy: 'manager',
          endReason: null,
        },
      ],
      eligibleManagers: [],
      revision: 1,
      responsibilityNeeded: false,
      responsibilityNeededSince: null,
    }),
    listMembers: async () => ({
      members: [
        {
          id: 'member',
          userId: 'manager',
          name: 'Maya Chen',
          email: 'maya@harbor.example',
          image: null,
          role: 'AccountAdmin',
          rawRole: 'owner',
          createdAt: new Date(),
        },
      ],
      requestingRole: 'AccountAdmin',
    }),
    getMonthlyPortalGoalLine: async () => ({
      month: '2026-11',
      monthlyGoal: null,
      ownGoal: { programId: 'goal', measure: 'qualified_scans', value: 47, target: 60 },
    }),
    resendStaffInvitation: async () => ({ sent: true }),
    renameStaffMember: async () => ({ renamed: true }),
    changeStaffInvitationEmail: async () => ({ changed: true }),
    removeStaffMember: async () => ({ removed: true }),
    setColleagueListEnabled: async ({ data }) => ({ enabled: data.enabled }),
  }
  return (
    <StaffAccountFunctionsContext value={functions}>
      <StaffAccountsContext
        value={{
          propertyId: 'prop-1',
          ready: true,
          members,
          colleagueListEnabled: false,
          canInvite,
          canRemove: true,
          canSettings: canInvite,
          staffScanTargetsEnabled: true,
          openAdd: () => undefined,
          openPerson: setPersonId,
          refresh: async () => undefined,
        }}
      >
        {children}
        {personId ? (
          <StaffPersonSheet
            participationId={personId}
            onClose={() => setPersonId(null)}
          />
        ) : null}
      </StaffAccountsContext>
    </StaffAccountFunctionsContext>
  )
}
export const STAFF_VIEWPORTS = {
  narrow: { name: '320', styles: { width: '320px', height: '900px' } },
  phone: { name: '375', styles: { width: '375px', height: '900px' } },
  tablet: { name: '768', styles: { width: '768px', height: '900px' } },
  desktop: { name: '1440', styles: { width: '1440px', height: '900px' } },
}
