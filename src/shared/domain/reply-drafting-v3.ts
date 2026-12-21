export type ReplyStageSettlement =
  | 'released'
  | 'ambiguous'
  | 'known_success'
  | 'known_output_invalid'
  | 'known_other'
export type ReplyStage = 'classify' | 'write' | 'repair'

export const REPLY_REPAIR_FAULTS = [
  'max_words',
  'min_words',
  'greeting',
  'sign_off',
  'singular_voice',
  'misdirected_thanks',
  'claim_as_fact',
] as const
export type ReplyRepairFault = (typeof REPLY_REPAIR_FAULTS)[number]
