import { contextBridge, ipcRenderer, webUtils, IpcRendererEvent } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'

const api = {
  /** Resolve the real filesystem path of a File picked/dropped in the renderer. */
  pathForFile: (file: File): string => webUtils.getPathForFile(file),

  selectOutputDir: (defaultDir?: string): Promise<string | null> =>
    ipcRenderer.invoke('converter:select-output-dir', defaultDir),

  convert: (req: {
    inputPath?: string
    inputBytes?: Uint8Array
    inputExt?: string
    watermarkBytes?: Uint8Array
    outputDir: string
    baseName: string
    ext: string
    args: string[]
  }): Promise<{ ok: boolean; log: string; outputPath: string }> =>
    ipcRenderer.invoke('converter:convert', req),

  saveBytes: (req: {
    outputDir: string
    baseName: string
    ext: string
    bytes: Uint8Array
  }): Promise<string> => ipcRenderer.invoke('converter:save-bytes', req),

  onProgress: (callback: (percent: number) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, percent: number): void => callback(percent)
    ipcRenderer.on('converter:progress', listener)
    return () => ipcRenderer.removeListener('converter:progress', listener)
  }
}

export type ConverterApi = typeof api

// Use `contextBridge` APIs to expose Electron APIs to
// renderer only if context isolation is enabled, otherwise
// just add to the DOM global.
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electronAPI
  // @ts-ignore (define in dts)
  window.api = api
}
