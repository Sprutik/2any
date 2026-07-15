import { detectFormat, type ConvertOptions, type FormatDef } from './formats'

/**
 * Document conversions run entirely in the renderer (both runtimes are
 * Chromium) — FFmpeg is not involved. Inputs are normalized to DocContent
 * and generators produce the target bytes:
 *   read:  pdf (pdfjs-dist), docx (mammoth), xlsx (exceljs), pptx (jszip),
 *          csv/tsv, md (marked), html, plain text
 *   write: pdf (pdfmake), docx (docx), xlsx (exceljs), csv, md (turndown),
 *          html, txt
 */

interface DocContent {
  text: string
  html: string
  /** True when the source had no markup worth preserving. */
  plain: boolean
  /** Tabular data, when the source is a spreadsheet/CSV. */
  rows?: string[][]
  /** Pre-built markdown, when better than turndown(html) (e.g. tables). */
  markdown?: string
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// ---------- tabular helpers ----------

function parseDelimited(raw: string, delimiter: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (inQuotes) {
      if (ch === '"') {
        if (raw[i + 1] === '"') {
          cell += '"'
          i++
        } else inQuotes = false
      } else cell += ch
    } else if (ch === '"') inQuotes = true
    else if (ch === delimiter) {
      row.push(cell)
      cell = ''
    } else if (ch === '\n') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else if (ch !== '\r') cell += ch
  }
  if (cell.length || row.length) {
    row.push(cell)
    rows.push(row)
  }
  return rows
}

function toCsv(rows: string[][]): string {
  return rows
    .map((row) =>
      row.map((cell) => (/[",\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell)).join(',')
    )
    .join('\n')
}

function toMarkdownTable(rows: string[][]): string {
  if (!rows.length) return ''
  const esc = (cell: string): string => cell.replace(/\|/g, '\\|').replace(/\n/g, ' ')
  const [head, ...body] = rows
  const lines = [
    `| ${head.map(esc).join(' | ')} |`,
    `| ${head.map(() => '---').join(' | ')} |`,
    ...body.map((r) => `| ${r.map(esc).join(' | ')} |`)
  ]
  return lines.join('\n')
}

function toHtmlTable(rows: string[][]): string {
  const cells = (r: string[], tag: string): string =>
    r.map((c) => `<${tag}>${escapeHtml(c)}</${tag}>`).join('')
  const [head, ...body] = rows
  return [
    '<table border="1" cellspacing="0" cellpadding="4">',
    head ? `<thead><tr>${cells(head, 'th')}</tr></thead>` : '',
    `<tbody>${body.map((r) => `<tr>${cells(r, 'td')}</tr>`).join('')}</tbody>`,
    '</table>'
  ].join('')
}

function tabularContent(rows: string[][], rawText?: string): DocContent {
  return {
    text: rawText ?? rows.map((r) => r.join('\t')).join('\n'),
    html: toHtmlTable(rows),
    plain: false,
    rows,
    markdown: toMarkdownTable(rows)
  }
}

// ---------- readers ----------

async function extractPdfText(file: File): Promise<string> {
  // In Node (tests) the modern pdfjs build hangs — it requires the legacy
  // build there, which runs its worker in-process without a Worker global.
  const pdfjs =
    typeof window === 'undefined'
      ? ((await import('pdfjs-dist/legacy/build/pdf.mjs')) as typeof import('pdfjs-dist'))
      : await import('pdfjs-dist')
  if (typeof Worker !== 'undefined') {
    const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
  }
  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) })
  try {
    const pdf = await loadingTask.promise
    const pages: string[] = []
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i)
      const content = await page.getTextContent()
      let text = ''
      for (const item of content.items) {
        if ('str' in item) text += item.str + (item.hasEOL ? '\n' : ' ')
      }
      pages.push(text.trim())
    }
    return pages.join('\n\n')
  } finally {
    await loadingTask.destroy().catch(() => {})
  }
}

function excelCellText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  if (typeof value === 'object') {
    const v = value as Record<string, unknown>
    if (Array.isArray(v.richText)) {
      return v.richText.map((run) => String((run as Record<string, unknown>).text ?? '')).join('')
    }
    if (v.result !== undefined) return excelCellText(v.result)
    if (v.text !== undefined) return String(v.text)
    if (v.error !== undefined) return String(v.error)
    return ''
  }
  return String(value)
}

