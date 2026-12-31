import type { ReviewTopicV3 } from '../contracts'
import { useGuestVoice } from './guest-voice-context'
import { topicPhoto } from './guest-voice-topic-photo'

export function GuestVoiceTopicIcon({
  topic,
  title,
  row = false,
}: Readonly<{ topic: ReviewTopicV3; title?: string; row?: boolean }>) {
  const { businessFamily } = useGuestVoice()
  const photo = topicPhoto(topic, businessFamily, title)
  return (
    <img
      alt=""
      aria-hidden="true"
      loading="lazy"
      decoding="async"
      width={row ? 40 : 24}
      height={row ? 40 : 24}
      src={'/customer-voice/' + photo + '.webp'}
      className={
        row
          ? 'size-8 shrink-0 object-contain md:size-10'
          : 'size-6 shrink-0 object-contain'
      }
    />
  )
}
