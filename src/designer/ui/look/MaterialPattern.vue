<script setup lang="ts">
// The pattern or the colour of a material on a data sheet, its own or that of a wall that wears it: the
// fields, which change it wherever it is worn, and up to where an animal resolves it.
import type { Id } from '../../../experiment/types.ts'
import { useDesigner } from '../context.ts'
import AcuityCurve from './AcuityCurve.vue'
import { isChanging, useLooks, usePatternEdit } from './patternEdit.ts'
import type { Look } from './patternEdit.ts'
import PatternFields from './PatternFields.vue'
import type { Place } from './seen.ts'
import { coloursOf, setSkin } from './surfaces.ts'

const props = defineProps<{
  id: Id
  /** What isDrawn() lets through. */
  look: Extract<Look, { kind: 'plain' | 'pattern' }>
  /** Where the things that wear it are met. */
  usual: Place['id']
}>()
const { model, file, world } = useDesigner()
const looks = useLooks()
const { listeners, messages } = usePatternEdit(() => props.id)
const repeat = () => model.doc.edit(`Repeat ${props.id}`, draft => setSkin(draft, props.id, looks.skinOf(props.look.spec)))
</script>

<template>
  <PatternFields
    :spec="look.spec" :unit="file.units.length" :used="coloursOf(world)" :messages="messages" :quick="isChanging(look)"
    :once="look.kind === 'pattern' && look.once" :tint="look.kind === 'pattern' ? world.materials![id]!.color : undefined" kinds
    v-on="listeners"
  />
  <template v-if="look.kind === 'pattern' && look.spec.kind !== 'plain'">
    <p v-if="look.once || look.stretched" class="note">
      {{ look.once ? 'One tile fills each face, whatever its size.'
        : 'The texture stretches it: the tile is not as wide as it is high.' }}
      <button type="button" class="link" @click="repeat">Use its true size</button>
    </p>
    <AcuityCurve v-else :spec="look.spec" :usual="usual" />
  </template>
</template>

<style scoped>
.note { padding: 7px 0; font-size: var(--text-label); line-height: 17px; color: var(--ink-3); }
</style>
