import { detectFormat, formatByExt, buildArgs, FORMATS, type ConvertOptions } from '../lib/formats'
import { rasterizeSvgToPng } from '../lib/rasterize'
import type { ConverterService, ConvertOutcome, ProgressFn } from './converter'

// Native FFmpeg encodes everything in the registry.
const WRITABLE = new Set(FORMATS.map((f) => f.ext))

export class ElectronConverter implements ConverterService {
  readonly runtime = 'electron' as const
  readonly runtimeLabel = 'Desktop · native FFmpeg'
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
    const source = detectFormat(file.name)
    const target = formatByExt(targetExt)
    if (!source || !target) throw new Error(`Unsupported conversion to .${targetExt}`)
    if (!outputDir) throw new Error('No output folder selected')

    const baseName = file.name.replace(/\.[^.]+$/, '')
    // SVG is rasterized in the renderer and shipped as PNG bytes; main writes a temp file
    const isSvg = source.ext === 'svg'
    const effectiveSource = isSvg ? formatByExt('png')! : source
    const input = isSvg
      ? {
          inputBytes: await rasterizeSvgToPng(file, options?.width ?? null, options?.height ?? null),
          inputExt: 'png'
        }
      : { inputPath: api.pathForFile(file) }
    const unsubscribe = api.onProgress(onProgress)
    try {
      const result = await api.convert({
        ...input,
        outputDir,
        baseName,
        ext: targetExt,
        args: buildArgs(effectiveSource, target, options)
      })
      if (!result.ok) {
        throw new Error(result.log.split('\n').filter(Boolean).slice(-4).join('\n'))
      }
      return { kind: 'saved', path: result.outputPath }
    } finally {
      unsubscribe()
    }
  }
}
