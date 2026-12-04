import { describe, expect, it } from 'vitest'
import {
  AI_ADMISSION_IN_FLIGHT,
  AI_ADMISSION_LANES,
  AI_ADMISSION_LEASE_MILLIS,
  AI_ADMISSION_RATE_PER_MINUTE,
  AI_ADMISSION_SCOPES,
  AI_BACKGROUND_ANALYSES_PER_MINUTE,
  AI_ON_DEMAND_ANALYSIS_INTERACTIVE_HEADROOM,
  AI_PROVIDER_ACCOUNT_LIMITS_PER_MINUTE,
  isAiAdmissionLane,
} from './admission-lanes'
import { AI_OPERATION_PROFILES } from '#/shared/ai-operation/ai-operation-profiles'
import { REVIEW_ANALYSIS_V3_LOGICAL_PROFILE } from '#/shared/analysis/profile'

// What the provider counts against its token limit for one analysis is what the
// request sends plus its output ceiling, which it reserves before it answers.
// The input sizes are measured: v2 on a real import (2026-09-28), v3 on the
// quality check of 424 synthetic reviews (2026-10-30, `gpt-6-luna`: 1,599,608
// input tokens, 3,773 each).
const V3_ANALYSIS_INPUT_TOKENS = 3_800
// A reply draft, as the provider counts it: its input (at most 4,015 tokens on the
// realistic test set of 2026-11-01), plus its output ceiling.
const V2_DRAFT_TOKENS = 4_200 + 4_096
// The rate the design aims for once the first step has proven itself; the
// first deployed step is lower, and the provider limits must already carry this.
const TARGET_BACKGROUND_ANALYSES_PER_MINUTE = 700
// One in-flight slot completes about 11 analyses a minute at the measured ~5.5 s
// end to end, so slots * 11 must cover the rate for the rate to be the binding limit.
const ANALYSES_PER_SLOT_PER_MINUTE = 11

describe('AI admission lanes', () => {
  it('gives every scope and lane a positive integer budget', () => {
    for (const table of [AI_ADMISSION_RATE_PER_MINUTE, AI_ADMISSION_IN_FLIGHT]) {
      for (const scope of AI_ADMISSION_SCOPES) {
        for (const lane of AI_ADMISSION_LANES) {
          const value = table[scope][lane]
          expect(Number.isSafeInteger(value) && value > 0).toBe(true)
        }
      }
    }
  })

  it('never lets a narrower scope exceed a wider one in the same lane', () => {
    for (const table of [AI_ADMISSION_RATE_PER_MINUTE, AI_ADMISSION_IN_FLIGHT]) {
      for (const lane of AI_ADMISSION_LANES) {
        expect(table.property[lane]).toBeLessThanOrEqual(table.organization[lane])
        expect(table.organization[lane]).toBeLessThanOrEqual(table.global[lane])
      }
    }
  })

  it('leaves the interactive lane usable after on-demand analysis headroom', () => {
    for (const scope of AI_ADMISSION_SCOPES) {
      expect(AI_ADMISSION_RATE_PER_MINUTE[scope].interactive).toBeGreaterThan(
        AI_ON_DEMAND_ANALYSIS_INTERACTIVE_HEADROOM,
      )
    }
  })

  it('lets one manager use every draft button back to back within a minute', () => {
    // A draft takes about ten seconds (`gpt-6-luna`, medium effort, on the beta,
    // 2026-11-01), so Draft, Shorter, Tone and Try again straight through ask for
    // six a minute. A manager should never be told others are busy for that.
    expect(AI_ADMISSION_RATE_PER_MINUTE.property.interactive).toBeGreaterThanOrEqual(6)
  })

  it('derives the background rates from the one background rate', () => {
    const { global, organization, property } = AI_ADMISSION_RATE_PER_MINUTE
    expect(global.background).toBe(AI_BACKGROUND_ANALYSES_PER_MINUTE)
    expect(organization.background).toBe(Math.floor(global.background * 0.9))
    expect(property.background).toBe(organization.background)
    expect(organization.background).toBeLessThan(global.background)
  })

  it('derives the background in-flight caps from the one background rate', () => {
    const { global, organization, property } = AI_ADMISSION_IN_FLIGHT
    expect(global.background).toBe(Math.ceil(AI_BACKGROUND_ANALYSES_PER_MINUTE / 10))
    expect(organization.background).toBe(Math.floor(global.background * 0.9))
    expect(property.background).toBe(organization.background)
    expect(organization.background).toBeLessThan(global.background)
  })

  it('has enough in-flight slots for each background rate to be the binding limit', () => {
    for (const scope of AI_ADMISSION_SCOPES) {
      expect(
        AI_ADMISSION_IN_FLIGHT[scope].background * ANALYSES_PER_SLOT_PER_MINUTE,
      ).toBeGreaterThanOrEqual(AI_ADMISSION_RATE_PER_MINUTE[scope].background)
    }
  })

  it('keeps the global lanes well inside the provider account limits', () => {
    const analysisTokens =
      V3_ANALYSIS_INPUT_TOKENS + REVIEW_ANALYSIS_V3_LOGICAL_PROFILE.limits.maxOutputTokens
    const { global } = AI_ADMISSION_RATE_PER_MINUTE
    const { requests, tokens } = AI_PROVIDER_ACCOUNT_LIMITS_PER_MINUTE

    // Both the deployed rate and the 700 target must fit, so reaching the target
    // is a deploy of one number and never needs the account limits to change again.
    for (const background of [global.background, TARGET_BACKGROUND_ANALYSES_PER_MINUTE]) {
      expect(global.interactive + background).toBeLessThanOrEqual(requests / 2)
      expect(background * analysisTokens).toBeLessThanOrEqual(tokens * 0.6)
      expect(
        background * analysisTokens + global.interactive * V2_DRAFT_TOKENS,
      ).toBeLessThanOrEqual(tokens * 0.6)
    }
  })

  it('starts below the 700 target', () => {
    expect(AI_BACKGROUND_ANALYSES_PER_MINUTE).toBeLessThanOrEqual(
      TARGET_BACKGROUND_ANALYSES_PER_MINUTE,
    )
  })

  it('holds an in-flight slot longer than any admitted request deadline', () => {
    const longestDeadline = Math.max(
      ...AI_OPERATION_PROFILES.filter(
        (profile) => profile.command === 'analysis' || profile.command === 'reply',
      ).map((profile) => profile.requestDeadlineMs),
    )
    expect(AI_ADMISSION_LEASE_MILLIS).toBeGreaterThan(longestDeadline)
  })

  it('recognises only the two lanes', () => {
    expect(isAiAdmissionLane('interactive')).toBe(true)
    expect(isAiAdmissionLane('background')).toBe(true)
    expect(isAiAdmissionLane('batch')).toBe(false)
    expect(isAiAdmissionLane(undefined)).toBe(false)
  })
})
