// What is said of the session and of the choice at rest, the same on both pages, in the title of the window and in the task bar: what is wrong,
// how it stands, and on what that rests. The words are those of src/console/voice.ts.
import { computed, watch } from 'vue'
import type { Ref } from 'vue'
import { alarmsOf, canBeSmall, partsOf, titleOf, voiceOf } from '../console/voice.ts'
import type { WindowState } from '../console/voice.ts'

export function createSaid(state: Ref<WindowState>, now: Ref<number>) {
  const alarms = computed(() => alarmsOf(state.value, now.value)), voice = computed(() => voiceOf(state.value, alarms.value, now.value))
  return {
    /** All that voice.ts reads, for its other functions */
    windowState: state,
    /** The worst first */
    alarms,
    voice,
    title: computed(() => titleOf(state.value, voice.value, now.value)),
    /** The facts of a session that runs */
    parts: computed(() => state.value.session ? partsOf(state.value, alarms.value, now.value) : []),
    /** Whether the page offers "Seen, show it small" for what the voice says */
    canBeSmall: computed(() => canBeSmall(state.value, voice.value)),
    /** Calls when an alarm begins for which somebody has to come */
    onAlarm: (call: () => void) => watch(() => alarms.value.filter(({ tone }) => tone === 'bad').map(({ id }) => id), (ids, before = []) => {
      if (ids.some(id => !before.includes(id))) call()
    }, { immediate: true }),
  }
}
