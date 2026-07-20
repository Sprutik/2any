<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import {
  DEFAULT_OPTIONS,
  detectFormat,
  formatByExt,
  targetsForCategory,
  type Category,
  type ConvertOptions,
  type FormatDef
} from './lib/formats'
import { getConverter, type ConverterService, type ConvertOutcome } from './services/converter'

type EntryStatus = 'pending' | 'converting' | 'done' | 'error'

interface Entry {
  id: number
  file: File
  format: FormatDef
  status: EntryStatus
  progress: number
  result: ConvertOutcome | null
  error: string
}

interface Section {
  category: Category
  label: string
  entries: Entry[]
  groups: { label: string; formats: FormatDef[] }[]
}

const CATEGORY_LABELS: Record<Category, string> = {
  video: 'Video',
  audio: 'Audio',
  image: 'Image',
  document: 'Document'
}
const CATEGORY_ORDER: Category[] = ['video', 'audio', 'image', 'document']

/** Shown on the web build only; override per deployment via VITE_DOWNLOAD_URL. */
const DESKTOP_DOWNLOAD_URL: string =
  import.meta.env.VITE_DOWNLOAD_URL ?? 'https://example.com/2any/download'

type Theme = 'dark' | 'light'
const THEME_KEY = '2any:theme'

function initialTheme(): Theme {
  const stored = localStorage.getItem(THEME_KEY)
  if (stored === 'dark' || stored === 'light') return stored
  // no explicit choice yet — follow the OS preference
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

const theme = ref<Theme>(initialTheme())

watch(
  theme,
  (value) => {
    document.documentElement.dataset.theme = value
    localStorage.setItem(THEME_KEY, value)
  },
  { immediate: true }
)

function toggleTheme(): void {
  theme.value = theme.value === 'dark' ? 'light' : 'dark'
}

const converter = ref<ConverterService | null>(null)
const entries = ref<Entry[]>([])
const unsupported = ref<string[]>([])
const dragging = ref(false)
let nextId = 1

onMounted(async () => {
  converter.value = await getConverter()
})

/** Web build: trigger the browser download as soon as each conversion finishes. */
const AUTO_DOWNLOAD_KEY = '2any:auto-download'
const autoDownload = ref(localStorage.getItem(AUTO_DOWNLOAD_KEY) === '1')
watch(autoDownload, (value) => localStorage.setItem(AUTO_DOWNLOAD_KEY, value ? '1' : '0'))

/** Combine all files of the Document section into one output. */
const combineDocs = ref(false)
const combined = reactive<{
  status: 'idle' | 'working' | 'done' | 'error'
  result: ConvertOutcome | null
  error: string
}>({ status: 'idle', result: null, error: '' })

function resetCombined(): void {
  if (combined.result?.kind === 'download') URL.revokeObjectURL(combined.result.url)
  combined.status = 'idle'
  combined.result = null
  combined.error = ''
}

const busy = computed(
  () => entries.value.some((e) => e.status === 'converting') || combined.status === 'working'
)

const sections = computed<Section[]>(() => {
  if (!converter.value) return []
  const writable = converter.value.writableExts()
  return CATEGORY_ORDER.map((category) => {
    const list = entries.value.filter((e) => e.format.category === category)
    // source category first, so audio inputs suggest audio targets first, etc.
    const targets = targetsForCategory(category, writable)
    const groupOrder = [category, ...CATEGORY_ORDER.filter((c) => c !== category)]
    const groups = groupOrder
      .map((c) => ({ label: CATEGORY_LABELS[c], formats: targets.filter((f) => f.category === c) }))
      .filter((g) => g.formats.length > 0)
    return { category, label: CATEGORY_LABELS[category], entries: list, groups }
  }).filter((s) => s.entries.length > 0)
})

const sectionTargets = reactive<Record<Category, string>>({
  video: '',
  audio: '',
  image: '',
  document: ''
})

const sectionOptions = reactive<Record<Category, ConvertOptions>>({
  video: { ...DEFAULT_OPTIONS },
  audio: { ...DEFAULT_OPTIONS },
  image: { ...DEFAULT_OPTIONS },
  document: { ...DEFAULT_OPTIONS }
})

/** Advanced settings only apply while the panel is open — collapsed = defaults. */
const advancedOpen = reactive<Record<Category, boolean>>({
  video: false,
  audio: false,
  image: false,
  document: false
})

function resetOptions(category: Category): void {
  Object.assign(sectionOptions[category], DEFAULT_OPTIONS)
}

/** Advanced controls follow the *target* category (video section → .mp3 shows audio options). */
function targetCategory(section: Section): Category {
  return formatByExt(sectionTargets[section.category])?.category ?? section.category
}

/** Watermarking works for video/image targets (FFmpeg overlay) and PDF (pdfmake). */
function canWatermark(section: Section): boolean {
  const tc = targetCategory(section)
  return tc === 'video' || tc === 'image' || sectionTargets[section.category] === 'pdf'
}

// ffmpeg.wasm core has no x265; hide what the runtime can't encode
const codecChoices = computed(() =>
  converter.value?.runtime === 'web'
    ? (['auto', 'h264', 'vp9'] as const)
    : (['auto', 'h264', 'h265', 'vp9'] as const)
)

const CODEC_LABELS: Record<string, string> = {
  auto: 'Auto (container default)',
  h264: 'H.264',
  h265: 'H.265 / HEVC',
  vp9: 'VP9'
}

function toDim(value: string): number | null {
  const n = Number.parseInt(value, 10)
  return Number.isFinite(n) && n > 0 ? n : null
}

watch(sections, (secs) => {
  for (const section of secs) {
    const all = section.groups.flatMap((g) => g.formats)
    if (!all.some((f) => f.ext === sectionTargets[section.category])) {
      sectionTargets[section.category] = all[0]?.ext ?? ''
    }
  }
})

function addFiles(list: FileList | null | undefined): void {
  if (!list) return
  const rejected: string[] = []
  for (const file of Array.from(list)) {
    const format = detectFormat(file.name, file.type)
    if (!format) {
      rejected.push(file.name)
      continue
    }
    entries.value.push({
      id: nextId++,
      file,
      format,
      status: 'pending',
      progress: 0,
      result: null,
      error: ''
    })
  }
  unsupported.value = rejected
}

function onFileInput(event: Event): void {
  const input = event.target as HTMLInputElement
  addFiles(input.files)
  input.value = '' // allow re-picking the same file
}

function onDrop(event: DragEvent): void {
  dragging.value = false
  addFiles(event.dataTransfer?.files)
}

function removeEntry(id: number): void {
  const entry = entries.value.find((e) => e.id === id)
  if (entry?.result?.kind === 'download') URL.revokeObjectURL(entry.result.url)
  entries.value = entries.value.filter((e) => e.id !== id)
}

function clearAll(): void {
  for (const entry of entries.value) {
    if (entry.result?.kind === 'download') URL.revokeObjectURL(entry.result.url)
  }
  entries.value = []
  unsupported.value = []
  resetCombined()
}

type DownloadResult = Extract<ConvertOutcome, { kind: 'download' }>

/** Finished web-build results (per-file + combined); desktop saves to disk instead. */
const downloadableResults = computed<DownloadResult[]>(() => {
  const results = entries.value
    .map((e) => e.result)
    .filter((r): r is DownloadResult => r?.kind === 'download')
  if (combined.result?.kind === 'download') results.push(combined.result)
  return results
})

function triggerDownload(result: DownloadResult): void {
  const anchor = document.createElement('a')
  anchor.href = result.url
  anchor.download = result.filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
}

async function downloadAll(): Promise<void> {
  for (const result of downloadableResults.value) {
    triggerDownload(result)
    // give the browser a beat to register each download (it may ask once
    // for the "download multiple files" permission)
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
}

const lastDirKey = (category: Category): string => `2any:last-output-dir:${category}`

async function convertSection(section: Section): Promise<void> {
  const svc = converter.value
  const targetExt = sectionTargets[section.category]
  if (!svc || !targetExt || busy.value) return

  let outputDir: string | undefined
  if (svc.needsOutputDir) {
    const remembered = localStorage.getItem(lastDirKey(section.category)) ?? undefined
    const dir = await svc.pickOutputDir(remembered)
    if (!dir) return // user canceled the folder dialog
    localStorage.setItem(lastDirKey(section.category), dir)
    outputDir = dir
  }

  const effectiveOptions = advancedOpen[section.category]
    ? { ...sectionOptions[section.category] }
    : { ...DEFAULT_OPTIONS }

  // merge mode: all document files become one output file
  if (section.category === 'document' && combineDocs.value && section.entries.length > 1) {
    resetCombined()
    combined.status = 'working'
    try {
      combined.result = await svc.combineDocuments(
        section.entries.map((e) => e.file),
        targetExt,
        outputDir,
        effectiveOptions
      )
      combined.status = 'done'
      if (autoDownload.value && combined.result.kind === 'download') {
        triggerDownload(combined.result)
      }
    } catch (err) {
      combined.error = err instanceof Error ? err.message : String(err)
      combined.status = 'error'
    }
    return
  }

  for (const entry of section.entries) {
    if (entry.result?.kind === 'download') URL.revokeObjectURL(entry.result.url)
    entry.status = 'converting'
    entry.progress = 0
    entry.result = null
    entry.error = ''
    try {
      entry.result = await svc.convert(
        entry.file,
        targetExt,
        (percent) => {
          entry.progress = percent
        },
        outputDir,
        effectiveOptions
      )
      entry.status = 'done'
      if (autoDownload.value && entry.result.kind === 'download') {
        triggerDownload(entry.result)
      }
    } catch (err) {
      entry.error = err instanceof Error ? err.message : String(err)
      entry.status = 'error'
    }
  }
}

function prettySize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
</script>

<template>
  <main class="card">
    <header class="header">
      <h1 class="logo">
        <svg class="logo-arrow" viewBox="0 0 64 8" fill="none" aria-hidden="true">
          <defs>
            <linearGradient
              id="logo-grad"
              x1="0"
              y1="0"
              x2="64"
              y2="0"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0" stop-color="var(--accent)" />
              <stop offset="1" stop-color="var(--accent-2)" />
            </linearGradient>
          </defs>
          <path d="M2 4h54" stroke="url(#logo-grad)" stroke-width="2.5" stroke-linecap="round" />
          <path
            d="M52 1.2 57.5 4 52 6.8"
            stroke="url(#logo-grad)"
            stroke-width="2.5"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
        <span class="logo-word">2any</span>
      </h1>
      <div class="header-actions">
        <a
          v-if="converter?.runtime === 'web'"
          class="download-app"
          :href="DESKTOP_DOWNLOAD_URL"
          target="_blank"
          rel="noreferrer"
        >
          ⬇ Get the desktop app
        </a>
        <button
          class="theme-toggle"
          :title="theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'"
          @click="toggleTheme"
        >
          {{ theme === 'dark' ? '☀️' : '🌙' }}
        </button>
      </div>
    </header>
    <p class="subtitle">
      Convert video, audio, images and documents — drop files and pick formats.
    </p>
    <!-- ratio measured 2026-07: 8s 1280x720@30 H.264 transcode, native FFmpeg 6.1
         (489 ms) vs the bundled @ffmpeg/core wasm (7 872 ms) on the same machine -->
    <p v-if="converter?.runtime === 'web'" class="perf-note">
      ⚡ Video converts <strong>~16× faster</strong> in the desktop app.
    </p>

    <label
      class="dropzone"
      :class="{ dragging }"
      @dragover.prevent="dragging = true"
      @dragleave="dragging = false"
      @drop.prevent="onDrop"
    >
      <input type="file" multiple hidden @change="onFileInput" />
      <strong>Drop files here</strong>
      <span class="muted">or click to browse — mixed formats are fine</span>
    </label>

    <p v-if="unsupported.length" class="error">
      Skipped (unsupported input): {{ unsupported.join(', ') }}
    </p>

    <div v-if="entries.length" class="toolbar">
      <span class="muted">{{ entries.length }} file{{ entries.length === 1 ? '' : 's' }}</span>
      <div class="toolbar-actions">
        <label
          v-if="converter?.runtime === 'web'"
          class="auto-download-check"
          title="Start the browser download automatically as each file finishes converting"
        >
          <input v-model="autoDownload" type="checkbox" />
          <span>Auto-download when done</span>
        </label>
        <button
          v-if="downloadableResults.length > 1"
          class="download-all-btn"
          :disabled="busy"
          @click="downloadAll"
        >
          ⬇ Download all ({{ downloadableResults.length }})
        </button>
        <button class="clear-btn" :disabled="busy" @click="clearAll">Clear all</button>
      </div>
    </div>

    <section v-for="section in sections" :key="section.category" class="section">
      <div class="section-head">
        <h2>
          {{ section.label }} <span class="count">{{ section.entries.length }}</span>
        </h2>
        <div class="section-controls">
          <label
            v-if="section.category === 'document' && section.entries.length > 1"
            class="opt-check combine-check"
          >
            <input v-model="combineDocs" type="checkbox" />
            <span>Combine into one</span>
          </label>
          <select v-model="sectionTargets[section.category]" class="target-select">
            <optgroup v-for="group in section.groups" :key="group.label" :label="group.label">
              <option v-for="format in group.formats" :key="format.ext" :value="format.ext">
                .{{ format.ext }} — {{ format.label }}
              </option>
            </optgroup>
          </select>
          <button class="convert-btn" :disabled="busy" @click="convertSection(section)">
            Convert → .{{ sectionTargets[section.category] }}
          </button>
        </div>
      </div>

      <ul class="file-list">
        <li v-for="entry in section.entries" :key="entry.id" class="file-row">
          <div class="file-info">
            <span class="fname" :title="entry.file.name">{{ entry.file.name }}</span>
            <span class="muted">{{ prettySize(entry.file.size) }}</span>
          </div>

          <div class="file-state">
            <template v-if="entry.status === 'converting'">
              <div class="progress-track">
                <div class="progress-bar" :style="{ width: `${entry.progress}%` }" />
              </div>
              <span class="muted pct">{{ entry.progress }}%</span>
            </template>
            <span
              v-else-if="entry.status === 'done' && entry.result?.kind === 'saved'"
              class="success"
              :title="entry.result.path"
            >
              ✔ {{ entry.result.path }}
            </span>
            <a
              v-else-if="entry.status === 'done' && entry.result?.kind === 'download'"
              class="download-link"
              :href="entry.result.url"
              :download="entry.result.filename"
            >
              ⬇ {{ entry.result.filename }}
            </a>
            <span v-else-if="entry.status === 'error'" class="error" :title="entry.error">
              ✘ {{ entry.error }}
            </span>
            <span v-else class="muted">ready</span>
          </div>

          <button class="remove" title="Remove" :disabled="busy" @click="removeEntry(entry.id)">
            ✕
          </button>
        </li>
      </ul>

      <div
        v-if="section.category === 'document' && combineDocs && combined.status !== 'idle'"
        class="combined-row"
      >
        <span v-if="combined.status === 'working'" class="muted">Combining files…</span>
        <span
          v-else-if="combined.status === 'done' && combined.result?.kind === 'saved'"
          class="success"
          :title="combined.result.path"
        >
          ✔ Combined → {{ combined.result.path }}
        </span>
        <a
          v-else-if="combined.status === 'done' && combined.result?.kind === 'download'"
          class="download-link"
          :href="combined.result.url"
          :download="combined.result.filename"
        >
          ⬇ {{ combined.result.filename }}
        </a>
        <span v-else-if="combined.status === 'error'" class="error" :title="combined.error">
          ✘ {{ combined.error }}
        </span>
      </div>

      <details
        class="advanced"
        :open="advancedOpen[section.category]"
        @toggle="advancedOpen[section.category] = ($event.target as HTMLDetailsElement).open"
      >
        <summary>
          Advanced <span class="summary-hint">— settings apply only while this section open</span>
        </summary>
        <div class="advanced-body">
          <!-- video target options -->
          <template v-if="targetCategory(section) === 'video'">
            <label class="opt">
              <span>Video codec</span>
              <select v-model="sectionOptions[section.category].videoCodec">
                <option v-for="codec in codecChoices" :key="codec" :value="codec">
                  {{ CODEC_LABELS[codec] }}
                </option>
              </select>
            </label>
            <label class="opt">
              <span>Quality</span>
              <select v-model="sectionOptions[section.category].quality">
                <option value="auto">Auto</option>
                <option value="high">High (bigger file)</option>
                <option value="medium">Medium</option>
                <option value="low">Low (smaller file)</option>
              </select>
            </label>
            <label
              v-if="
                sectionOptions[section.category].videoCodec === 'h264' ||
                sectionOptions[section.category].videoCodec === 'h265'
              "
              class="opt"
            >
              <span>Encoding speed</span>
              <select v-model="sectionOptions[section.category].speed">
                <option value="fast">Fast (bigger file)</option>
                <option value="medium">Medium</option>
                <option value="slow">Slow (best compression)</option>
              </select>
            </label>
            <label class="opt">
              <span>Resolution</span>
              <select v-model="sectionOptions[section.category].resolution">
                <option value="original">Original</option>
                <option value="2160">2160p (4K)</option>
                <option value="1440">1440p</option>
                <option value="1080">1080p</option>
                <option value="720">720p</option>
                <option value="480">480p</option>
                <option value="360">360p</option>
              </select>
            </label>
            <label class="opt">
              <span>Frame rate</span>
              <select v-model="sectionOptions[section.category].fps">
                <option value="original">Original</option>
                <option value="60">60 fps</option>
                <option value="30">30 fps</option>
                <option value="24">24 fps</option>
                <option value="15">15 fps</option>
              </select>
            </label>
            <label class="opt">
              <span>Audio bitrate</span>
              <select
                v-model="sectionOptions[section.category].audioBitrate"
                :disabled="sectionOptions[section.category].mute"
              >
                <option value="auto">Auto</option>
                <option value="320">320 kbps</option>
                <option value="256">256 kbps</option>
                <option value="192">192 kbps</option>
                <option value="128">128 kbps</option>
                <option value="96">96 kbps</option>
                <option value="64">64 kbps</option>
              </select>
            </label>
            <label class="opt opt-check">
              <input v-model="sectionOptions[section.category].mute" type="checkbox" />
              <span>Remove audio track</span>
            </label>
          </template>

          <!-- audio target options -->
          <template v-else-if="targetCategory(section) === 'audio'">
            <label class="opt">
              <span>Bitrate</span>
              <select v-model="sectionOptions[section.category].audioBitrate">
                <option value="auto">Auto</option>
                <option value="320">320 kbps</option>
                <option value="256">256 kbps</option>
                <option value="192">192 kbps</option>
                <option value="128">128 kbps</option>
                <option value="96">96 kbps</option>
                <option value="64">64 kbps</option>
              </select>
            </label>
            <label class="opt">
              <span>Sample rate</span>
              <select v-model="sectionOptions[section.category].sampleRate">
                <option value="original">Original</option>
                <option value="48000">48 kHz</option>
                <option value="44100">44.1 kHz</option>
                <option value="22050">22.05 kHz</option>
              </select>
            </label>
            <label class="opt">
              <span>Channels</span>
              <select v-model="sectionOptions[section.category].channels">
                <option value="original">Original</option>
                <option value="2">Stereo</option>
                <option value="1">Mono</option>
              </select>
            </label>
            <label class="opt">
              <span>Volume · {{ sectionOptions[section.category].volume }}%</span>
              <input
                v-model.number="sectionOptions[section.category].volume"
                type="range"
                min="10"
                max="200"
                step="10"
              />
            </label>
          </template>

          <!-- image target options -->
          <template v-else-if="targetCategory(section) === 'image'">
            <label
              v-if="
                sectionTargets[section.category] === 'gif' && section.category === 'video'
              "
              class="opt"
            >
              <span>GIF frame rate</span>
              <select v-model="sectionOptions[section.category].fps">
                <option value="original">12 fps (default)</option>
                <option value="30">30 fps</option>
                <option value="24">24 fps</option>
                <option value="15">15 fps</option>
              </select>
            </label>
            <label
              v-else-if="['jpg', 'webp', 'avif'].includes(sectionTargets[section.category])"
              class="opt"
            >
              <span>Quality · {{ sectionOptions[section.category].imageQuality }}</span>
              <input
                v-model.number="sectionOptions[section.category].imageQuality"
                type="range"
                min="10"
                max="100"
                step="5"
                :disabled="
                  sectionTargets[section.category] === 'webp' &&
                  sectionOptions[section.category].lossless
                "
              />
            </label>
            <label v-if="sectionTargets[section.category] === 'webp'" class="opt opt-check">
              <input v-model="sectionOptions[section.category].lossless" type="checkbox" />
              <span>Lossless</span>
            </label>
            <label class="opt">
              <span>Width (px)</span>
              <input
                type="number"
                min="1"
                placeholder="auto"
                :value="sectionOptions[section.category].width ?? ''"
                @input="
                  sectionOptions[section.category].width = toDim(
                    ($event.target as HTMLInputElement).value
                  )
                "
              />
            </label>
            <label class="opt">
              <span>Height (px)</span>
              <input
                type="number"
                min="1"
                placeholder="auto"
                :value="sectionOptions[section.category].height ?? ''"
                @input="
                  sectionOptions[section.category].height = toDim(
                    ($event.target as HTMLInputElement).value
                  )
                "
              />
            </label>
            <label class="opt">
              <span>Fit mode (width × height)</span>
              <select
                v-model="sectionOptions[section.category].fitMode"
                :disabled="
                  !sectionOptions[section.category].width ||
                  !sectionOptions[section.category].height
                "
              >
                <option value="stretch">Stretch</option>
                <option value="pad">Fit (letterbox)</option>
                <option value="crop">Fill (center crop)</option>
              </select>
            </label>
            <label v-if="sectionOptions[section.category].fitMode === 'pad'" class="opt">
              <span>Letterbox color</span>
              <input v-model="sectionOptions[section.category].padColor" type="color" />
            </label>
            <label class="opt">
              <span>Scale</span>
              <select
                v-model="sectionOptions[section.category].scalePercent"
                :disabled="
                  !!sectionOptions[section.category].width ||
                  !!sectionOptions[section.category].height
                "
              >
                <option value="original">Original size</option>
                <option value="200">200%</option>
                <option value="150">150%</option>
                <option value="75">75%</option>
                <option value="50">50%</option>
                <option value="25">25%</option>
              </select>
            </label>
            <label class="opt">
              <span>Rotate</span>
              <select v-model="sectionOptions[section.category].rotate">
                <option value="none">None</option>
                <option value="90cw">90° right</option>
                <option value="90ccw">90° left</option>
                <option value="180">180°</option>
              </select>
            </label>
            <label class="opt">
              <span>Flip</span>
              <select v-model="sectionOptions[section.category].flip">
                <option value="none">None</option>
                <option value="horizontal">Horizontal (mirror)</option>
                <option value="vertical">Vertical</option>
              </select>
            </label>
            <label class="opt">
              <span>Brightness · {{ sectionOptions[section.category].brightness }}</span>
              <input
                v-model.number="sectionOptions[section.category].brightness"
                type="range"
                min="-50"
                max="50"
                step="5"
              />
            </label>
            <label class="opt">
              <span>Contrast · {{ sectionOptions[section.category].contrast }}%</span>
              <input
                v-model.number="sectionOptions[section.category].contrast"
                type="range"
                min="50"
                max="200"
                step="5"
              />
            </label>
            <label class="opt">
              <span>Saturation · {{ sectionOptions[section.category].saturation }}%</span>
              <input
                v-model.number="sectionOptions[section.category].saturation"
                type="range"
                min="0"
                max="300"
                step="10"
                :disabled="sectionOptions[section.category].effect === 'grayscale'"
              />
            </label>
            <label class="opt">
              <span>Effect</span>
              <select v-model="sectionOptions[section.category].effect">
                <option value="none">None</option>
                <option value="grayscale">Grayscale</option>
                <option value="sepia">Sepia</option>
                <option value="invert">Invert colors</option>
              </select>
            </label>
            <label class="opt">
              <span>Hue shift · {{ sectionOptions[section.category].hue }}°</span>
              <input
                v-model.number="sectionOptions[section.category].hue"
                type="range"
                min="-180"
                max="180"
                step="10"
              />
            </label>
            <label class="opt">
              <span>Gamma · {{ sectionOptions[section.category].gamma }}%</span>
              <input
                v-model.number="sectionOptions[section.category].gamma"
                type="range"
                min="50"
                max="150"
                step="5"
              />
            </label>
            <label class="opt">
              <span>Blur · {{ sectionOptions[section.category].blur }}</span>
              <input
                v-model.number="sectionOptions[section.category].blur"
                type="range"
                min="0"
                max="10"
                step="1"
              />
            </label>
            <label class="opt opt-check">
              <input v-model="sectionOptions[section.category].sharpen" type="checkbox" />
              <span>Sharpen</span>
            </label>
            <label class="opt opt-check">
              <input v-model="sectionOptions[section.category].vignette" type="checkbox" />
              <span>Vignette</span>
            </label>
            <label class="opt opt-check">
              <input v-model="sectionOptions[section.category].stripMetadata" type="checkbox" />
              <span>Strip metadata (EXIF)</span>
            </label>
          </template>

          <!-- document target options -->
          <template v-else>
            <label v-if="sectionTargets[section.category] === 'pdf'" class="opt">
              <span>Page size</span>
              <select v-model="sectionOptions[section.category].pageSize">
                <option value="a4">A4</option>
                <option value="letter">Letter</option>
              </select>
            </label>
            <label v-if="['pdf', 'docx'].includes(sectionTargets[section.category])" class="opt">
              <span>Font size · {{ sectionOptions[section.category].fontSize }}pt</span>
              <input
                v-model.number="sectionOptions[section.category].fontSize"
                type="range"
                min="8"
                max="24"
                step="1"
              />
            </label>
            <p
              v-if="!['pdf', 'docx'].includes(sectionTargets[section.category])"
              class="muted opt-note"
            >
              No extra options for this format.
            </p>
          </template>

          <!-- watermark: video/image targets via FFmpeg overlay, PDF via pdfmake -->
          <template v-if="canWatermark(section)">
            <label class="opt">
              <span>Watermark text</span>
              <input
                v-model="sectionOptions[section.category].watermarkText"
                type="text"
                placeholder="none"
              />
            </label>
            <template v-if="sectionOptions[section.category].watermarkText.trim()">
              <label v-if="targetCategory(section) !== 'document'" class="opt">
                <span>Watermark position</span>
                <select v-model="sectionOptions[section.category].watermarkPosition">
                  <option value="bottom-right">Bottom right</option>
                  <option value="bottom-left">Bottom left</option>
                  <option value="top-right">Top right</option>
                  <option value="top-left">Top left</option>
                  <option value="center">Center</option>
                </select>
              </label>
              <label v-if="targetCategory(section) !== 'document'" class="opt">
                <span>Watermark size · {{ sectionOptions[section.category].watermarkSize }}px</span>
                <input
                  v-model.number="sectionOptions[section.category].watermarkSize"
                  type="range"
                  min="12"
                  max="96"
                  step="4"
                />
              </label>
              <label v-if="targetCategory(section) !== 'document'" class="opt">
                <span>Watermark color</span>
                <input v-model="sectionOptions[section.category].watermarkColor" type="color" />
              </label>
              <label class="opt">
                <span>
                  Watermark opacity · {{ sectionOptions[section.category].watermarkOpacity }}%
                </span>
                <input
                  v-model.number="sectionOptions[section.category].watermarkOpacity"
                  type="range"
                  min="10"
                  max="100"
                  step="5"
                />
              </label>
            </template>
          </template>

          <button class="reset-btn" @click="resetOptions(section.category)">
            Reset to defaults
          </button>
        </div>
      </details>
    </section>
  </main>
</template>

<style scoped>
.card {
  width: min(720px, 100%);
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 16px;
  padding: 28px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  box-shadow: 0 20px 60px var(--shadow);
}

.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.theme-toggle {
  background: var(--panel-2);
  border: 1px solid var(--border);
  border-radius: 999px;
  font-size: 14px;
  line-height: 1;
  padding: 6px 9px;
  cursor: pointer;
  transition: border-color 0.15s;
}

.theme-toggle:hover {
  border-color: var(--accent);
}

.logo {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
  cursor: default;
}

.logo-word {
  font-size: 28px;
  font-weight: 900;
  letter-spacing: -1px;
  line-height: 1.2;
  margin-top: -4px;
  background: linear-gradient(90deg, var(--accent), var(--accent-2), var(--accent));
  background-size: 200% 100%;
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  transition: background-position 0.6s ease;
}

.logo:hover .logo-word {
  background-position: 100% 0;
}

.logo-arrow {
  width: 64px;
  height: 8px;
  transition: transform 0.3s ease;
}

.logo:hover .logo-arrow {
  transform: translateX(6px);
}

.download-app {
  font-size: 12px;
  font-weight: 600;
  color: var(--accent);
  border: 1px solid var(--border);
  border-radius: 999px;
  padding: 4px 12px;
  text-decoration: none;
  transition: border-color 0.15s;
}

.download-app:hover {
  border-color: var(--accent);
}

.subtitle {
  color: var(--muted);
  font-size: 14px;
}

.perf-note {
  font-size: 13px;
  color: var(--muted);
  background: var(--panel-2);
  border: 1px solid var(--border);
  border-left: 3px solid var(--accent);
  border-radius: 8px;
  padding: 8px 12px;
}

.perf-note strong {
  color: var(--text);
}

.dropzone {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 28px 16px;
  border: 2px dashed var(--border);
  border-radius: 12px;
  background: var(--panel-2);
  cursor: pointer;
  text-align: center;
  transition:
    border-color 0.15s,
    background 0.15s;
}

.dropzone.dragging,
.dropzone:hover {
  border-color: var(--accent);
}

.muted {
  color: var(--muted);
  font-size: 13px;
}

.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.toolbar-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.auto-download-check {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--muted);
  white-space: nowrap;
  cursor: pointer;
}

.auto-download-check input {
  accent-color: var(--accent);
}

.download-all-btn {
  background: transparent;
  border: 1px solid var(--accent);
  color: var(--accent);
  border-radius: 8px;
  padding: 6px 12px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: opacity 0.15s;
}

.download-all-btn:hover:not(:disabled) {
  opacity: 0.8;
}

.download-all-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.clear-btn {
  background: transparent;
  border: 1px solid var(--border);
  color: var(--muted);
  border-radius: 8px;
  padding: 6px 12px;
  font-size: 13px;
  cursor: pointer;
  transition:
    color 0.15s,
    border-color 0.15s;
}

.clear-btn:hover:not(:disabled) {
  color: var(--err);
  border-color: var(--err);
}

.clear-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.section {
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.section-head h2 {
  font-size: 16px;
}

.count {
  color: var(--muted);
  font-weight: 400;
  font-size: 13px;
  border: 1px solid var(--border);
  border-radius: 999px;
  padding: 1px 8px;
  margin-left: 4px;
}

.section-controls {
  display: flex;
  gap: 8px;
  align-items: center;
}

.target-select {
  background: var(--panel-2);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 8px 10px;
  font-size: 13px;
  max-width: 260px;
}

.convert-btn {
  background: linear-gradient(90deg, var(--accent), var(--accent-2));
  color: #fff;
  border: none;
  border-radius: 8px;
  padding: 9px 14px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: opacity 0.15s;
}

.convert-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.file-list {
  list-style: none;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.file-row {
  display: grid;
  grid-template-columns: minmax(140px, 1fr) minmax(120px, 1.2fr) auto;
  align-items: center;
  gap: 10px;
  background: var(--panel-2);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 8px 12px;
}

.file-info {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.fname {
  font-size: 14px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.file-state {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  justify-content: flex-end;
}

.pct {
  min-width: 36px;
  text-align: right;
}

.progress-track {
  flex: 1;
  height: 6px;
  border-radius: 999px;
  background: var(--bg);
  overflow: hidden;
}

.progress-bar {
  height: 100%;
  background: linear-gradient(90deg, var(--accent), var(--accent-2));
  transition: width 0.2s;
}

.success {
  color: var(--ok);
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  user-select: text;
}

.error {
  color: var(--err);
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  user-select: text;
}

.download-link {
  color: var(--ok);
  font-size: 13px;
  font-weight: 600;
  text-decoration: none;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.advanced {
  border-top: 1px solid var(--border);
  padding-top: 10px;
  /* lets height animate to/from `auto` (Chromium 129+; degrades to instant toggle) */
  interpolate-size: allow-keywords;
}

.advanced::details-content {
  height: 0;
  opacity: 0;
  transform: translateY(-6px);
  overflow: clip;
  transition:
    height 0.3s ease,
    opacity 0.25s ease,
    transform 0.3s ease,
    content-visibility 0.3s allow-discrete;
}

.advanced[open]::details-content {
  height: auto;
  opacity: 1;
  transform: translateY(0);
}

.advanced summary {
  cursor: pointer;
  color: var(--muted);
  font-size: 13px;
  user-select: none;
  list-style-position: inside;
}

.advanced summary:hover {
  color: var(--text);
}

.summary-hint {
  font-size: 11px;
  opacity: 0.7;
}

.advanced-body {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
  gap: 12px;
  padding-top: 12px;
}

.opt {
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12px;
  color: var(--muted);
}

.opt select,
.opt input[type='number'] {
  background: var(--panel-2);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 7px 9px;
  font-size: 13px;
}

.opt input[type='range'] {
  accent-color: var(--accent);
  margin-top: 7px;
}

.opt input[type='text'] {
  background: var(--panel-2);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 7px 9px;
  font-size: 13px;
}

.combine-check {
  font-size: 12px;
  color: var(--muted);
  white-space: nowrap;
}

.combined-row {
  background: var(--panel-2);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 10px 12px;
}

.opt input[type='color'] {
  background: var(--panel-2);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 2px;
  height: 34px;
  width: 100%;
  cursor: pointer;
}

.opt-check {
  flex-direction: row;
  align-items: center;
  gap: 8px;
  align-self: end;
  padding-bottom: 8px;
}

.opt-check input {
  accent-color: var(--accent);
}

.opt-note {
  align-self: center;
}

.reset-btn {
  align-self: end;
  justify-self: start;
  background: transparent;
  border: 1px solid var(--border);
  color: var(--muted);
  border-radius: 8px;
  padding: 7px 12px;
  font-size: 12px;
  cursor: pointer;
}

.reset-btn:hover {
  color: var(--text);
  border-color: var(--accent);
}

.remove {
  background: transparent;
  border: none;
  color: var(--muted);
  cursor: pointer;
  font-size: 13px;
  padding: 4px;
}

.remove:hover {
  color: var(--err);
}

.remove:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
</style>
