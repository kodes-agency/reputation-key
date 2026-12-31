import type { Meta } from '@storybook/react'
import { toast } from 'sonner'
import { Toaster } from '#/components/ui/sonner'

export const settingsStoryLayout = {
  parameters: { layout: 'fullscreen' },
  // Sonner's store outlives a story, and a Toaster that mounts replays every
  // toast still showing, so one story's toast would reappear in the next.
  beforeEach: () => {
    toast.dismiss()
  },
  decorators: [
    (Story) => (
      <>
        <div className="max-w-3xl p-4">
          <Story />
        </div>
        {/* The app's toaster: what a default or a reset did must be seen. */}
        <Toaster />
      </>
    ),
  ],
} satisfies Meta
