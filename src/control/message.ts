// A short message at the foot of a window (parts/Message.vue), which goes by itself: that something has been done elsewhere, or could not be done.
import { onScopeDispose, ref } from 'vue'

const MESSAGE_MS = 4200

export function createMessage() {
  const message = ref('')
  let going: ReturnType<typeof setTimeout> | undefined
  onScopeDispose(() => clearTimeout(going))
  return {
    message,
    tell(text: string): void {
      message.value = text
      clearTimeout(going)
      going = setTimeout(() => { message.value = '' }, MESSAGE_MS)
    }
  }
}
