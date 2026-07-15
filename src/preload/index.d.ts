import { ElectronAPI } from '@electron-toolkit/preload'

export interface ConverterApi {
  pathForFile(file: File): string
  selectOutputDir(defaultDir?: string): Promise<string | null>
  convert(req: {
    inputPath?: string
    inputBytes?: Uint8Array
    inputExt?: string
    watermarkBytes?: Uint8Array
    outputDir: string
    baseName: string
    ext: string
    args: string[]
  }): Promise<{ ok: boolean; log: string; outputPath: string }>
  saveBytes(req: {
    outputDir: string
    baseName: string
    ext: string
    bytes: Uint8Array
  }): Promise<string>
  onProgress(callback: (percent: number) => void): () => void
}

declare global {
  interface Window {
    /** Absent in the web build — presence means "running inside Electron". */
    electron?: ElectronAPI
    api?: ConverterApi
  }
}
