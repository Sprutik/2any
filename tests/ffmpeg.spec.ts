import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  FORMATS,
  DEFAULT_OPTIONS,
  buildArgs,
  formatByExt,
  targetsForCategory
} from '../src/renderer/src/lib/formats'
import { assertDecodable, ffmpeg, ffmpegOrThrow } from './helpers'

const ALL_EXTS = new Set(FORMATS.map((f) => f.ext))

/** test-only speedups; correctness is unchanged */
const EXTRA_ARGS: Record<string, string[]> = {
  webm: ['-deadline', 'realtime', '-cpu-used', '8'],
  avif: ['-cpu-used', '8']
}

let dir: string
const fixture = { video: '', audio: '', image: '', watermark: '' }

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), '2any-test-'))
  fixture.video = join(dir, 'src.mp4')
  fixture.audio = join(dir, 'src.wav')
  fixture.image = join(dir, 'src.png')
  fixture.watermark = join(dir, 'wm.png')
  await ffmpegOrThrow([
    '-y',
    '-f', 'lavfi', '-i', 'testsrc=duration=1:size=320x240:rate=10',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1:sample_rate=44100',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest',
    fixture.video
  ])
  await ffmpegOrThrow([
    '-y',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1:sample_rate=44100',
    fixture.audio
  ])
  await ffmpegOrThrow([
    '-y',
    '-f', 'lavfi', '-i', 'testsrc=duration=0.1:size=320x240:rate=1',
    '-frames:v', '1',
    fixture.image
  ])
  await ffmpegOrThrow([
    '-y',
    '-f', 'lavfi', '-i', 'color=c=red:size=64x24:duration=0.1',
    '-vf', 'format=rgba',
    '-frames:v', '1',
    fixture.watermark
  ])
})

afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
})

async function convertAndVerify(
  input: string,
  sourceExt: string,
  targetExt: string,
  extraName = ''
): Promise<string> {
  const source = formatByExt(sourceExt)!
  const target = formatByExt(targetExt)!
  const out = join(dir, `out-${sourceExt}-${extraName}${targetExt}.${targetExt}`)
  const args = buildArgs(source, target)
  const result = await ffmpeg([
    '-y', '-i', input, ...args, ...(EXTRA_ARGS[targetExt] ?? []), out
  ])
  expect(result.code, `${sourceExt} → ${targetExt}:\n${result.stderr.slice(-1200)}`).toBe(0)
  expect((await stat(out)).size).toBeGreaterThan(0)
  await assertDecodable(out)
  return out
}

describe('video source → every target', () => {
  const targets = targetsForCategory('video', ALL_EXTS)
  for (const target of targets) {
    it(`mp4 → ${target.ext}`, async () => {
      await convertAndVerify(fixture.video, 'mp4', target.ext)
    })
  }
})

describe('audio source → every audio target', () => {
  const targets = targetsForCategory('audio', ALL_EXTS)
  for (const target of targets) {
    it(`wav → ${target.ext}`, async () => {
      await convertAndVerify(fixture.audio, 'wav', target.ext)
    })
  }
})

describe('image source → every image target', () => {
  const targets = targetsForCategory('image', ALL_EXTS)
  for (const target of targets) {
    it(`png → ${target.ext}`, async () => {
      await convertAndVerify(fixture.image, 'png', target.ext)
    })
  }
})

describe('advanced options produce readable output', () => {
  it('image with resize + rotate + effects + quality', async () => {
    const args = buildArgs(formatByExt('png')!, formatByExt('jpg')!, {
      ...DEFAULT_OPTIONS,
      width: 200,
      height: 100,
      fitMode: 'pad',
      padColor: '#222222',
      rotate: '90cw',
      effect: 'sepia',
      brightness: 10,
      contrast: 120,
      gamma: 110,
      blur: 1,
      sharpen: true,
      vignette: true,
      imageQuality: 80,
      stripMetadata: true
    })
    const out = join(dir, 'out-advanced.jpg')
    const result = await ffmpeg(['-y', '-i', fixture.image, ...args, out])
    expect(result.code, result.stderr.slice(-1200)).toBe(0)
    await assertDecodable(out)
  })

  it('image watermark overlay (filter_complex)', async () => {
    const args = buildArgs(
      formatByExt('png')!,
      formatByExt('jpg')!,
      { ...DEFAULT_OPTIONS, watermarkText: 'test', watermarkPosition: 'bottom-right' },
      fixture.watermark
    )
    const out = join(dir, 'out-watermark.jpg')
    const result = await ffmpeg(['-y', '-i', fixture.image, ...args, out])
    expect(result.code, result.stderr.slice(-1200)).toBe(0)
    await assertDecodable(out)
  })

  it('video watermark + resolution + fps keeps audio', async () => {
    const args = buildArgs(
      formatByExt('mp4')!,
      formatByExt('mp4')!,
      {
        ...DEFAULT_OPTIONS,
        watermarkText: 'test',
        resolution: '360',
        fps: '15',
        audioBitrate: '96'
      },
      fixture.watermark
    )
    const out = join(dir, 'out-wm.mp4')
    const result = await ffmpeg(['-y', '-i', fixture.video, ...args, out])
    expect(result.code, result.stderr.slice(-1200)).toBe(0)
    await assertDecodable(out)
    // audio track must survive the filter_complex mapping
    const probe = await ffmpeg(['-i', out, '-map', '0:a:0', '-f', 'null', '-'])
    expect(probe.code, probe.stderr.slice(-500)).toBe(0)
  })

  it('muted video has no audio stream', async () => {
    const args = buildArgs(formatByExt('mp4')!, formatByExt('mp4')!, {
      ...DEFAULT_OPTIONS,
      mute: true
    })
    const out = join(dir, 'out-mute.mp4')
    await ffmpegOrThrow(['-y', '-i', fixture.video, ...args, out])
    const probe = await ffmpeg(['-i', out, '-map', '0:a:0', '-f', 'null', '-'])
    expect(probe.code).not.toBe(0)
  })
})
