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
  image: 'Image'
}
const CATEGORY_ORDER: Category[] = ['video', 'audio', 'image']

const converter = ref<ConverterService | null>(null)
const entries = ref<Entry[]>([])
const unsupported = ref<string[]>([])
const dragging = ref(false)
let nextId = 1

onMounted(async () => {
  converter.value = await getConverter()
})

const busy = computed(() => entries.value.some((e) => e.status === 'converting'))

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

const sectionTargets = reactive<Record<Category, string>>({ video: '', audio: '', image: '' })

const sectionOptions = reactive<Record<Category, ConvertOptions>>({
  video: { ...DEFAULT_OPTIONS },
  audio: { ...DEFAULT_OPTIONS },
  image: { ...DEFAULT_OPTIONS }
})

/** Advanced settings only apply while the panel is open — collapsed = defaults. */
const advancedOpen = reactive<Record<Category, boolean>>({
  video: false,
  audio: false,
  image: false
})

function resetOptions(category: Category): void {
  Object.assign(sectionOptions[category], DEFAULT_OPTIONS)
}

/** Advanced controls follow the *target* category (video section → .mp3 shows audio options). */
function targetCategory(section: Section): Category {
  return formatByExt(sectionTargets[section.category])?.category ?? section.category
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
    const format = detectFormat(file.name)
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
        advancedOpen[section.category]
          ? { ...sectionOptions[section.category] }
          : { ...DEFAULT_OPTIONS }
      )
      entry.status = 'done'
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
      <h1>2<span class="grad">any</span></h1>
      <span v-if="converter" class="runtime">{{ converter.runtimeLabel }}</span>
    </header>
    <p class="subtitle">Convert video, audio and images — drop files, pick formats per section.</p>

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
      <button class="clear-btn" :disabled="busy" @click="clearAll">Clear all</button>
    </div>

    <section v-for="section in sections" :key="section.category" class="section">
      <div class="section-head">
        <h2>
          {{ section.label }} <span class="count">{{ section.entries.length }}</span>
        </h2>
        <div class="section-controls">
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
          <template v-else>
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
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.4);
}

.header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}

h1 {
  font-size: 28px;
  letter-spacing: -0.5px;
}

.grad {
  background: linear-gradient(90deg, var(--accent), var(--accent-2));
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}

.runtime {
  font-size: 12px;
  color: var(--muted);
  border: 1px solid var(--border);
  border-radius: 999px;
  padding: 4px 10px;
}

.subtitle {
  color: var(--muted);
  font-size: 14px;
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
