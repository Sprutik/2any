export type Category = 'video' | 'audio' | 'image'

export interface FormatDef {
  ext: string
  label: string
  category: Category
}

export const FORMATS: FormatDef[] = [
  // video containers
  { ext: 'mp4', label: 'MP4 (H.264 + AAC)', category: 'video' },
  { ext: 'webm', label: 'WebM (VP9 + Opus)', category: 'video' },
  { ext: 'mkv', label: 'MKV (Matroska)', category: 'video' },
  { ext: 'mov', label: 'MOV (QuickTime)', category: 'video' },
  { ext: 'avi', label: 'AVI', category: 'video' },
  { ext: 'flv', label: 'FLV (Flash)', category: 'video' },
  { ext: 'wmv', label: 'WMV (Windows Media)', category: 'video' },
  { ext: 'ts', label: 'MPEG-TS', category: 'video' },
  { ext: 'mpg', label: 'MPEG-PS', category: 'video' },
  { ext: 'm4v', label: 'M4V', category: 'video' },
  { ext: '3gp', label: '3GP (Mobile)', category: 'video' },
  { ext: 'ogv', label: 'OGV (Theora)', category: 'video' },
  // audio
  { ext: 'mp3', label: 'MP3', category: 'audio' },
  { ext: 'wav', label: 'WAV (PCM)', category: 'audio' },
  { ext: 'flac', label: 'FLAC (lossless)', category: 'audio' },
  { ext: 'ogg', label: 'OGG (Vorbis)', category: 'audio' },
  { ext: 'opus', label: 'Opus', category: 'audio' },
  { ext: 'm4a', label: 'M4A (AAC)', category: 'audio' },
  { ext: 'aac', label: 'AAC (raw)', category: 'audio' },
  { ext: 'wma', label: 'WMA', category: 'audio' },
  { ext: 'ac3', label: 'AC-3 (Dolby)', category: 'audio' },
  { ext: 'aiff', label: 'AIFF', category: 'audio' },
  { ext: 'mka', label: 'MKA (Matroska audio)', category: 'audio' },
  // image
  { ext: 'png', label: 'PNG', category: 'image' },
  { ext: 'jpg', label: 'JPEG', category: 'image' },
  { ext: 'webp', label: 'WebP', category: 'image' },
  { ext: 'gif', label: 'GIF (animated)', category: 'image' },
  { ext: 'bmp', label: 'BMP', category: 'image' },
  { ext: 'tiff', label: 'TIFF', category: 'image' },
  { ext: 'avif', label: 'AVIF', category: 'image' }
]

/** Extensions readable as input but not offered as output targets. */
const INPUT_ALIASES: Record<string, string> = {
  jpeg: 'jpg',
  tif: 'tiff',
  m2ts: 'ts',
  mts: 'ts',
  mpeg: 'mpg',
  oga: 'ogg',
  aif: 'aiff'
}

/** Read-only inputs FFmpeg can decode but not encode — mapped to a category so targets still populate. */
const READ_ONLY_INPUTS: Record<string, Category> = {
  rm: 'video',
  rmvb: 'video',
  vob: 'video',
  ape: 'audio',
  heic: 'image',
  psd: 'image',
  // decoded by rasterizing via canvas in the renderer, not by FFmpeg (see lib/rasterize.ts)
  svg: 'image'
}

const byExt = new Map(FORMATS.map((f) => [f.ext, f]))

export function formatByExt(ext: string): FormatDef | null {
  const key = ext.toLowerCase()
  return byExt.get(INPUT_ALIASES[key] ?? key) ?? null
}

export function detectFormat(filename: string): FormatDef | null {
  const ext = filename.split('.').pop()?.toLowerCase() ?? ''
  if (!ext || ext === filename.toLowerCase()) return null
  const known = formatByExt(ext)
  if (known) return known
  const readOnly = READ_ONLY_INPUTS[ext]
  return readOnly ? { ext, label: ext.toUpperCase(), category: readOnly } : null
}

/**
 * Valid output formats for a source category, filtered by what the active
 * runtime can actually encode (native FFmpeg vs ffmpeg.wasm).
 *
 * Category rules: video → video | audio | image, audio → audio, image → image.
 * Same-category formats are listed first so e.g. audio inputs suggest audio
 * targets before anything else.
 */
export function targetsForCategory(category: Category, writable: Set<string>): FormatDef[] {
  const allowed: Category[] = category === 'video' ? ['video', 'audio', 'image'] : [category]
  return FORMATS.filter((f) => allowed.includes(f.category) && writable.has(f.ext)).sort(
    (a, b) => Number(a.category !== category) - Number(b.category !== category)
  )
}

