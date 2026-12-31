<script setup lang="ts">
// The left column of the start screen: an empty world, a file from the disk, work that was not saved
// when the window went away, and the experiments opened last.
import { computed, onBeforeUnmount, onMounted, shallowRef } from 'vue'
import type { DraftRecord, RecentFile } from '../../files/service.ts'
import { useDesigner, useFiles } from '../context.ts'
import Icon from '../../../ui/parts/Icon.vue'
import IconButton from '../../../ui/parts/IconButton.vue'
import Keys from '../../../ui/parts/Keys.vue'
import Words from '../../../ui/parts/Words.vue'
import { vTip } from '../../../ui/tip.ts'
import { svgUrl, themed } from './plans.ts'
import { breakable, folderOfPath, nameOfPath, whenSentence, whenText } from './when.ts'

const emit = defineEmits<{ empty: [] }>()
const ui = useDesigner()
const files = useFiles()
const { bench } = ui
/** A browser cannot open a file again by its path, so it keeps no list. */
const framed = !!window.electron?.designer

/** On a page that was left open overnight today's files have become yesterday's when somebody comes back to it. */
const now = shallowRef(new Date())
const lookAgain = () => { now.value = new Date() }
onMounted(() => addEventListener('focus', lookAgain))
onBeforeUnmount(() => removeEventListener('focus', lookAgain))

/** By the names their author gave the files: copies of one experiment share its title. */
const recent = computed(() => files.recent.value.map(file => ({
  ...file, name: nameOfPath(file.path), folder: folderOfPath(file.path, 26), when: whenText(file.openedAt, now.value),
  picture: file.plan ? svgUrl(themed(file.plan, ui.theme.value)) : '',
})))
function about({ path, title, openedAt, missing }: RecentFile): string {
  const called = `${title && title !== nameOfPath(path) ? `${title}. ` : ''}${breakable(path)}`
  if (missing) return `${called} is no longer there`
  return `${called}, opened ${whenSentence(openedAt, now.value)}${missing === null ? '. Its drive has not answered yet' : ''}`
}
/** A drive that sleeps, or a share that is away, gives no answer at first; the file can be tried all the same. */
const state = ({ missing, when }: (typeof recent.value)[number]) =>
  missing ? 'not found' : missing === null ? 'no answer' : when

async function discard(draft: DraftRecord): Promise<void> {
  const answer = await ui.ask({
    title: `Discard the changes to ${draft.title}?`,
    text: `They were kept ${whenSentence(draft.savedAt)} and exist nowhere else. This cannot be undone.`,
    answers: [{ value: 'discard', label: 'Discard them', danger: true }, { value: 'keep', label: 'Keep them' }],
  })
  if (answer === 'discard') await files.discardDraft(draft)
}
const THEMES = [
  { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }, { value: 'system', label: 'As the system' },
] as const
</script>

<template>
  <aside class="side">
    <header class="side__head"><img src="../../../ui/three-maze.svg" alt="" width="24" height="24" draggable="false">three-maze</header>
    <div class="side__scroll scroll">
      <ul class="actions">
        <li><button type="button" class="action" @click="emit('empty')"><Icon name="file-plus" />Empty world</button></li>
        <li>
          <button
            v-tip="{ text: 'An experiment, or a maze of the older format (v0), which is converted', side: 'right' }"
            type="button" class="action" @click="files.open()"
          >
            <Icon name="folder-open" />Open a file<Keys keys="Ctrl+O" class="action__keys" />
          </button>
        </li>
      </ul>
      <section v-if="files.drafts.value.length" class="part">
        <h2 class="part__title">Not saved yet</h2>
        <article v-for="draft in files.drafts.value" :key="draft.id" class="draft">
          <div class="draft__line">
            <span v-tip="draft.path && breakable(draft.path)" class="draft__name clip">{{ draft.path ? nameOfPath(draft.path) : draft.title }}</span>
            <span class="when">{{ whenText(draft.savedAt, now) }}</span>
          </div>
          <p class="draft__about">{{ draft.path ? 'Changes that were never saved.' : 'It was never saved to a file.' }}</p>
          <div class="draft__line is-start">
            <button type="button" class="link" @click="files.recover(draft)">Bring it back</button>
            <button type="button" class="draft__drop" @click="discard(draft)">Discard</button>
          </div>
        </article>
      </section>
      <section v-if="recent.length" class="part">
        <h2 class="part__title">Recent</h2>
        <ul>
          <li v-for="file in recent" :key="file.path" class="recent" :class="{ 'is-missing': file.missing }">
            <button
              v-tip="{ text: about(file), side: 'right' }" type="button" class="recent__open" :disabled="!!file.missing"
              @click="files.openPath(file.path)"
            >
              <span class="recent__plan"><img v-if="file.picture" :src="file.picture" alt="" draggable="false"></span>
              <span class="recent__words">
                <span class="recent__name clip">{{ file.name }}</span>
                <span class="recent__line">
                  <span class="recent__folder clip"><bdi>{{ file.folder }}</bdi></span>
                  <span class="when">{{ state(file) }}</span>
                </span>
              </span>
            </button>
            <IconButton
              icon="x" :label="`Take ${file.name} off this list`" :size="22" :icon-size="12" class="recent__remove"
              @click="files.forgetRecent(file.path)"
            />
          </li>
        </ul>
      </section>
      <p v-else-if="framed" class="side__none">Experiments you open or save are listed here.</p>
    </div>
    <footer class="side__foot">
      <Words :value="bench.theme" :options="THEMES" label="Appearance" @change="theme => { bench.theme = theme }" />
    </footer>
  </aside>
