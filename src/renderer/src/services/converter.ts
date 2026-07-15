import type { ConvertOptions } from '../lib/formats'

export type ProgressFn = (percent: number) => void

export type ConvertOutcome =
  | { kind: 'saved'; path: string } // electron: written to disk in the chosen folder
  | { kind: 'download'; url: string; filename: string } // web: blob URL to download

export interface ConverterService {
  readonly runtime: 'electron' | 'web'
  /** True when the runtime writes to disk and needs a folder chosen before a batch. */
  readonly needsOutputDir: boolean
  /** Extensions this runtime can encode to. */
  writableExts(): Set<string>
  /** Ask the user for an output folder (null = canceled). Web: always null. */
  pickOutputDir(defaultDir?: string): Promise<string | null>
  convert(
    file: File,
    targetExt: string,
    onProgress: ProgressFn,
    outputDir?: string,
    options?: ConvertOptions
  ): Promise<ConvertOutcome>
  /** Merge several document files into a single output of the target format. */
  combineDocuments(
    files: File[],
    targetExt: string,
    outputDir?: string,
    options?: ConvertOptions
  ): Promise<ConvertOutcome>
}

/**
 * Picks the platform adapter. __IS_ELECTRON_BUILD__ is a compile-time define
 * (true in electron.vite.config.ts, false in vite.config.web.ts), so each
 * build tree-shakes the other platform's adapter entirely — the web bundle
 * ships no IPC glue and the desktop bundle ships no 32 MB wasm core.
 */
export async function getConverter(): Promise<ConverterService> {
  if (__IS_ELECTRON_BUILD__) {
    const { ElectronConverter } = await import('./converter.electron')
    return new ElectronConverter()
  }
  const { WebConverter } = await import('./converter.web')
  return new WebConverter()
}
