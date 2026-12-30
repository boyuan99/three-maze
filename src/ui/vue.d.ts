// What TypeScript knows of a component imported by a .ts file: that it is one.
declare module '*.vue' {
  import type { DefineComponent } from 'vue'

  const component: DefineComponent<object, object, unknown>
  export default component
}
