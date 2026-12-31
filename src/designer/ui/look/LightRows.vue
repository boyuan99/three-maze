<script setup lang="ts">
// How bright an image is and how strong its contrast, as two rows of figures.
import Row from '../../../ui/parts/Row.vue'
import Figure from '../../../ui/parts/Figure.vue'
import { hundredths } from './patternValues.ts'
import type { ImageLight } from './tiles.ts'

defineProps<{
  light: ImageLight
  /** Of a pattern's two colours; else of the image's darkest and brightest parts. */
  exact?: boolean
}>()
const EXACT = 'Michelson contrast of its two colours, in light.'
const MEASURED = 'Michelson contrast between the darkest and the brightest twentieth of the image.'
</script>

<template>
  <Row label="Mean light" tip="Averaged over the image, as a share of the light of white.">
    <Figure :value="hundredths(light.mean)" unit="%" />
  </Row>
  <Row label="Contrast" :tip="exact ? EXACT : MEASURED"><Figure :value="hundredths(light.contrast)" unit="%" /></Row>
</template>
