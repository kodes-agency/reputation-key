import { existsSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import { REVIEW_TOPICS_V3 } from '#/shared/analysis/review-topic-taxonomy'
import { TOPIC_PHOTOS, topicPhoto } from './guest-voice-topic-photo'

describe('Customer voice topic photos', () => {
  it('maps all 12 topics and 80 photos to local assets', () => {
    const photos = new Set<string>()
    expect(Object.keys(TOPIC_PHOTOS)).toEqual(REVIEW_TOPICS_V3)
    for (const topic of REVIEW_TOPICS_V3) {
      const { terms, defaults } = TOPIC_PHOTOS[topic]
      for (const name of Object.values(defaults))
        expect(Object.keys(terms)).toContain(name)
      for (const [name, phrases] of Object.entries(terms)) {
        photos.add(name)
        expect(existsSync('public/customer-voice/' + name + '.webp')).toBe(true)
        expect(topicPhoto(topic, null, phrases[0])).toBe(name)
      }
    }
    expect(photos.size).toBe(80)
  })
  it('uses the available business family and a general fallback', () => {
    expect(topicPhoto('staff_service', 'lodging')).toBe('desk-bell')
    expect(topicPhoto('staff_service', 'food_drink')).toBe('serving-tray')
    expect(topicPhoto('staff_service', null)).toBe('name-badge')
  })
  it('prefers a longer whole phrase from the issue title, with no cross-topic or partial matches', () => {
    expect(topicPhoto('facilities_equipment', null, 'Poor WI‑FI signal')).toBe(
      'wi-fi-router',
    )
    expect(topicPhoto('facilities_equipment', null, 'Broken elevators')).toBe('elevator')
    expect(topicPhoto('atmosphere_noise', 'food_drink', 'Street noise')).toBe(
      'sleep-mask',
    )
    expect(topicPhoto('food_drink', 'lodging', 'team service')).toBe('coffee')
    expect(topicPhoto('staff_service', null, 'shower')).toBe('name-badge')
  })
})
