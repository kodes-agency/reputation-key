import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type {
  PropertySetupStep,
  PropertySetupStepKey,
  PropertySetupStepStatus,
} from '#/contexts/reporting/public-api'
import {
  guidedTaskOf,
  setupProgress,
  SetupTasks,
  tasksBesideSteps,
  type SetupPath,
} from './setup-paths'

const step = (
  key: PropertySetupStepKey,
  status: PropertySetupStepStatus,
): PropertySetupStep => ({ key, status, asked: false, section: null })

describe('tasksBesideSteps', () => {
  it.each([
    ['google', 'google_linked'],
    ['ai', 'ai_decision'],
    ['alerts', 'responsible_manager'],
    ['style', 'reply_voice'],
    ['goal', 'rating_goal'],
  ] as const)('leaves %s to its step, open or finished', (task, key) => {
    expect(tasksBesideSteps([task, 'team'], [step(key, 'pending')])).toEqual(['team'])
    expect(tasksBesideSteps([task, 'team'], [step(key, 'complete')])).toEqual(['team'])
  })

  it('offers another portal only once one is published', () => {
    const portal = (status: PropertySetupStepStatus) =>
      tasksBesideSteps(['portal'], [step('portal_published', status)])
    expect(portal('complete')).toEqual(['portal'])
    expect(portal('pending')).toEqual([])
  })

  it('keeps AI and the goal as the way back from "Not now"', () => {
    expect(
      tasksBesideSteps(
        ['goal', 'ai'],
        [step('ai_decision', 'deferred'), step('rating_goal', 'deferred')],
      ),
    ).toEqual(['goal', 'ai'])
  })

  it('keeps a task whose step the property does not have', () => {
    expect(tasksBesideSteps(['goal', 'team'], [step('ai_decision', 'pending')])).toEqual([
      'goal',
      'team',
    ])
  })
})

describe('guidedTaskOf', () => {
  it.each<[PropertySetupStepKey, SetupPath | null]>([
    ['portal_published', 'portal'],
    ['responsible_manager', 'alerts'],
    ['google_linked', null],
    ['reviews_synced', null],
    ['reply_language', null],
    ['ai_decision', null],
    ['reply_voice', null],
    ['rating_goal', null],
  ])('starts %s with %s', (key, task) => {
    expect(guidedTaskOf(key)).toBe(task)
  })
})

describe('setupProgress', () => {
  it('counts the steps until all are done', () => {
    expect(setupProgress({ completedCount: 5, stepCount: 8 })).toBe('5 of 8 done')
    expect(setupProgress({ completedCount: 8, stepCount: 8 })).toBe('All set up')
  })
})

describe('SetupTasks', () => {
  const render = (hero: boolean) =>
    renderToStaticMarkup(
      createElement(SetupTasks, { available: ['portal', 'team'], hero, start: vi.fn() }),
    )
  const heroTitle = 'Give customers a page to rate their visit'
  const row = 'Add a page for another place, such as a table or a second desk.'

  it('leads with the portal card where it is wanted', () => {
    const tasks = render(true)
    expect(tasks).toContain(heroTitle)
    expect(tasks).not.toContain(row)
  })

  it('lists the portal as a row like the others elsewhere', () => {
    const tasks = render(false)
    expect(tasks).not.toContain(heroTitle)
    expect(tasks).toContain('Set up a portal')
    expect(tasks).toContain(row)
  })
})
