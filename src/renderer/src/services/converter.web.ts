import { FFmpeg } from '@ffmpeg/ffmpeg'
import { fetchFile } from '@ffmpeg/util'
import coreURL from '@ffmpeg/core?url'
import wasmURL from '@ffmpeg/core/wasm?url'
import { detectFormat, formatByExt, buildArgs, mimeFor, type ConvertOptions } from '../lib/formats'
import { rasterizeSvgToPng } from '../lib/rasterize'
import type { ConverterService, ConvertOutcome, ProgressFn } from './converter'

// Formats the bundled single-thread @ffmpeg/core build can encode
// (x264, vpx, mp3lame, opus, vorbis, theora, webp are compiled in).
const WRITABLE = new Set([
  'mp4',
  'webm',
  'mkv',
  'mov',
  'avi',
  'flv',
  'ts',
  'mpg',
  'm4v',
  '3gp',
  'ogv',
  'mp3',
  'wav',
  'flac',
  'ogg',
  'opus',
  'm4a',
  'aac',
  'ac3',
  'aiff',
  'mka',
  'png',
  'jpg',
  'webp',
  'gif',
  'bmp',
  'tiff',
  // documents are converted in pure JS (lib/documents.ts), available in every runtime
  'pdf',
  'docx',
  'txt',
  'md',
  'html'
])

let instance: FFmpeg | null = null

async function getFFmpeg(): Promise<FFmpeg> {
  if (instance?.loaded) return instance
  instance = new FFmpeg()
  await instance.load({ coreURL, wasmURL })
  return instance
}

export class WebConverter implements ConverterService {
  readonly runtime = 'web' as const
  readonly needsOutputDir = false

  writableExts(): Set<string> {
    return WRITABLE
  }

  pickOutputDir(): Promise<string | null> {
    return Promise.resolve(null) // web results are downloads, no folder needed
  }

  async convert(
    file: File,
    targetExt: string,
    onProgress: ProgressFn,
    _outputDir?: string,
    options?: ConvertOptions
  ): Promise<ConvertOutcome> {
    const source = detectFormat(file.name, file.type)
    const target = formatByExt(targetExt)
    if (!source || !target) throw new Error(`Unsupported conversion to .${targetExt}`)

    // documents bypass FFmpeg entirely — pure JS pipeline, result is a download
    if (source.category === 'document') {
      const { convertDocument } = await import('../lib/documents')
      const bytes = await convertDocument(file, source, target, options)
      onProgress(100)
      // copy into a fresh ArrayBuffer-backed view (BlobPart rejects ArrayBufferLike)
      const blob = new Blob([new Uint8Array(bytes)], { type: mimeFor(targetExt) })
      return {
        kind: 'download',
        url: URL.createObjectURL(blob),
        filename: `${file.name.replace(/\.[^.]+$/, '')}.${targetExt}`
      }
    }

    const ffmpeg = await getFFmpeg()
    // SVG is rasterized in the renderer; FFmpeg then sees a plain PNG
    const isSvg = source.ext === 'svg'
    const effectiveSource = isSvg ? formatByExt('png')! : source
    const inputName = `input.${effectiveSource.ext}`
    const outputName = `output.${targetExt}`
    const base = file.name.replace(/\.[^.]+$/, '')

    const wantsWatermark =
      Boolean(options?.watermarkText.trim()) &&
      (target.category === 'video' || target.category === 'image')
    const watermarkName = wantsWatermark ? 'wm.png' : null

    const handleProgress = ({ progress }: { progress: number }): void => {
      onProgress(Math.max(0, Math.min(100, Math.round(progress * 100))))
    }
    ffmpeg.on('progress', handleProgress)
    try {
      const inputData = isSvg
        ? await rasterizeSvgToPng(file, options?.width ?? null, options?.height ?? null)
        : await fetchFile(file)
      await ffmpeg.writeFile(inputName, inputData)
      if (watermarkName) {
        const { renderTextWatermark } = await import('../lib/watermark')
        const wmBytes = await renderTextWatermark(
          options!.watermarkText.trim(),
          options!.watermarkSize,
          options!.watermarkColor,
          options!.watermarkOpacity
        )
        await ffmpeg.writeFile(watermarkName, wmBytes)
      }
      const code = await ffmpeg.exec([
        '-i',
        inputName,
        ...buildArgs(effectiveSource, target, options, watermarkName),
        outputName
      ])
      if (code !== 0) throw new Error(`FFmpeg exited with code ${code}`)

      const data = await ffmpeg.readFile(outputName)
      const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data)
      const blob = new Blob([bytes], { type: mimeFor(targetExt) })
      return { kind: 'download', url: URL.createObjectURL(blob), filename: `${base}.${targetExt}` }
    } finally {
      ffmpeg.off('progress', handleProgress)
      for (const name of [inputName, outputName, ...(watermarkName ? [watermarkName] : [])]) {
        ffmpeg.deleteFile(name).catch(() => {})
      }
    }
  }

  async combineDocuments(
    files: File[],
    targetExt: string,
    _outputDir?: string,
    options?: ConvertOptions
  ): Promise<ConvertOutcome> {
    const target = formatByExt(targetExt)
    if (!target) throw new Error(`Unsupported target .${targetExt}`)
    const docs = await import('../lib/documents')
    const bytes = await docs.combineDocuments(files, target, options)
    const blob = new Blob([new Uint8Array(bytes)], { type: mimeFor(targetExt) })
    return { kind: 'download', url: URL.createObjectURL(blob), filename: `combined.${targetExt}` }
  }
}
