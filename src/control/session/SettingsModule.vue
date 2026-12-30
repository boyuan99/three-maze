<script setup lang="ts">
// What the experiment lets one change while it runs. Beside a map that is not long the place of the animal stands below it.
import { computed } from 'vue'
import { KEYS } from '../../console/keys.ts'
import Keys from '../../ui/parts/Keys.vue'
import { useControl } from '../control.ts'
import Module from '../parts/Module.vue'
import PlaceWords from './PlaceWords.vue'
import SettingRow from './SettingRow.vue'

defineProps<{ isBeside: boolean }>()
const { session } = useControl(), settings = computed(() => session.value!.status.settings)
</script>

<template>
  <Module title="Settings" ruled data-key="module settings">
    <template v-if="settings.length" #aside>
      <span v-if="!isBeside" class="clip" :class="{ waits: settings.some(({ waiting }) => waiting !== undefined) }">a change counts from the next trial</span><Keys :keys="KEYS.settings" />
    </template>
    <div v-if="settings.length" class="settings"><SettingRow v-for="one in settings" :key="one.name" :setting="one" /></div>
    <!-- Before the backend has loaded the experiment nobody can say so -->
    <p v-else class="nothing">{{ session!.state === 'starting' ? 'Not known yet' : 'This experiment offers none' }}</p>
    <PlaceWords v-if="isBeside" is-column />
  </Module>
</template>

<style scoped>
.settings { container-type: inline-size; }
.waits { color: var(--ink); }
</style>
