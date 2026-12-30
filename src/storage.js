// Store loaded scenes on the browser side

const SCENES_STORED = 'three-maze-scenes-stored'

class StorageService {
  async storeScene(sceneData) {
    if (window.electron) {
      return await window.electron.storeCustomScene(sceneData)
    } else {
      try {
        const storedScenes = this.getStoredScenesSync()
        storedScenes[sceneData.id] = sceneData
        localStorage.setItem('customScenes', JSON.stringify(storedScenes))
        return true
      } catch (error) {
        console.error('Error storing scene in localStorage:', error)
        return false
      }
    }
  }

  // Tells the program's other windows that this one has stored scenes: the scene designer adds them from
  // a window of its own (src/designer/app/commands.ts)
  announceScenes() {
    const channel = new BroadcastChannel(SCENES_STORED)
    channel.postMessage(true)
    channel.close()
  }

  // Calls back whenever another window has announced scenes; gives a function that stops it
  onScenesAnnounced(callback) {
    const channel = new BroadcastChannel(SCENES_STORED)
    channel.onmessage = () => callback()
    return () => channel.close()
  }

  async getStoredScenes() {
    if (window.electron) {
      return await window.electron.getStoredScenes()
    } else {
      return this.getStoredScenesSync()
    }
  }

  getStoredScenesSync() {
    try {
      const storedScenes = localStorage.getItem('customScenes')
      return storedScenes ? JSON.parse(storedScenes) : {}
    } catch (error) {
      console.error('Error reading from localStorage:', error)
      return {}
    }
  }

  async deleteScene(sceneId) {
    if (window.electron) {
      return await window.electron.deleteStoredScene(sceneId)
    } else {
      try {
        const storedScenes = this.getStoredScenesSync()
        delete storedScenes[sceneId]
        localStorage.setItem('customScenes', JSON.stringify(storedScenes))
        return true
      } catch (error) {
        console.error('Error deleting scene from localStorage:', error)
        return false
      }
    }
  }

  // Control file storage methods
  async storeControlFile(sceneId, controlFileData) {
    if (window.electron) {
      return await window.electron.storeControlFile(sceneId, controlFileData)
    } else {
      try {
        const storedControlFiles = this.getStoredControlFilesSync()
        storedControlFiles[sceneId] = controlFileData
        localStorage.setItem('controlFiles', JSON.stringify(storedControlFiles))
        return true
      } catch (error) {
        console.error('Error storing control file in localStorage:', error)
        return false
      }
    }
  }

  async getStoredControlFiles() {
    if (window.electron) {
      return await window.electron.getStoredControlFiles()
    } else {
      return this.getStoredControlFilesSync()
    }
  }

  getStoredControlFilesSync() {
    try {
      const storedControlFiles = localStorage.getItem('controlFiles')
      return storedControlFiles ? JSON.parse(storedControlFiles) : {}
    } catch (error) {
      console.error('Error reading control files from localStorage:', error)
      return {}
    }
  }

  async deleteControlFile(sceneId) {
    if (window.electron) {
      return await window.electron.deleteControlFile(sceneId)
    } else {
      try {
        const storedControlFiles = this.getStoredControlFilesSync()
        delete storedControlFiles[sceneId]
        localStorage.setItem('controlFiles', JSON.stringify(storedControlFiles))
        return true
      } catch (error) {
        console.error('Error deleting control file from localStorage:', error)
        return false
      }
    }
  }

  // Thumbnails of the list, by key (src/thumbnails.ts, plan item REN-7): in Electron, PNG
  // files in the user-data folder kept by the main process; in a browser, for this page's life only
  async getThumbnails(keys) {
    if (window.electron?.getThumbnails) return await window.electron.getThumbnails(keys)
    return Object.fromEntries(keys.filter(key => browserThumbnails.has(key)).map(key => [key, browserThumbnails.get(key)]))
  }

  async storeThumbnail(key, dataUrl) {
    if (window.electron?.storeThumbnail) return await window.electron.storeThumbnail(key, dataUrl)
    browserThumbnails.set(key, dataUrl)
    return true
  }

  // Whether a scene window is open now: no thumbnail is drawn meanwhile (ADR-0003 1b)
  async isSceneWindowOpen() {
    if (window.electron?.getSceneWindowState) return (await window.electron.getSceneWindowState()).open === true
    return false
  }
}

const browserThumbnails = new Map()

export const storageService = new StorageService()