async function readXlsx(file: File): Promise<DocContent> {
  const excelMod = (await import('exceljs')) as unknown as Record<string, unknown>
  const ExcelJS = (excelMod.default ?? excelMod) as { Workbook: new () => any }
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(await file.arrayBuffer())

  const allRows: string[][] = []
  const sheetCount: number = workbook.worksheets.length
  workbook.eachSheet((sheet: any) => {
    if (sheetCount > 1) allRows.push([`# ${sheet.name}`])
    sheet.eachRow({ includeEmpty: false }, (row: any) => {
      const values = Array.isArray(row.values) ? row.values.slice(1) : []
      allRows.push(values.map(excelCellText))
    })
  })
  return tabularContent(allRows)
}

async function readPptx(file: File): Promise<DocContent> {
  const JSZip = (await import('jszip')).default
  const zip = await JSZip.loadAsync(await file.arrayBuffer())
  const slideNames = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => Number(a.match(/\d+/)?.[0] ?? 0) - Number(b.match(/\d+/)?.[0] ?? 0))

  const slides: string[] = []
  for (const name of slideNames) {
    const xml = await zip.files[name].async('string')
    const doc = new DOMParser().parseFromString(xml, 'application/xml')
    const paragraphs: string[] = []
    for (const p of Array.from(doc.getElementsByTagName('a:p'))) {
      const runs = Array.from(p.getElementsByTagName('a:t')).map((t) => t.textContent ?? '')
      const line = runs.join('').trim()
      if (line) paragraphs.push(line)
    }
    if (paragraphs.length) slides.push(paragraphs.join('\n'))
  }
  const text = slides.join('\n\n')
  return { text, html: `<pre>${escapeHtml(text)}</pre>`, plain: true }
}

async function readDocument(file: File, source: FormatDef): Promise<DocContent> {
  if (source.ext === 'pdf') {
    const text = await extractPdfText(file)
    return { text, html: `<pre>${escapeHtml(text)}</pre>`, plain: true }
  }
  if (source.ext === 'docx') {
    const mammothMod = await import('mammoth')
    const mammoth = mammothMod.default ?? mammothMod
    const arrayBuffer = await file.arrayBuffer()
    // browser build reads { arrayBuffer }; the Node build (tests) wants { buffer }
    const nodeBuffer = (globalThis as { Buffer?: { from(data: ArrayBuffer): unknown } }).Buffer
    const input = (
      typeof window === 'undefined' && nodeBuffer
        ? { buffer: nodeBuffer.from(arrayBuffer) }
        : { arrayBuffer }
    ) as { arrayBuffer: ArrayBuffer }
    const [htmlResult, textResult] = await Promise.all([
      mammoth.convertToHtml(input),
      mammoth.extractRawText(input)
    ])
    return { text: textResult.value, html: htmlResult.value, plain: false }
  }
  if (source.ext === 'xlsx') return readXlsx(file)
  if (source.ext === 'pptx') return readPptx(file)
  if (source.ext === 'csv' || source.ext === 'tsv') {
    const raw = await file.text()
    return tabularContent(parseDelimited(raw, source.ext === 'tsv' ? '\t' : ','), raw)
  }
  const raw = await file.text()
  if (source.ext === 'html') {
    const doc = new DOMParser().parseFromString(raw, 'text/html')
    return { text: doc.body?.innerText ?? raw, html: doc.body?.innerHTML ?? raw, plain: false }
  }
  if (source.ext === 'md') {
    const { marked } = await import('marked')
    const html = await marked.parse(raw)
    const doc = new DOMParser().parseFromString(html, 'text/html')
    return { text: doc.body?.innerText ?? raw, html, plain: false }
  }
  // txt and every other plain-text input (json, logs, source code, …)
  return { text: raw, html: `<pre>${escapeHtml(raw)}</pre>`, plain: true }
}

// ---------- generators ----------

async function generatePdf(text: string, opts?: ConvertOptions): Promise<Uint8Array> {
  const pdfMakeMod = (await import('pdfmake/build/pdfmake')) as unknown as Record<string, unknown>
  const pdfMake = (pdfMakeMod.default ?? pdfMakeMod) as {
    addVirtualFileSystem?: (vfs: unknown) => void
    createPdf: (def: unknown) => { getBuffer: (cb: (buffer: unknown) => void) => void }
  }
  const vfsMod = (await import('pdfmake/build/vfs_fonts')) as unknown as Record<string, unknown>
  pdfMake.addVirtualFileSystem?.(vfsMod.default ?? vfsMod)

  const paragraphs = text
    .replace(/\r/g, '')
    .split(/\n{2,}/)
    .map((p) => ({ text: p || ' ', margin: [0, 0, 0, 8] }))
  const watermarkText = opts?.watermarkText.trim()
  const definition: Record<string, unknown> = {
    pageSize: (opts?.pageSize ?? 'a4').toUpperCase(),
    content: paragraphs.length ? paragraphs : [{ text: ' ' }],
    defaultStyle: { fontSize: opts?.fontSize ?? 12 }
  }
  if (watermarkText) {
    definition.watermark = {
      text: watermarkText,
      opacity: (opts?.watermarkOpacity ?? 50) / 100,
      bold: true
    }
  }
  const buffer = await new Promise<unknown>((resolve, reject) => {
    try {
      // pdfmake 0.3 returns a promise; older callback form kept as fallback
      const returned = pdfMake.createPdf(definition).getBuffer(resolve) as unknown
      if (returned && typeof (returned as Promise<unknown>).then === 'function') {
        ;(returned as Promise<unknown>).then(resolve, reject)
      }
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)))
    }
  })
  return buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer as ArrayBuffer)
}

