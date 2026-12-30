// The scenes that are written in code, from the beginnings of the program: the list of the control window has them
// among its examples, and each has a page of its own (index.js) and a world or a page that draws its picture for the
// list. A new one is one more entry. What an experiment runs in is no such scene but a maze from a file.
//
// Pages and worlds are functions that load them on first use: every window loads this table, but
// only one that shows a scene, or draws a picture not kept yet, needs three.js and Rapier.
import { createApp } from 'vue'

/** Draws the picture of a scene with its world class of src/worlds */
const worldPreview = (loadWorld) => async (renderer, width, height) => {
  const World = await loadWorld()
  const world = new World(null)
  try {
    await world.init()
    return await world.getPreviewRender(width, height, renderer)
  } finally {
    world.dispose()
  }
}

/** The picture of a page that draws it itself (generatePreview), mounted off screen */
const pagePreview = (loadPage) => async (renderer, width, height) => {
  const { default: page } = await loadPage()
  const app = createApp(page, { preview: true })
  const instance = app.mount(document.createElement('div'))
  try {
    return await instance.generatePreview(width, height)
  } finally {
    app.unmount()
  }
}

const hallwayControlScene = () => import('@/scenes/physics/HallwayControlScene.vue')
const hallwayControlScene02 = () => import('@/scenes/physics/HallwayControlScene02.vue')

/** By the folder that they are in; `id` is also the last part of the address */
export const SCENE_KINDS = {
  gallery: {
    scenes: [
      {
        id: 'scene1',
        name: 'Basic Physics Scene 01',
        description: 'A simple scene with basic physics interactions attached to certain objects',
        page: () => import('@/scenes/gallery/DemoScene1.vue'),
        previewGenerator: worldPreview(async () => (await import('@/worlds/DemoWorld01.js')).DemoWorld01)
      },
      {
        id: 'scene2',
        name: 'Basic Physics Scene 02',
        description: 'More complex physics and interactions',
        page: () => import('@/scenes/gallery/DemoScene2.vue'),
        previewGenerator: worldPreview(async () => (await import('@/worlds/DemoWorld02.js')).DemoWorld02)
      },
      {
        id: 'hallway',
        name: 'Hallway Scene',
        description: 'First-person maze exploration with physics',
        page: () => import('@/scenes/gallery/HallwayScene.vue'),
        previewGenerator: worldPreview(async () => (await import('@/worlds/HallwayWorld.js')).HallwayWorld)
      }
    ]
  },
  physics: {
    scenes: [
      {
        id: 'physics-maze',
        name: 'Physics Maze',
        description: 'First-person maze exploration with textured walls and physics',
        page: hallwayControlScene,
        previewGenerator: pagePreview(hallwayControlScene)
      },
      {
        id: 'physics-maze-02',
        name: 'Physics Maze 02',
        description: 'First-person maze exploration with physics',
        page: hallwayControlScene02,
        previewGenerator: pagePreview(hallwayControlScene02)
      }
    ]
  }
}
