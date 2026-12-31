<script setup lang="ts">
// The end of a session or its question, at the right end of its line on both pages. The harmless answer lies where the button was
// that asked: a second press of the same finger keeps the session running.
import { KEYS } from '../../console/keys.ts'
import { useControl } from '../control.ts'
import PressButton from './PressButton.vue'

const control = useControl(), { session, view, isRehearsal } = control
</script>

<template>
  <template v-if="!view.closing">
    <PressButton v-if="session?.state === 'starting'" label="Cancel" kind="line" keys="Escape" weight="cancels" data-key="cancel" @press="control.cancel()" />
    <PressButton
      v-else-if="!view.asking" :label="isRehearsal ? 'End rehearsal' : 'End session'" kind="line" icon="stop-fill" :keys="KEYS.end" data-key="ask-end" @press="control.askEnd()"
    />
    <template v-else>
      <PressButton label="End it now" kind="danger" outlined :keys="KEYS.endNow" weight="starts" data-key="end" @press="control.end()" />
      <PressButton label="Keep running" kind="primary" keys="Escape" data-key="keep" @press="control.keep()" />
    </template>
  </template>
</template>
