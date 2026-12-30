<script setup lang="ts">
// One of the facts in the line below the voice (Voice.vue): 'Ball 20 samples/s'. Where there is no room, what comes next gives
// way first, then the name, then what may be cut; what is wrong is never cut.
import Icon from '../../ui/parts/Icon.vue'
import { vTip } from '../../ui/tip.ts'
import { vWhole } from '../../ui/whole.ts'

withDefaults(defineProps<{
  /** What it is of: quiet, before the text */
  name?: string
  text?: string
  tone?: 'bad' | 'warned' | 'old' | ''
  /** What it is of the page: its name, what comes after this session, or something to press that stands by itself */
  kind?: 'fact' | 'name' | 'next' | 'link'
  /** It may be cut short: to a few words, or wholly */
  gives?: '' | 'way' | 'wholly'
  /** It can be pressed */
  opens?: boolean
  tip?: string
}>(), { name: '', text: '', tone: '', kind: 'fact', gives: '', tip: '' })
const emit = defineEmits<{ press: [] }>()
</script>

<template>
  <li class="fact" :class="[`is-${kind}`, tone && `is-${tone}`, gives && `gives-${gives}`]">
    <slot name="whole">
      <button v-if="opens" v-tip="tip" type="button" class="fact__words" data-keeps-focus @click="emit('press')">
        <Icon v-if="tone === 'bad' || tone === 'warned'" :name="tone === 'bad' ? 'warning-octagon' : 'warning'" :size="14" />
        <span v-if="name">{{ name }}</span><b><slot>{{ text }}</slot></b>
      </button>
      <span v-else-if="gives" v-whole class="fact__words clip">{{ text }}</span>
      <span v-else v-tip="tip" class="fact__words"><span v-if="name">{{ name }}</span><b v-if="name || tone || kind === 'name'"><slot>{{ text }}</slot></b><template v-else>{{ text }}</template></span>
    </slot>
  </li>
</template>

<style scoped>
.fact { position: relative; display: flex; flex: 0 1 auto; min-width: 0; padding: 0 calc(var(--between) - 1px) 0 var(--between); overflow: hidden; }
.fact::before { content: ''; position: absolute; left: 0; top: 5px; width: 1px; height: 11px; background: var(--rule-firm); }
.fact:is(.is-bad, .is-warned, .is-link) { flex: none; }
/* One gives way wholly before the next */
.fact.is-name { flex-shrink: 1e4; min-width: 70px; }
.fact.is-next { flex-shrink: 1e8; min-width: 60px; margin-left: auto; padding-right: 0; }
.fact.is-next::before { display: none; }
.fact.gives-way { flex-shrink: 1e8; min-width: 120px; }
.fact.gives-wholly { flex-shrink: 1e8; min-width: 0; }
.fact__words { display: inline-flex; align-items: center; gap: 6px; min-width: 0; overflow: hidden; line-height: 20px; }
.fact__words.clip { display: block; }
.fact__words b { min-width: 0; overflow: hidden; text-overflow: ellipsis; color: var(--ink-2); }
.fact__words:focus-visible { outline-offset: -2px; }
button.fact__words:hover b { text-decoration: underline; text-underline-offset: 3px; }
.fact.is-name .fact__words b { font-weight: var(--medium); color: var(--ink); }
.fact.is-bad .fact__words, .fact.is-bad .fact__words b { color: var(--red); font-weight: var(--medium); }
.fact.is-warned .fact__words, .fact.is-warned .fact__words b { color: var(--yellow); font-weight: var(--medium); }
/* What nobody has heard of for a while is quiet, on a wash as well */
.fact.is-old .fact__words, .fact.is-old .fact__words b { color: var(--ink-3); }
</style>
