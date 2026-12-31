<script setup lang="ts">
// The place of the picture (Plate.vue), 16 to 9, with a line below it. A picture that is not alive falls back, and `over` says
// in front of it why, to be read from two metres: an old picture must not pass for a live one.
withDefaults(defineProps<{
  /** 'old': not live; 'quiet': switched off; 'held': a pause; 'black': the animal sees nothing */
  state?: '' | 'old' | 'quiet' | 'held' | 'black'
  over?: { title: string, words: string } | null
  /** 'plan': a drawing without a frame; 'empty': there is none, and words stand in its place */
  kind?: 'picture' | 'plan' | 'empty'
}>(), { state: '', over: null, kind: 'picture' })
defineSlots<{ default(): unknown, more?(): unknown, caption?(): unknown }>()
</script>

<template>
  <figure class="picture" :class="state && `is-${state}`">
    <div class="picture__frame" :class="`is-${kind}`" :data-theme="state === 'black' ? 'dark' : undefined">
      <div class="picture__view"><slot /></div>
      <div v-if="over" class="picture__over"><b>{{ over.title }}</b><span>{{ over.words }}</span><slot name="more" /></div>
    </div>
    <figcaption><slot name="caption" /></figcaption>
  </figure>
</template>

<style scoped>
.picture { display: flex; flex-direction: column; min-width: 0; }
.picture__frame { position: relative; flex: none; overflow: hidden; aspect-ratio: 16 / 9; border-radius: var(--radius-s); background: var(--dark-screen); box-shadow: 0 0 0 1px var(--rule); }
.picture__view, .picture__view :deep(:is(img, canvas)) { display: block; width: 100%; height: 100%; object-fit: cover; }
.picture__frame.is-plan { overflow: visible; background: none; box-shadow: none; }
.picture__frame.is-plan .picture__view { display: grid; place-items: center; }
.picture__frame.is-empty { background: var(--wash); }
.picture__frame.is-empty .picture__view { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; color: var(--ink-3); }
.picture__frame.is-empty .picture__view :deep(.button) { background: var(--plate); }
.picture figcaption { display: flex; align-items: center; justify-content: space-between; gap: 8px; height: 24px; font-size: var(--text-note); line-height: 18px; color: var(--ink-3); }
.picture figcaption :deep(.is-warned) { font-weight: var(--medium); }
.picture figcaption :deep(.icon-button) { margin-right: -4px; color: var(--ink-3); }
.picture figcaption :deep(.words) { margin-left: -8px; }
.picture.is-old .picture__view { opacity: 0.25; filter: grayscale(1); }
.picture.is-old .picture__frame { background: var(--plate); box-shadow: 0 0 0 1px var(--red); }
.picture.is-quiet .picture__view { opacity: 0.25; filter: grayscale(1); }
.picture.is-quiet .picture__frame, .picture.is-held .picture__frame { background: var(--plate); box-shadow: 0 0 0 1px var(--rule-firm); }
.picture.is-held .picture__view { opacity: 0.2; }
.picture.is-black .picture__view { opacity: 0; }
.picture__over { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 0 40px; text-align: center; line-height: 18px; color: var(--ink); text-wrap: balance; }
.picture__over > b { font-size: var(--voice); line-height: 1.25; font-weight: var(--medium); letter-spacing: -0.022em; color: var(--ink); }
.picture.is-old .picture__over > b { color: var(--red); }
.picture__over :deep(.button) { margin-top: 10px; background: var(--plate); }
</style>