export interface ConvertOptions {
  // video target
  videoCodec: 'auto' | 'h264' | 'h265' | 'vp9'
  quality: 'auto' | 'high' | 'medium' | 'low'
  speed: 'fast' | 'medium' | 'slow'
  resolution: 'original' | '2160' | '1440' | '1080' | '720' | '480' | '360'
  fps: 'original' | '60' | '30' | '24' | '15'
  mute: boolean
  // any audio encoding (audio targets + a video target's audio track)
  audioBitrate: 'auto' | '320' | '256' | '192' | '128' | '96' | '64'
  sampleRate: 'original' | '48000' | '44100' | '22050'
  channels: 'original' | '2' | '1'
  volume: number // percent, 100 = unchanged
  // image target
  imageQuality: number // 1-100, applies to jpg/webp/avif
  lossless: boolean // webp only
  width: number | null
  height: number | null
  fitMode: 'stretch' | 'pad' | 'crop' // how to resize when both width & height are set
  padColor: string // hex, letterbox color for fitMode 'pad'
  scalePercent: 'original' | '200' | '150' | '75' | '50' | '25' // used when width & height are empty
  rotate: 'none' | '90cw' | '90ccw' | '180'
  flip: 'none' | 'horizontal' | 'vertical'
  effect: 'none' | 'grayscale' | 'sepia' | 'invert'
  hue: number // -180..180 degrees, 0 = unchanged
  brightness: number // -50..50, 0 = unchanged
  contrast: number // 50..200 percent, 100 = unchanged
  saturation: number // 0..300 percent, 100 = unchanged
  gamma: number // 50..150 percent, 100 = unchanged
  blur: number // 0..10 gaussian sigma, 0 = off
  sharpen: boolean
  vignette: boolean
  stripMetadata: boolean
}

export const DEFAULT_OPTIONS: ConvertOptions = {
  videoCodec: 'auto',
  quality: 'auto',
  speed: 'medium',
  resolution: 'original',
  fps: 'original',
  mute: false,
  audioBitrate: 'auto',
  sampleRate: 'original',
  channels: 'original',
  volume: 100,
  imageQuality: 90,
  lossless: false,
  width: null,
  height: null,
  fitMode: 'stretch',
  padColor: '#000000',
  scalePercent: 'original',
  rotate: 'none',
  flip: 'none',
  effect: 'none',
  hue: 0,
  brightness: 0,
  contrast: 100,
  saturation: 100,
  gamma: 100,
  blur: 0,
  sharpen: false,
  vignette: false,
  stripMetadata: false
}

/** Audio targets where -b:a makes sense (lossless ones ignore/reject it). */
const LOSSY_AUDIO = new Set(['mp3', 'aac', 'm4a', 'ogg', 'opus', 'wma', 'ac3', 'mka'])

const VIDEO_CODECS = { h264: 'libx264', h265: 'libx265', vp9: 'libvpx-vp9' } as const
const CRF = { high: '18', medium: '23', low: '28' } as const
const CRF_VP9 = { high: '24', medium: '31', low: '38' } as const
const BITRATE_V = { high: '8000k', medium: '4000k', low: '1500k' } as const

function dim(value: number | null): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : null
}

function scaleExpr(width: number | null, height: number | null): string | null {
  const w = dim(width)
  const h = dim(height)
  if (w && h) return `${w}:${h}`
  if (w) return `${w}:-2`
  if (h) return `-2:${h}`
  return null
}

