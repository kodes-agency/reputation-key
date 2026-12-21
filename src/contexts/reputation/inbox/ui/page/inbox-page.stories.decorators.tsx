import type { Decorator } from '@storybook/react'
import type { ComponentType, ReactNode } from 'react'

export function inboxPageFrame(
  Sidebar: ComponentType<{ initiallyOpen: boolean; children: ReactNode }>,
) {
  // The canvas renders no sidebar. Use the icon rail's width for the Inbox panes.
  const inboxViewport: Decorator = (Story) => (
    <div className="h-dvh min-h-[800px] w-full bg-background text-foreground">
      <Sidebar initiallyOpen={false}>
        <main className="relative flex w-full flex-1 flex-col bg-background">
          <Story />
        </main>
      </Sidebar>
    </div>
  )
  return { parameters: { layout: 'fullscreen' as const }, decorators: [inboxViewport] }
}