</template>

<style scoped>
.side {
  display: flex; flex-direction: column; min-width: 0; min-height: 0; border-right: 1px solid var(--rule);
  background: var(--page); --edge: 24px;
}
.side__head {
  display: flex; align-items: flex-start; gap: 8px;
  flex: none; height: 56px; padding: 18px var(--edge) 0; font-size: var(--text-world); font-weight: var(--semibold);
  line-height: 24px; letter-spacing: -0.01em; color: var(--ink); -webkit-app-region: drag;
}
.side__scroll { flex: 1; min-height: 0; padding: 12px 0 16px; }
.actions { padding: 0 calc(var(--edge) - 8px); }
.action {
  display: flex; align-items: center; gap: 10px; width: 100%; height: 32px; padding: 0 8px; border-radius: var(--radius-m);
  font-weight: var(--medium); color: var(--ink);
}
.action:hover { background: var(--wash); }
.action .icon { color: var(--ink-2); }
.action__keys { margin-left: auto; }
.part { margin-top: 28px; }
.part__title { padding: 0 var(--edge) 6px; font-weight: var(--semibold); color: var(--ink); }
.when { flex: none; font: var(--regular) var(--text-note)/20px var(--mono); color: var(--ink-3); }
.draft { margin: 0 var(--edge); padding: 10px 0 12px; border-top: 1px solid var(--rule); }
.draft:first-of-type { border-top-color: var(--rule-firm); }
.draft:last-of-type { border-bottom: 1px solid var(--rule); }
.draft__line { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.draft__line.is-start { justify-content: flex-start; gap: 16px; margin-top: 6px; }
.draft__name { font-weight: var(--medium); color: var(--ink); }
.draft__about { font-size: var(--text-label); line-height: 17px; color: var(--ink-3); }
.draft .link { font-weight: var(--medium); }
.draft__drop { color: var(--ink-3); }
.draft__drop:hover { color: var(--red); }
.recent { position: relative; }
.recent:hover { background: var(--wash); }
.recent__open {
  display: flex; align-items: center; gap: 12px; width: 100%; height: 48px; padding: 0 var(--edge); outline-offset: -2px;
}
.recent__plan { flex: none; display: grid; place-items: center; width: 44px; height: 32px; overflow: hidden; }
.recent__plan img { display: block; width: 52px; height: 32px; object-fit: contain; }
.recent__words { flex: 1; min-width: 0; }
.recent__name { display: block; line-height: 18px; color: var(--ink); }
.recent__line { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
/* Cut at its front: the folder the file is in counts */
.recent__folder { direction: rtl; text-align: left; font-size: var(--text-note); line-height: 17px; color: var(--ink-3); }
.recent__line .when { line-height: 17px; }
.recent__remove { position: absolute; right: calc(var(--edge) - 7px); top: 3px; opacity: 0; background: var(--page); }
.recent:hover .recent__remove { background: var(--wash); }
.recent:hover .recent__remove, .recent__remove:focus-visible, .recent.is-missing .recent__remove { opacity: 1; }
.recent:hover .recent__name, .recent.is-missing .recent__name { padding-right: 20px; }
.recent.is-missing .recent__name { color: var(--ink-3); }
.recent.is-missing .recent__plan { opacity: 0.4; }
.side__none { margin-top: 24px; padding: 0 var(--edge); font-size: var(--text-label); line-height: 18px; color: var(--ink-3); }
.side__foot { flex: none; padding: 8px calc(var(--edge) - 8px) 14px; }
</style>
