import { DEFAULT_IMMERSIVE_ACCENT } from '#/components/features/guest/public-portal/immersive/immersive-look'
import type { StaffHomeData, StaffHomeFns } from './types'

export const STAFF_HOME_FIXTURE: StaffHomeData = {
  participations: [
    {
      participationId: '11111111-1111-4111-8111-111111111111',
      propertyName: 'Harbor Hotel',
      look: {
        displayName: 'Harbor Hotel',
        wordmark: 'Harbor',
        accentColour: DEFAULT_IMMERSIVE_ACCENT,
        fieldColour: '',
        logo: null,
        hero: null,
      },
      portalState: 'live',
      codeVersion: 1,
      noticeAcknowledged: true,
      colleagueListEnabled: false,
    },
  ],
}
const STAFF_MONTH_SERIES = {
  unit: 'week',
  columns: [
    { start: '2026-11-01', scans: 14, open: false },
    { start: '2026-11-02', scans: 19, open: false },
    { start: '2026-11-09', scans: 9, open: false },
    { start: '2026-11-16', scans: 5, open: true },
  ],
} as const
const STAFF_WEEK_SERIES = {
  unit: 'day',
  columns: [
    { start: '2026-11-16', scans: 4, open: false },
    { start: '2026-11-17', scans: 7, open: true },
  ],
} as const
export const STAFF_RESULTS_FIXTURE = {
  scans: 47,
  series: STAFF_MONTH_SERIES,
  ratingCount: 12,
  averageRating: 4.6,
  ratingsCutoff: '2026-11-01T22:00:00.000Z',
}
/** What each period is set against when the Compare switch is on. */
const STAFF_COMPARISON = {
  today: {
    scans: 5,
    days: {
      start: '2026-11-09',
      end: '2026-11-09',
      compareStart: '2026-11-02',
      compareEnd: '2026-11-02',
    },
  },
  week: {
    scans: 9,
    series: {
      unit: 'day',
      columns: [
        { start: '2026-11-09', scans: 5, open: false },
        { start: '2026-11-10', scans: 4, open: false },
      ],
    },
    days: {
      start: '2026-11-16',
      end: '2026-11-17',
      compareStart: '2026-11-09',
      compareEnd: '2026-11-10',
    },
    ratingMix: [0, 0, 1, 1, 1],
    priorRatingMix: [0, 0, 0, 1, 1],
  },
  month: {
    scans: 38,
    series: {
      unit: 'week',
      columns: [
        { start: '2026-10-01', scans: 6, open: false },
        { start: '2026-10-02', scans: 12, open: false },
        { start: '2026-10-09', scans: 14, open: false },
        { start: '2026-10-16', scans: 6, open: false },
      ],
    },
    days: {
      start: '2026-11-01',
      end: '2026-11-16',
      compareStart: '2026-10-01',
      compareEnd: '2026-10-16',
    },
    ratingMix: [0, 1, 1, 3, 7],
    priorRatingMix: [0, 1, 2, 4, 3],
  },
  last_month: {
    scans: 52,
    series: {
      unit: 'week',
      columns: [
        { start: '2026-09-01', scans: 10, open: false },
        { start: '2026-09-02', scans: 17, open: false },
        { start: '2026-09-09', scans: 12, open: false },
        { start: '2026-09-16', scans: 9, open: false },
      ],
    },
    days: {
      start: '2026-10-01',
      end: '2026-10-31',
      compareStart: '2026-09-01',
      compareEnd: '2026-09-30',
    },
    ratingMix: [0, 1, 2, 4, 3],
    priorRatingMix: [1, 1, 2, 3, 3],
  },
} as const
export const STAFF_HOME_FNS: StaffHomeFns = {
  getMyStaffHome: async () => STAFF_HOME_FIXTURE,
  getMyCode: async () => ({
    state: 'live',
    qr: 'https://example.com/p/sample',
    wordingKey: 'en',
    headline: 'How did we do?',
    subline: 'About 30 seconds',
    cue: 'Scan with your camera',
  }),
  acknowledgeStaffNotice: async () => ({ acknowledged: true }),
  getMyResults: async ({ data }) => {
    const base =
      data.period === 'today'
        ? { scans: 3, series: null }
        : data.period === 'week'
          ? {
              scans: 11,
              series: STAFF_WEEK_SERIES,
              ratingCount: 3,
              ratingsCutoff: STAFF_RESULTS_FIXTURE.ratingsCutoff,
            }
          : STAFF_RESULTS_FIXTURE
    return data.compare ? { ...base, comparison: STAFF_COMPARISON[data.period] } : base
  },
  getMyGoals: async () => ({ goals: [] }),
  getMyColleagues: async () => ({ colleagues: [] }),
  changePassword: async () => undefined,
  submitFeedback: async () => ({ reference: 'staff-report' }),
  listFeedback: async () => [],
}
