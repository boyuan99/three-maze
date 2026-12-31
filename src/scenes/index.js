// The address of every page. The main process opens its windows by them: the control window
// (electron/controlWindow.cjs), the scenes (electron/sceneWindows.cjs), that of Look (electron/lookWindow.cjs), that of the
// results (electron/resultsWindow.cjs) and the scene designer (electron/designer.cjs). In a browser they are pages like any others.
import { SCENE_KINDS } from '@/scenes/kinds.js'

export const generateRoutes = () => [
  {
    // The control window (src/control/): the experiments, the running session and the serial monitor
    path: '/',
    name: 'control',
    component: () => import('@/control/ControlWindow.vue')
  },
  {
    // The window of Look: somebody looks round a maze or a world
    path: '/look',
    name: 'look',
    component: () => import('@/control/look/LookWindow.vue')
  },
  {
    // The window of the results of a session that is over
    path: '/results',
    name: 'results',
    component: () => import('@/control/results/ResultsWindow.vue')
  },
  {
    // The stimulus window: an experiment in its maze
    path: '/scene/custom/:id',
    name: 'custom-serial-scene',
    component: () => import('@/scenes/serial/PythonCustomScene.vue')
  },
  // The scenes in code
  ...Object.values(SCENE_KINDS).flatMap(({ scenes }) => scenes.map(({ id, page }) => ({ path: `/scene/${id}`, name: id, component: page }))),
  {
    // The v1 experiment scene (plan item MOT-12): the motion worker owns the sample socket. No
    // menu links to it: Electron's main process opens it for a session (electron/v1Session.cjs)
    path: '/v1/experiment',
    name: 'v1-experiment',
    component: () => import('@/scenes/v1/ExperimentScene.vue')
  },
  {
    // The scene designer (docs/scene-designer.md); in Electron it has a window of its own
    path: '/designer',
    name: 'designer',
    component: () => import('@/designer/DesignerApp.vue')
  }
]
