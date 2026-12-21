/** Only these two clocks are shared between the browser and the request owner. */
export const REPLY_PREVIEW_TIMING = Object.freeze({
  requestMillis: 70_000,
  waitMillis: 4_000,
} as const)
