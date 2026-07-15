import { beforeAll, describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import { combineDocuments, convertDocument } from '../src/renderer/src/lib/documents'
import {
  FORMATS,
  detectFormat,
  formatByExt,
  type FormatDef
} from '../src/renderer/src/lib/formats'

const fmt = (ext: string): FormatDef => formatByExt(ext)!
const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)
const isZip = (bytes: Uint8Array): boolean => bytes[0] === 0x50 && bytes[1] === 0x4b
const isPdf = (bytes: Uint8Array): boolean => decode(bytes.slice(0, 5)) === '%PDF-'

function makeFile(data: Uint8Array | string, name: string): File {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
  return new File([bytes as BlobPart], name)
}

async function makePptx(text: string): Promise<Uint8Array> {
  const zip = new JSZip()
  zip.file(
    'ppt/slides/slide1.xml',
    '<?xml version="1.0" encoding="UTF-8"?>' +
      '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"' +
      ' xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">' +
      `<p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p>` +
      '</p:txBody></p:sp></p:spTree></p:cSld></p:sld>'
  )
  return zip.generateAsync({ type: 'uint8array' })
}

const sources: Record<string, File> = {}

async function convert(file: File, targetExt: string): Promise<Uint8Array> {
  const source = detectFormat(file.name, file.type)
  expect(source, `detect ${file.name}`).not.toBeNull()
  return convertDocument(file, source!, fmt(targetExt))
}

beforeAll(async () => {
  sources.txt = makeFile('Hello TXT marker\n\nSecond paragraph', 'note.txt')
  sources.md = makeFile('# Title Marker\n\nSome **bold** text', 'doc.md')
  sources.html = makeFile('<h1>Head Marker</h1><p>Para body</p>', 'page.html')
  sources.csv = makeFile('name,qty\napple,3\n"quoted, cell",7', 'table.csv')
  // derived fixtures: our own generators produce the docx/xlsx/pdf inputs,
  // so reading them back also proves those outputs are readable
  sources.docx = makeFile(await convert(sources.txt, 'docx'), 'gen.docx')
  sources.xlsx = makeFile(await convert(sources.csv, 'xlsx'), 'gen.xlsx')
  sources.pdf = makeFile(await convert(sources.txt, 'pdf'), 'gen.pdf')
  sources.pptx = makeFile(await makePptx('Hello slide marker'), 'deck.pptx')
})

const DOC_TARGETS = FORMATS.filter((f) => f.category === 'document').map((f) => f.ext)
const DOC_SOURCES = ['txt', 'md', 'html', 'csv', 'docx', 'xlsx', 'pdf', 'pptx']

describe('document conversion matrix (every source → every target)', () => {
  for (const sourceExt of DOC_SOURCES) {
    for (const targetExt of DOC_TARGETS) {
      it(`${sourceExt} → ${targetExt}`, async () => {
        const bytes = await convert(sources[sourceExt], targetExt)
        expect(bytes.length).toBeGreaterThan(0)
        if (targetExt === 'pdf') expect(isPdf(bytes)).toBe(true)
        else if (targetExt === 'docx' || targetExt === 'xlsx') expect(isZip(bytes)).toBe(true)
        else expect(decode(bytes).trim().length).toBeGreaterThan(0)
      })
    }
  }
})

describe('round-trips prove outputs are readable', () => {
  it('txt → pdf → txt keeps the text', async () => {
    const text = decode(await convert(sources.pdf, 'txt'))
    expect(text).toContain('Hello TXT marker')
  })

  it('txt → docx → txt keeps the text', async () => {
    const text = decode(await convert(sources.docx, 'txt'))
    expect(text).toContain('Hello TXT marker')
  })

  it('csv → xlsx → csv keeps cells (incl. quoted comma)', async () => {
    const csv = decode(await convert(sources.xlsx, 'csv'))
    expect(csv).toContain('apple,3')
    expect(csv).toContain('"quoted, cell"')
  })

  it('csv → md renders a table', async () => {
    const md = decode(await convert(sources.csv, 'md'))
    expect(md).toContain('| name | qty |')
    expect(md).toContain('| apple | 3 |')
  })

  it('md → html renders the heading', async () => {
    const html = decode(await convert(sources.md, 'html'))
    expect(html).toContain('<h1')
    expect(html).toContain('Title Marker')
  })

  it('html → md keeps the heading as markdown', async () => {
    const md = decode(await convert(sources.html, 'md'))
    expect(md).toContain('# Head Marker')
  })

  it('pptx → txt extracts slide text', async () => {
    const text = decode(await convert(sources.pptx, 'txt'))
    expect(text).toContain('Hello slide marker')
  })

  it('docx → html keeps content', async () => {
    const html = decode(await convert(sources.docx, 'html'))
    expect(html).toContain('Hello TXT marker')
  })
})

describe('combine documents', () => {
  it('merges two text-ish files into one txt', async () => {
    const bytes = await combineDocuments([sources.txt, sources.md], fmt('txt'))
    const text = decode(bytes)
    expect(text).toContain('Hello TXT marker')
    expect(text).toContain('Title Marker')
  })

  it('merges mixed sources into a pdf', async () => {
    const bytes = await combineDocuments([sources.txt, sources.csv], fmt('pdf'))
    expect(isPdf(bytes)).toBe(true)
  })

  it('merges tabular sources into xlsx and reads back', async () => {
    const bytes = await combineDocuments([sources.csv, sources.csv], fmt('xlsx'))
    expect(isZip(bytes)).toBe(true)
    const roundTrip = decode(await convert(makeFile(bytes, 'merged.xlsx'), 'csv'))
    const appleRows = roundTrip.split('\n').filter((line) => line.includes('apple,3'))
    expect(appleRows.length).toBe(2)
  })
})
