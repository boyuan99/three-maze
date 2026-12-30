<script setup lang="ts">
// What an import or an export changed (bench.dialog 'import-notes'), worst first, to be read in ten
// seconds: the numbers in one sentence, then one line for everything that differs. What is only good to
// know stays folded behind the rest.
import { computed, ref } from 'vue'
import { useDesigner } from '../context.ts'
import Button from '../../../ui/parts/Button.vue'
import Dialog from '../../../ui/parts/Dialog.vue'
import Icon from '../../../ui/parts/Icon.vue'
import MarkTag from '../../../ui/parts/MarkTag.vue'
import { groupNotes, summary } from '../start/notes.ts'
import type { Note } from '../start/notes.ts'
import { lightName } from '../world/lines.ts'

const { bench, notify, scene, world } = useDesigner()
const notes = computed((): readonly Note[] => bench.dialog?.name === 'import-notes' ? bench.dialog.notes : [])
/** Only where a light was left out do the ones behind it stand elsewhere: they keep their numbers. */
const isWhole = !notes.value.some(({ severity, pointer }) => severity !== 'info' && /^\/lights\/\d+(\/type)?$/.test(pointer))
/** The lists of the older maze stand in the order of the world's, whichever was made from the other. */
const names = {
  objects: scene.value.ir?.world.primitives.map(({ id }) => id) ?? [],
  lights: isWhole ? (world.value.lights ?? []).map((_, i) => lightName(world.value, i)) : [],
}
const groups = computed(() => groupNotes(notes.value, names))
/** Places written out for one remark. */
const SHOWN = 6
const more = (places: number) => places > SHOWN ? ` and ${places - SHOWN} more` : ''
const all = ref(false)
const isFolded = (severity: string) => severity === 'info' && !all.value && groups.value.length > 1
const close = () => { bench.dialog = null }
async function copy(): Promise<void> {
  await navigator.clipboard.writeText(notes.value.map(note => `${note.severity}\t${note.pointer}\t${note.message}`).join('\n'))
  notify('The list is on the clipboard')
}
</script>

<template>
  <Dialog title="What is different now" :lead="`${summary(notes)} The original stays as it is.`" :width="680" @close="close">
    <section v-for="group in groups" :key="group.severity" class="group">
      <h3 class="group__title">
        <MarkTag :severity="group.severity" :number="group.notes.length" />{{ group.title }}
        <button
          v-if="group.severity === 'info' && groups.length > 1" type="button" class="group__fold" :aria-expanded="all"
          @click="all = !all"
        >
          {{ all ? 'Hide' : 'Show' }}<Icon :name="all ? 'caret-up' : 'caret-down'" :size="11" />
        </button>
      </h3>
      <article v-for="(note, index) in isFolded(group.severity) ? [] : group.notes" :key="index" class="note">
        <p class="note__words">{{ note.message }}</p>
        <p v-if="note.places.length > 1 || (note.places.length && !note.message.includes(note.places[0]!))" class="note__places">
          {{ note.places.slice(0, SHOWN).join(', ') }}{{ more(note.places.length) }}
        </p>
      </article>
    </section>
    <p v-if="!groups.length" class="quiet">Everything was taken over as it is.</p>
    <template #foot>
      <Button icon="copy" class="copy" @click="copy">Copy the list</Button>
      <Button kind="primary" data-first @click="close">Go on</Button>
    </template>
  </Dialog>
</template>

<style scoped>
.group { margin-top: 16px; }
.group:first-child { margin-top: 0; }
.group__title {
  display: flex; align-items: center; gap: 8px; border-bottom: 1px solid var(--rule-firm); font-weight: var(--semibold);
  line-height: 30px; color: var(--ink);
}
.group__fold {
  display: flex; align-items: center; gap: 6px; margin-left: auto; padding: 0 6px; border-radius: var(--radius-s);
  font-size: var(--text-label); font-weight: var(--regular); line-height: 24px; color: var(--ink-3);
}
.group__fold:hover { background: var(--wash); color: var(--ink); }
.note { padding: 7px 0; border-bottom: 1px solid var(--rule); }
.note__words { line-height: 19px; color: var(--ink-2); }
.note__places { margin-top: 1px; font: var(--regular) var(--text-note)/17px var(--mono); color: var(--ink-3); }
.copy { margin-right: auto; margin-left: -9px; }
</style>
