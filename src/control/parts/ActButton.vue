<script setup lang="ts">
// What a person can do about an alarm: the button that the voice line brings with it (voice.act in src/console/voice.ts), on both pages.
import { useControl } from '../control.ts'
import PressButton from './PressButton.vue'

const control = useControl(), { voice, isOn } = control
</script>

<template>
  <!-- Once the session is over nothing else is offered: then it is the one black button. Where the water is shut off stands the next moment
       that it is on again, which the same hand did not mean -->
  <PressButton
    v-if="voice.act" :label="voice.act.label" :kind="voice.act.kind ?? (isOn ? 'line' : 'primary')" :keys="voice.act.keys" :tip="voice.act.tip" :weight="voice.act.run === 'show-stimulus' ? 'step' : 'starts'"
    :data-key="voice.act.run" @press="control.answer(voice.act.run)"
  />
</template>
