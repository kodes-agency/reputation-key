import { act, createElement } from 'react'
import { expect, it, vi } from 'vitest'
import { setupHookRoot } from '#/shared/testing/hook-root'
import { useBetaFeedbackScreenshot } from './beta-feedback-screenshot-state'
import {
  prepareScreenshot,
  type ScreenshotPreparation,
} from './beta-feedback-screenshot-encode'

vi.mock('./beta-feedback-screenshot-encode', () => ({ prepareScreenshot: vi.fn() }))

const root = setupHookRoot()

it('does not retain an image that finishes processing after the report closes', async () => {
  const blob = new Blob(['image'], { type: 'image/webp' })
  let finish = (_value: ScreenshotPreparation) => {}
  vi.mocked(prepareScreenshot).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve
    }),
  )
  const preview = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:pending')
  let attachment: Promise<void> | undefined
  let attach: ReturnType<typeof useBetaFeedbackScreenshot>['attach']
  function Form() {
    attach = useBetaFeedbackScreenshot().attach
    return null
  }
  try {
    await root.render(createElement(Form))
    await act(async () => {
      attachment = attach(blob)
    })
    await root.unmount()
    finish({
      ok: true,
      prepared: {
        width: 10,
        height: 10,
        blob,
        screenshot: { mediaType: 'image/webp', base64: 'aW1hZ2U=' },
      },
    })
    await attachment
    expect(preview).not.toHaveBeenCalled()
  } finally {
    preview.mockRestore()
  }
})
