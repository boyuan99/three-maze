// The place at the right end of the titles of the lower part (../LowerPart.vue), for what belongs to the open list.
import type { InjectionKey, ShallowRef } from 'vue'

export const TAB_TOOLS: InjectionKey<ShallowRef<HTMLElement | null>> = Symbol('the right end of the titles of the lower part')
