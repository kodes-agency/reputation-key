import { createRootRoute } from '@tanstack/react-router'
import { describe, expect, it, vi } from 'vitest'
import { APP_ROUTER_SCROLL } from '../.storybook/AuthedRouterDecorator'

// The settings are what is read here, not a request or the pages.
vi.mock('@tanstack/react-start', () => ({ getGlobalStartContext: () => undefined }))
vi.mock('./routeTree.gen', () => ({ routeTree: createRootRoute() }))

import { getRouter } from './router'

describe('getRouter', () => {
  it('scrolls as the stories about scrolling do', () => {
    expect(getRouter().options).toMatchObject(APP_ROUTER_SCROLL)
  })
})
