import { createContext } from 'react'

/**
 * A form may need full-size targets at every width, including selects in a portal.
 * The responsive default leaves the existing desktop sizes in place.
 */
export const ControlSize = createContext<'responsive' | 'touch'>('responsive')
