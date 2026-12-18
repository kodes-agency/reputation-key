import { readFile, writeFile } from 'node:fs/promises'
import { formatSource } from '../scripts/format-source'
import type { PhoneWidthMeasurement } from '../src/shared/testing/phone-width'
import type { PhoneWidthBaselineEntry } from './phone-width-baseline'

export type PhoneWidthObservation = Readonly<{
  storyId: string
  state: string
  measurements: readonly PhoneWidthMeasurement[]
}>

/**
 * One command instance in Vitest's Node process collects all browser story files.
 * The inventory is what CI measures: its Linux Chromium sets text a few pixels
 * wider than macOS does, so a record run on a Mac drops states CI still fails.
 */
export function createPhoneWidthRecorder(outputFile: string, platform: NodeJS.Platform) {
  if (platform !== 'linux') {
    throw new Error(
      `Record the phone-width inventory on Linux, as CI runs it, not on ${platform}: text measures differently there, so states that still fail in CI would be dropped.`,
    )
  }
  const states = new Map<string, PhoneWidthBaselineEntry[]>()
  let baseline: readonly PhoneWidthBaselineEntry[] | undefined
  let pending = Promise.resolve()

  return (_context: unknown, observation: PhoneWidthObservation): Promise<void> => {
    const recording = pending.then(async () => {
      // Keep the original allowance across writes from separate story files.
      const existing = (baseline ??= JSON.parse(
        await readFile(outputFile, 'utf8'),
      ) as PhoneWidthBaselineEntry[])
      const { storyId, state, measurements } = observation
      const additions: string[] = []
      states.set(
        JSON.stringify([storyId, state]),
        measurements.flatMap(({ width, overflow, targets }) => {
          const entry = existing.find(
            (entry) =>
              entry.storyId === storyId && entry.state === state && entry.width === width,
          )
          const checks: ('overflow' | 'targets')[] = []
          for (const check of ['overflow', 'targets'] as const) {
            const findings = { overflow, targets }[check]
            if (findings.length === 0) continue
            if (entry?.checks.includes(check)) checks.push(check)
            else
              additions.push(
                `${storyId} (${state}), ${width} px, ${check}:\n${findings.join('\n')}`,
              )
          }
          return entry && checks.length > 0 ? [{ storyId, state, width, checks }] : []
        }),
      )
      const entries = [...states.values()].flat().sort((a, b) => {
        for (const key of ['storyId', 'state'] as const) {
          if (a[key] < b[key]) return -1
          if (a[key] > b[key]) return 1
        }
        return a.width - b.width
      })
      const json = await formatSource(outputFile, JSON.stringify(entries))
      await writeFile(outputFile, json, 'utf8')
      if (additions.length > 0) {
        throw new Error(
          `New phone-width failures cannot be recorded:\n${additions.join('\n')}`,
        )
      }
    })
    // A failed story must not prevent observations from other files being saved.
    pending = recording.catch(() => {})
    return recording
  }
}