async function generateDocx(text: string, fontSize: number): Promise<Uint8Array> {
  const { Document, Packer, Paragraph, TextRun } = await import('docx')
  const paragraphs = text
    .replace(/\r/g, '')
    .split('\n')
    .map(
      (line) =>
        new Paragraph({ children: [new TextRun({ text: line, size: fontSize * 2 })] }) // size is half-points
    )
  const doc = new Document({ sections: [{ children: paragraphs }] })
  const blob = await Packer.toBlob(doc)
  return new Uint8Array(await blob.arrayBuffer())
}

async function generateXlsx(content: DocContent): Promise<Uint8Array> {
  const excelMod = (await import('exceljs')) as unknown as Record<string, unknown>
  const ExcelJS = (excelMod.default ?? excelMod) as { Workbook: new () => any }
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('Sheet1')
  const rows =
    content.rows ??
    content.text
      .replace(/\r/g, '')
      .split('\n')
      .map((line) => [line])
  for (const row of rows) sheet.addRow(row)
  const buffer = await workbook.xlsx.writeBuffer()
  return new Uint8Array(buffer)
}

async function generateTarget(
  content: DocContent,
  target: FormatDef,
  opts: ConvertOptions | undefined,
  title: string
): Promise<Uint8Array> {
  switch (target.ext) {
    case 'txt':
      return new TextEncoder().encode(content.text)
    case 'csv':
      return new TextEncoder().encode(content.rows ? toCsv(content.rows) : content.text)
    case 'md': {
      if (content.markdown) return new TextEncoder().encode(content.markdown)
      if (content.plain) return new TextEncoder().encode(content.text)
      const TurndownService = (await import('turndown')).default
      const markdown = new TurndownService({ headingStyle: 'atx' }).turndown(content.html)
      return new TextEncoder().encode(markdown)
    }
    case 'html': {
      const page = [
        '<!doctype html>',
        '<html><head><meta charset="utf-8">',
        `<title>${escapeHtml(title)}</title>`,
        '<style>body{max-width:800px;margin:2rem auto;padding:0 1rem;font-family:system-ui,sans-serif;line-height:1.6}pre{white-space:pre-wrap}table{border-collapse:collapse}th,td{border:1px solid #ccc;padding:4px 8px}</style>',
        '</head><body>',
        content.html,
        '</body></html>'
      ].join('\n')
      return new TextEncoder().encode(page)
    }
    case 'xlsx':
      return generateXlsx(content)
    case 'pdf':
      return generatePdf(content.text, opts)
    case 'docx':
      return generateDocx(content.text, opts?.fontSize ?? 12)
    default:
      throw new Error(`Unsupported document target .${target.ext}`)
  }
}

export async function convertDocument(
  file: File,
  source: FormatDef,
  target: FormatDef,
  opts?: ConvertOptions
): Promise<Uint8Array> {
  const content = await readDocument(file, source)
  return generateTarget(content, target, opts, file.name)
}

/** Merge several document inputs into a single output of the target format. */
export async function combineDocuments(
  files: File[],
  target: FormatDef,
  opts?: ConvertOptions
): Promise<Uint8Array> {
  const contents: DocContent[] = []
  for (const file of files) {
    const source = detectFormat(file.name, file.type)
    if (!source || source.category !== 'document') {
      throw new Error(`${file.name} is not a document`)
    }
    contents.push(await readDocument(file, source))
  }
  const merged: DocContent = {
    text: contents.map((c) => c.text).join('\n\n'),
    html: contents.map((c) => c.html).join('\n<hr>\n'),
    plain: contents.every((c) => c.plain),
    rows: contents.some((c) => c.rows)
      ? contents.flatMap((c) => c.rows ?? c.text.split('\n').map((line) => [line]))
      : undefined
  }
  return generateTarget(merged, target, opts, 'combined')
}