/** Extra FFmpeg args inserted between `-i input` and the output path. */
export function buildArgs(
  source: FormatDef,
  target: FormatDef,
  opts: ConvertOptions = DEFAULT_OPTIONS
): string[] {
  const args: string[] = []

  if (target.category === 'video') {
    if (opts.videoCodec !== 'auto') {
      args.push('-c:v', VIDEO_CODECS[opts.videoCodec])
    }
    if (opts.quality !== 'auto') {
      if (opts.videoCodec === 'vp9') {
        args.push('-crf', CRF_VP9[opts.quality], '-b:v', '0')
      } else if (opts.videoCodec !== 'auto') {
        args.push('-crf', CRF[opts.quality])
      } else {
        // container-default encoder may not support CRF — bitrate is universal
        args.push('-b:v', BITRATE_V[opts.quality])
      }
    }
    if ((opts.videoCodec === 'h264' || opts.videoCodec === 'h265') && opts.speed !== 'medium') {
      args.push('-preset', opts.speed)
    }
    if (opts.resolution !== 'original') {
      args.push('-vf', `scale=-2:${opts.resolution}`)
    }
    if (opts.fps !== 'original') {
      args.push('-r', opts.fps)
    }
    if (opts.mute) {
      args.push('-an')
    } else if (opts.audioBitrate !== 'auto') {
      args.push('-b:a', `${opts.audioBitrate}k`)
    }
    return args
  }

  if (target.category === 'audio') {
    if (source.category === 'video') args.push('-vn')
    if (opts.audioBitrate !== 'auto' && LOSSY_AUDIO.has(target.ext)) {
      args.push('-b:a', `${opts.audioBitrate}k`)
    }
    if (opts.sampleRate !== 'original') args.push('-ar', opts.sampleRate)
    if (opts.channels !== 'original') args.push('-ac', opts.channels)
    if (opts.volume !== 100) args.push('-af', `volume=${(opts.volume / 100).toFixed(2)}`)
    return args
  }

  // image targets — all visual adjustments share one -vf chain (a later -vf replaces an earlier one)
  const filters: string[] = []
  if (target.ext === 'gif' && source.category === 'video') {
    const fps = opts.fps === 'original' ? '12' : opts.fps
    const width = dim(opts.width) ?? 480
    filters.push(`fps=${fps}`, `scale=${width}:-1:flags=lanczos`)
  } else {
    if (source.category === 'video') args.push('-frames:v', '1')
    if (target.ext === 'jpg') {
      args.push('-q:v', String(Math.round(31 - (opts.imageQuality / 100) * 29)))
    } else if (target.ext === 'webp') {
      if (opts.lossless) args.push('-lossless', '1')
      else args.push('-quality', String(opts.imageQuality))
    } else if (target.ext === 'avif') {
      args.push('-crf', String(Math.round(63 - (opts.imageQuality / 100) * 63)))
    }
    // sizing: explicit dims (with fit mode when both given), else percentage scale
    const w = dim(opts.width)
    const h = dim(opts.height)
    if (w && h && opts.fitMode === 'pad') {
      const color = opts.padColor.replace('#', '0x')
      filters.push(
        `scale=${w}:${h}:force_original_aspect_ratio=decrease`,
        `pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=${color}`
      )
    } else if (w && h && opts.fitMode === 'crop') {
      filters.push(`scale=${w}:${h}:force_original_aspect_ratio=increase`, `crop=${w}:${h}`)
    } else {
      const scale = scaleExpr(opts.width, opts.height)
      if (scale) filters.push(`scale=${scale}`)
      else if (opts.scalePercent !== 'original') {
        const factor = Number(opts.scalePercent) / 100
        filters.push(`scale=iw*${factor}:ih*${factor}`)
      }
    }
  }
  if (opts.rotate === '90cw') filters.push('transpose=1')
  else if (opts.rotate === '90ccw') filters.push('transpose=2')
  else if (opts.rotate === '180') filters.push('transpose=1', 'transpose=1')
  if (opts.flip === 'horizontal') filters.push('hflip')
  if (opts.flip === 'vertical') filters.push('vflip')
  if (opts.effect === 'grayscale') filters.push('hue=s=0')
  else if (opts.effect === 'sepia') {
    filters.push('colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131')
  } else if (opts.effect === 'invert') filters.push('negate')
  if (opts.hue !== 0) filters.push(`hue=h=${opts.hue}`)
  const eq: string[] = []
  if (opts.brightness !== 0) eq.push(`brightness=${(opts.brightness / 100).toFixed(2)}`)
  if (opts.contrast !== 100) eq.push(`contrast=${(opts.contrast / 100).toFixed(2)}`)
  if (opts.effect !== 'grayscale' && opts.saturation !== 100) {
    eq.push(`saturation=${(opts.saturation / 100).toFixed(2)}`)
  }
  if (opts.gamma !== 100) eq.push(`gamma=${(opts.gamma / 100).toFixed(2)}`)
  if (eq.length) filters.push(`eq=${eq.join(':')}`)
  if (opts.blur > 0) filters.push(`gblur=sigma=${opts.blur}`)
  if (opts.sharpen) filters.push('unsharp=5:5:1.0:5:5:0.0')
  if (opts.vignette) filters.push('vignette')
  if (filters.length) args.push('-vf', filters.join(','))
  if (opts.stripMetadata) args.push('-map_metadata', '-1')
  return args
}

const MIME: Record<string, string> = {
  mp4: 'video/mp4',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  mov: 'video/quicktime',
  avi: 'video/x-msvideo',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  tiff: 'image/tiff',
  avif: 'image/avif'
}

export function mimeFor(ext: string): string {
  return MIME[ext] ?? 'application/octet-stream'
}
