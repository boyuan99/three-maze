<script setup lang="ts">
// Round a page or the band: if one cannot be drawn, or what the backend tells cannot be understood, old figures must not go on standing
// there as if they were true. Then it says so, with the end of the session in reach, and tries again when `again` changes. A press of which
// nothing comes is something else: what stands on the page is still true, and a message says that it did not work.
import { computed, onErrorCaptured, ref, watch } from 'vue'
import EndButtons from '../parts/EndButtons.vue'
import Voice from '../parts/Voice.vue'
import { useControl } from '../control.ts'

const props = defineProps<{ what: 'page' | 'band', again?: string }>()
const { isOn, trouble, tell } = useControl()
const thrownHere = ref(''), error = computed(() => trouble.value || thrownHere.value)
/** Where Vue has caught an error: 'native event handler', 'component event handler', and in a build the numbers of these two */
const IN_A_PRESS = /event handler$|#runtime-[56]$/
onErrorCaptured((thrown, _, where) => {
  const isPress = IN_A_PRESS.test(where), words = thrown?.message || String(thrown)
  console.error(isPress ? 'A press has failed:' : `The ${props.what} cannot be drawn:`, thrown)
  if (isPress) tell(`That did not work: ${words}`)
  else thrownHere.value = words
  return false
})
watch(() => props.again, () => { thrownHere.value = '' })
</script>

<template>
  <component :is="what === 'page' ? 'main' : 'div'" v-if="error" :class="{ page: what === 'page' }">
    <Voice tone="bad" :text="`This ${what} cannot be drawn`" :why="`${isOn ? 'The session goes on, but nothing can be seen of it here. ' : ''}${error}`" label="How it stands">
      <template #act><EndButtons v-if="isOn" /></template>
    </Voice>
  </component>
  <slot v-else />
</template>
