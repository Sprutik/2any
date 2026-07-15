import { detectFormat, formatByExt, buildArgs, FORMATS, type ConvertOptions } from '../lib/formats'
import { rasterizeSvgToPng } from '../lib/rasterize'
import type { ConverterService, ConvertOutcome, ProgressFn } from './converter'

function wantsWatermark(options: ConvertOptions | undefined, category: string): boolean {
  return Boolean(options?.watermarkText.trim()) && (category === 'video' || category === 'image')
}

// Native FFmpeg encodes everything in the registry.
const WRITABLE = new Set(FORMATS.map((f) => f.ext))

export class ElectronConverter implements ConverterService {
  readonly runtime = 'electron' as const
  readonly needsOutputDir = true

  writableExts(): Set<string> {
    return WRITABLE
  }

  pickOutputDir(defaultDir?: string): Promise<string | null> {
    return window.api!.selectOutputDir(defaultDir)
  }

  async convert(
    file: File,
    targetExt: string,
    onProgress: ProgressFn,
    outputDir?: string,
    options?: ConvertOptions
  ): Promise<ConvertOutcome> {
    const api = window.api!
    const source = detectFormat(file.name, file.type)
    const target = formatByExt(targetExt)
    if (!source || !target) throw new Error(`Unsupported conversion to .${targetExt}`)
    if (!outputDir) throw new Error('No output folder selected')

    const baseName = file.name.replace(/\.[^.]+$/, '')

    // documents bypass FFmpeg entirely — generate bytes in the renderer, persist via IPC
    if (source.category === 'document') {
      const { convertDocument } = await import('../lib/documents')
      const bytes = await convertDocument(file, source, target, options)
      const path = await api.saveBytes({ outputDir, baseName, ext: targetExt, bytes })
      onProgress(100)
      return { kind: 'saved', path }
    }
    // SVG is rasterized in the renderer and shipped as PNG bytes; main writes a temp file
    const isSvg = source.ext === 'svg'
    const effectiveSource = isSvg ? formatByExt('png')! : source
    const input = isSvg
      ? {
          inputBytes: await rasterizeSvgToPng(file, options?.width ?? null, options?.height ?? null),
          inputExt: 'png'
        }
      : { inputPath: api.pathForFile(file) }

    // watermark PNG is rendered here; main stages it as a temp file and swaps the token
    let watermarkBytes: Uint8Array | undefined
    if (wantsWatermark(options, target.category)) {
      const { renderTextWatermark } = await import('../lib/watermark')
      watermarkBytes = await renderTextWatermark(
        options!.watermarkText.trim(),
        options!.watermarkSize,
        options!.watermarkColor,
        options!.watermarkOpacity
      )
    }

    const unsubscribe = api.onProgress(onProgress)
    try {
      const result = await api.convert({
        ...input,
        watermarkBytes,
        outputDir,
        baseName,
        ext: targetExt,
        args: buildArgs(effectiveSource, target, options, watermarkBytes ? '__WM__' : null)
      })
      if (!result.ok) {
        throw new Error(result.log.split('\n').filter(Boolean).slice(-4).join('\n'))
      }
      return { kind: 'saved', path: result.outputPath }
    } finally {
      unsubscribe()
    }
  }

  async combineDocuments(
    files: File[],
    targetExt: string,
    outputDir?: string,
    options?: ConvertOptions
  ): Promise<ConvertOutcome> {
    const target = formatByExt(targetExt)
    if (!target) throw new Error(`Unsupported target .${targetExt}`)
    if (!outputDir) throw new Error('No output folder selected')
    const docs = await import('../lib/documents')
    const bytes = await docs.combineDocuments(files, target, options)
    const path = await window.api!.saveBytes({ outputDir, baseName: 'combined', ext: targetExt, bytes })
    return { kind: 'saved', path }
  }
}
