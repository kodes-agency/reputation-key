import { describe, expect, it } from 'vitest'
import { replyTimeMissing } from './reply-time-missing'

describe('replyTimeMissing', () => {
  const figures = { reviews: 10, replied: 6, medianReplyHours: 6, timedReplies: 5 }
  const untimed = { medianReplyHours: null, timedReplies: 0 }

  it('is nothing missing from five replies with a time', () => {
    expect(replyTimeMissing(figures)).toBeNull()
  })

  it('says there were no reviews before it says there were no replies', () => {
    expect(replyTimeMissing({ reviews: 0, replied: 0, ...untimed })).toBe('no_reviews')
  })

  it('says nothing was replied to only when no review has a reply', () => {
    expect(replyTimeMissing({ ...figures, replied: 0, ...untimed })).toBe('no_replies')
  })

  it('says the reply times are too few when Google gave none', () => {
    expect(replyTimeMissing({ ...figures, ...untimed })).toBe('too_few_reply_times')
  })

  it('says the reply times are too few below five, as Ratings does', () => {
    expect(replyTimeMissing({ ...figures, timedReplies: 4 })).toBe('too_few_reply_times')
  })
})
