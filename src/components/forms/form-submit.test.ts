// The one wiring of a form's `onSubmit` (UI consistency scan: FORM-18).
import type { FormEvent } from 'react'
import { FieldApi, FormApi } from '@tanstack/react-form'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod/v4'
import { submitForm, submitHandler } from './form-submit'

function submitEvent() {
  return {
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
  } as unknown as FormEvent<HTMLFormElement> & {
    preventDefault: ReturnType<typeof vi.fn>
    stopPropagation: ReturnType<typeof vi.fn>
  }
}

describe('submitForm', () => {
  it('runs the form and resolves when it submits', async () => {
    const handleSubmit = vi.fn().mockResolvedValue(undefined)

    await expect(submitForm({ handleSubmit })).resolves.toBeUndefined()

    expect(handleSubmit).toHaveBeenCalledTimes(1)
  })

  it('consumes the rejection the action already keeps for the banner', async () => {
    const handleSubmit = vi.fn().mockRejectedValue(new Error('refused'))

    await expect(submitForm({ handleSubmit })).resolves.toBeUndefined()
  })
})

/** Two fields and a rule about both, whose message is on `low`. */
function targetForm() {
  const onSubmit = vi.fn(async () => undefined)
  const form = new FormApi({
    defaultValues: { ordinary: 24, low: 48 },
    validators: {
      onSubmit: z
        .object({ ordinary: z.number(), low: z.number() })
        .refine(({ ordinary, low }) => low <= ordinary, {
          path: ['low'],
          error: 'Too long',
        }),
    },
    onSubmit,
  })
  form.mount()
  const ordinary = new FieldApi({ form, name: 'ordinary' })
  const low = new FieldApi({ form, name: 'low' })
  ordinary.mount()
  low.mount()
  const faults = () => low.state.meta.errors.map((error) => error?.message)
  return { form, onSubmit, ordinary, faults }
}

describe('submitForm after a refused submit', () => {
  it('sends values that were put right from another field', async () => {
    const { form, onSubmit, ordinary, faults } = targetForm()
    await submitForm(form)
    expect(faults()).toEqual(['Too long'])

    ordinary.handleChange(72)
    await submitForm(form)

    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(faults()).toEqual([])
  })

  it('refuses values that are still wrong, with the message in the same place', async () => {
    const { form, onSubmit, ordinary, faults } = targetForm()
    await submitForm(form)

    ordinary.handleChange(36)
    await submitForm(form)

    expect(onSubmit).not.toHaveBeenCalled()
    expect(faults()).toEqual(['Too long'])
    expect(form.state.isSubmitting).toBe(false)
  })

  it('sends once when Save or its shortcut is pressed again while it is sending', async () => {
    const { form, onSubmit, ordinary } = targetForm()
    await submitForm(form)
    ordinary.handleChange(72)

    await Promise.all([submitForm(form), submitForm(form)])

    expect(onSubmit).toHaveBeenCalledTimes(1)
  })
})

describe('submitHandler', () => {
  it('stops the native submit and the event reaching an outer form', () => {
    const event = submitEvent()

    submitHandler({ handleSubmit: vi.fn().mockResolvedValue(undefined) })(event)

    expect(event.preventDefault).toHaveBeenCalledTimes(1)
    expect(event.stopPropagation).toHaveBeenCalledTimes(1)
  })

  it('submits the form once per event', () => {
    const handleSubmit = vi.fn().mockResolvedValue(undefined)

    submitHandler({ handleSubmit })(submitEvent())

    expect(handleSubmit).toHaveBeenCalledTimes(1)
  })

  it('leaves no unhandled rejection when the action refuses', async () => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    try {
      submitHandler({ handleSubmit: vi.fn().mockRejectedValue(new Error('refused')) })(
        submitEvent(),
      )
      await new Promise((resolve) => setTimeout(resolve, 0))
    } finally {
      process.off('unhandledRejection', unhandled)
    }

    expect(unhandled).not.toHaveBeenCalled()
  })
})
