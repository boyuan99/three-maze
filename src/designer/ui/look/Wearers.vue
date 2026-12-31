<script setup lang="ts">
// Who uses a material or a texture, on its data sheet: each name leads to the thing; a long list
// begins with a few and says how many there are.
import { computed, ref } from 'vue'
import type { Ref } from '../../core/refs.ts'
import { useDesigner } from '../context.ts'
import Row from '../../../ui/parts/Row.vue'
import Section from '../../../ui/parts/Section.vue'
import { vWhole } from '../../../ui/whole.ts'

const props = defineProps<{
  users: ReadonlyArray<{ ref: Ref, name: string, /** where it is */ place: string }>
  /** What stands there if nobody does. */
  none: string
}>()
const { model, viewport } = useDesigner()
const FEW = 8
const all = ref(false)
const shown = computed(() => all.value || props.users.length <= FEW + 1 ? props.users : props.users.slice(0, FEW))
const point = (target: Ref | null) => viewport.value?.setHover(target)
</script>

<template>
  <Section title="Used by">
    <template #aside>
      <button v-if="users.length > 1" type="button" class="link" @click="model.doc.select(users.map(u => u.ref))">
        Select all {{ users.length }}
      </button>
      <template v-else>{{ users.length }}</template>
    </template>
    <Row v-for="user in shown" :key="user.ref">
      <template #label>
        <button
          v-whole type="button" class="link user" @click="model.doc.select([user.ref])" @pointerenter="point(user.ref)"
          @pointerleave="point(null)"
        >{{ user.name }}</button>
      </template>
      <span class="quiet clip place">{{ user.place }}</span>
    </Row>
    <button v-if="shown.length < users.length" type="button" class="link more" @click="all = true">
      {{ users.length - shown.length }} more
    </button>
    <p v-if="!users.length" class="none">{{ none }}</p>
  </Section>
</template>

<style scoped>
.user { max-width: 170px; overflow: hidden; text-overflow: ellipsis; font: var(--regular) var(--text-figure)/26px var(--mono); }
:deep(.row__label) { width: auto; }
.place { font-size: var(--text-label); }
.more { padding: 5px 0; font-size: var(--text-label); }
.none { padding: 6px 0; font-size: var(--text-label); line-height: 17px; color: var(--ink-3); }
</style>
