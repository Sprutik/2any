import { describe, expect, it } from 'vitest'
import {
  FORMATS,
  DEFAULT_OPTIONS,
  buildArgs,
  detectFormat,
  formatByExt,
  targetsForCategory,
  type Category
} from '../src/renderer/src/lib/formats'

const ALL_EXTS = new Set(FORMATS.map((f) => f.ext))

describe('detectFormat', () => {
  it('detects registry formats and aliases', () => {
    expect(detectFormat('movie.MP4')?.ext).toBe('mp4')
    expect(detectFormat('photo.jpeg')?.ext).toBe('jpg')
    expect(detectFormat('page.htm')?.ext).toBe('html')
    expect(detectFormat('notes.markdown')?.ext).toBe('md')
  })

  it('detects read-only inputs with the right category', () => {
    expect(detectFormat('old.rmvb')?.category).toBe('video')
    expect(detectFormat('icon.svg')?.category).toBe('image')
    expect(detectFormat('deck.pptx')?.category).toBe('document')
    expect(detectFormat('data.json')?.category).toBe('document')
  })

  it('falls back to document for unknown text/* mimes', () => {
    expect(detectFormat('weird.zzz', 'text/x-custom')?.category).toBe('document')
    expect(detectFormat('weird.zzz')).toBeNull()
    expect(detectFormat('noextension')).toBeNull()
  })
})

describe('targetsForCategory', () => {
  it('video converts to video, audio and image; others stay in category', () => {
    const cats = (c: Category): Set<Category> =>
      new Set(targetsForCategory(c, ALL_EXTS).map((f) => f.category))
    expect(cats('video')).toEqual(new Set(['video', 'audio', 'image']))
    expect(cats('audio')).toEqual(new Set(['audio']))
    expect(cats('image')).toEqual(new Set(['image']))
    expect(cats('document')).toEqual(new Set(['document']))
  })

  it('suggests same-category targets first', () => {
    const targets = targetsForCategory('video', ALL_EXTS)
    const firstAudioIdx = targets.findIndex((f) => f.category === 'audio')
    const lastVideoIdx = targets.map((f) => f.category).lastIndexOf('video')
    expect(lastVideoIdx).toBeLessThan(firstAudioIdx)
  })

  it('filters by writable set', () => {
    const targets = targetsForCategory('audio', new Set(['mp3', 'png']))
    expect(targets.map((f) => f.ext)).toEqual(['mp3'])
  })
})

describe('buildArgs shape for every possible conversion', () => {
  for (const source of FORMATS) {
    if (source.category === 'document') continue // documents don't go through FFmpeg
    for (const target of targetsForCategory(source.category, ALL_EXTS)) {
      it(`${source.ext} → ${target.ext}`, () => {
        const args = buildArgs(source, target)
        expect(args.every((a) => typeof a === 'string' && a.length > 0)).toBe(true)
        expect(args.filter((a) => a === '-vf').length).toBeLessThanOrEqual(1)
        expect(args).not.toContain('-filter_complex')
        if (source.category === 'video' && target.category === 'audio') {
          expect(args).toContain('-vn')
        }
        if (source.category === 'video' && target.category === 'image' && target.ext !== 'gif') {
          expect(args).toContain('-frames:v')
        }
      })
    }
  }

  it('watermark switches to filter_complex with a second input', () => {
    const args = buildArgs(formatByExt('png')!, formatByExt('jpg')!, {
      ...DEFAULT_OPTIONS,
      watermarkText: 'hello',
      rotate: '90cw'
    }, 'wm.png')
    expect(args).toContain('-filter_complex')
    expect(args).not.toContain('-vf')
    expect(args.join(' ')).toContain('-i wm.png')
    expect(args.join(' ')).toContain('overlay=')
    expect(args.join(' ')).toContain('transpose=1')
  })

  it('mute drops the audio bitrate', () => {
    const args = buildArgs(formatByExt('mp4')!, formatByExt('mp4')!, {
      ...DEFAULT_OPTIONS,
      mute: true,
      audioBitrate: '192'
    })
    expect(args).toContain('-an')
    expect(args).not.toContain('-b:a')
  })
})
