<script setup lang="ts">
// What belongs to the experiment as a whole, on the data sheet of a world: its title and text, and how
// the picture is drawn, which cannot change during a session.
import { computed } from 'vue'
import { DEFAULTS } from '../../../compiler/compileExperiment.ts'
import type { ExperimentFile, Meta } from '../../../experiment/types.ts'
import { useDesigner } from '../context.ts'
import { useEdit } from '../edit.ts'
import OnOff from '../../../ui/parts/OnOff.vue'
import Row from '../../../ui/parts/Row.vue'
import Section from '../../../ui/parts/Section.vue'
import TextInput from '../../../ui/parts/TextInput.vue'
import Words from '../../../ui/parts/Words.vue'

type Settings = NonNullable<ExperimentFile['renderer']>

const ui = useDesigner()
const edit = useEdit()
const meta = computed(() => ui.file.value.meta ?? {})
const several = computed(() => Object.keys(ui.file.value.worlds).length > 1)
const settings = computed(() => ({ ...DEFAULTS, ...ui.file.value.renderer }))

function setMeta(key: keyof Meta, label: string, text: string): void {
  edit.apply(label, ({ file }) => {
    const { [key]: _old, ...rest } = file.meta ?? {}
    const next: Meta = text.trim() ? { ...file.meta, [key]: text.trim() } : rest
    if (Object.keys(next).length) file.meta = next
    else delete file.meta
  })
}
/** A setting of the picture; what is as usual is left out of the file. */
function set<K extends keyof Settings>(key: K, label: string, value: Required<Settings>[K]): void {
  edit.apply(label, ({ file }) => {
    const next: Settings = { ...file.renderer, [key]: value }
    if (value === DEFAULTS[key]) delete next[key]
    if (Object.keys(next).length) file.renderer = next
    else delete file.renderer
  })
}
const SHARPNESS = [1, 2, 4, 8, 16].map(value => ({ value, label: String(value) }))
</script>

<template>
  <Section title="Experiment" :aside="several ? 'all its worlds' : ''">
    <Row label="Title">
      <TextInput :value="meta.title ?? ''" label="Title" placeholder="Untitled" align="right" @change="text => setMeta('title', 'Title', text)" />
    </Row>
    <Row label="What it tests" stack>
      <TextInput
        :value="meta.description ?? ''" label="Description" placeholder="A few sentences for whoever opens it next" :rows="2" class="description"
        @change="text => setMeta('description', 'Description', text)"
      />
    </Row>
  </Section>
  <Section title="Picture" aside="the same all session">
    <Row label="Smooth edges" tip="Draws edges without steps (antialiasing)">
      <OnOff :value="settings.antialias" label="Smooth edges" @change="on => set('antialias', 'Smooth edges', on)" />
    </Row>
    <Row
      label="Sharp patterns" tip="How well patterns seen at a flat angle keep their lines (anisotropic filtering): 1 not at all, 16 best"
    >
      <Words :value="settings.anisotropy" :options="SHARPNESS" label="Sharp patterns" @change="value => set('anisotropy', 'Sharp patterns', value)" />
    </Row>
    <Row label="Shadows" tip="Of lit things, in the light of a sun that throws them">
      <OnOff :value="settings.shadows" label="Shadows" @change="on => set('shadows', 'Shadows', on)" />
    </Row>
  </Section>
</template>

<style scoped>
.description { margin: 0 -5px; }
/* As high as its text */
.description :deep(textarea) { field-sizing: content; min-height: 27px; max-height: 260px; line-height: 20px; color: var(--ink-2); }
</style>
