import { describe, expect, it } from 'vitest'
import { BUSY, QUIET } from './ratings-check-in-fixtures'
import { shownChartModel } from './ratings-shown-chart-model'

describe('shownChartModel', () => {
  it('holds each number until the next, and the last one to the window end', () => {
    const model = shownChartModel(BUSY)
    expect(model?.points.map((point) => [point.label, point.rating, point.held])).toEqual(
      [
        ['Oct 20', 4.3, false],
        ['Nov 12', 4.4, false],
        ['Nov 12', 4.4, true],
      ],
    )
  })

  it('starts the line on the day the window opens when the number was in force before it', () => {
    const model = shownChartModel(BUSY)
    const first = model?.points[0]
    expect(first?.day).toBe(model?.firstDay)
  })

  it('pads the y range so a tenth of a star can be seen', () => {
    const model = shownChartModel(BUSY)
    expect(model?.yDomain).toEqual([4.1, 4.6])
  })

  it('draws no line for fewer than two recorded numbers', () => {
    expect(shownChartModel(QUIET)).toBeNull()
    expect(
      shownChartModel({
        ...BUSY,
        shown: { ...BUSY.shown, steps: BUSY.shown.steps.slice(0, 1) },
      }),
    ).toBeNull()
  })
})
