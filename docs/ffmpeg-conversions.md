# FFmpeg Conversion Reference

Full map of what FFmpeg can convert, for the 2any converter. Two rules drive everything:

1. **Container vs codec** — a file format (MP4, MKV…) is a *container*; what's inside is a *codec* (H.264, AAC…). FFmpeg can convert between any two formats as long as it can **read (demux + decode)** the source and **write (mux + encode)** the target.
2. If a format below has ✅ in both *Read* and *Write*, it can be converted to **any other format** that has ✅ in *Write* (within codec/container compatibility, noted per table).

## Category-level conversion matrix

| From \ To | Video | Audio | Image / sequence | GIF | Subtitles |
|---|---|---|---|---|---|
| **Video** | ✅ any↔any | ✅ extract / transcode audio track | ✅ frame extraction (`-vf fps=...`) | ✅ | ✅ extract embedded subs only (no speech-to-text) |
| **Audio** | ✅ waveform/spectrum viz or static image + audio | ✅ any↔any | ✅ spectrogram image | ❌ (no motion source) | ❌ |
| **Image(s)** | ✅ slideshow / image sequence → video | ❌ | ✅ any↔any | ✅ | ❌ |
| **GIF** | ✅ | ❌ | ✅ frames | ✅ (re-encode) | ❌ |
| **Subtitles** | ✅ burn-in (hardsub) or mux (softsub) | ❌ | ❌ | ❌ | ✅ any↔any (text-based) |

## Video containers

| Format | Ext | Read | Write | Typical codecs for output | Notes |
|---|---|---|---|---|---|
| MP4 | `.mp4` | ✅ | ✅ | H.264/H.265/AV1 + AAC | Universal default |
| M4V | `.m4v` | ✅ | ✅ | H.264 + AAC | Apple MP4 variant |
| MOV | `.mov` | ✅ | ✅ | H.264/ProRes + AAC/PCM | QuickTime |
| MKV | `.mkv` | ✅ | ✅ | anything | Holds virtually any codec |
| WebM | `.webm` | ✅ | ✅ | VP8/VP9/AV1 + Vorbis/Opus | Codec-restricted by spec |
| AVI | `.avi` | ✅ | ✅ | MPEG-4/H.264 + MP3/AC-3 | No B-frame friendly modern features |
| WMV / ASF | `.wmv` `.asf` | ✅ | ✅ | WMV2 + WMA | Native WMV3/VC-1 decode only |
| FLV | `.flv` | ✅ | ✅ | H.264 + AAC/MP3 | Legacy Flash |
| F4V | `.f4v` | ✅ | ✅ | H.264 + AAC | |
| MPEG-TS | `.ts` `.m2ts` `.mts` | ✅ | ✅ | H.264/H.265 + AAC/AC-3 | Broadcast/AVCHD |
| MPEG-PS | `.mpg` `.mpeg` `.vob` | ✅ | ✅ | MPEG-1/2 + MP2/AC-3 | DVD `.vob` reads fine; write as `mpeg` |
| 3GP / 3G2 | `.3gp` `.3g2` | ✅ | ✅ | H.263/H.264 + AMR/AAC | Mobile legacy |
| Ogg Video | `.ogv` | ✅ | ✅ | Theora + Vorbis | |
| MXF | `.mxf` | ✅ | ✅ | MPEG-2/DNxHD + PCM | Broadcast pro |
| GXF | `.gxf` | ✅ | ✅ | MPEG-2 + PCM | Broadcast pro |
| DV | `.dv` | ✅ | ✅ | DV + PCM | Tape camcorder |
| NUT | `.nut` | ✅ | ✅ | anything | FFmpeg's own container |
| Y4M | `.y4m` | ✅ | ✅ | raw YUV | Uncompressed |
| IVF | `.ivf` | ✅ | ✅ | VP8/VP9/AV1 | Raw bitstream carrier |
| Raw H.264/HEVC | `.h264` `.hevc` | ✅ | ✅ | elementary stream | No audio possible |
| RealMedia | `.rm` `.rmvb` | ✅ | ❌ | — | **Read-only** — convert *from* only |
| SWF | `.swf` | ⚠️ | ⚠️ | FLV1 + MP3 | Very limited both ways |
| WTV / DVR-MS | `.wtv` `.dvr-ms` | ✅ | ⚠️/❌ | — | Windows Media Center; treat as read-only |

## Audio formats

| Format | Ext | Read | Write | Notes |
|---|---|---|---|---|
| MP3 | `.mp3` | ✅ | ✅ | via libmp3lame |
| AAC / M4A | `.aac` `.m4a` | ✅ | ✅ | native encoder is good |
| WAV | `.wav` | ✅ | ✅ | PCM, lossless |
| W64 | `.w64` | ✅ | ✅ | Wave64, >4 GB WAV |
| FLAC | `.flac` | ✅ | ✅ | lossless |
| ALAC | `.m4a` | ✅ | ✅ | Apple lossless |
| Ogg Vorbis | `.ogg` | ✅ | ✅ | |
| Opus | `.opus` | ✅ | ✅ | best modern lossy |
| WMA | `.wma` | ✅ | ✅ | WMA v1/v2 encode |
| AC-3 | `.ac3` | ✅ | ✅ | Dolby Digital |
| E-AC-3 | `.eac3` | ✅ | ✅ | Dolby Digital Plus |
| DTS | `.dts` | ✅ | ⚠️ | encoder is experimental (`-strict -2`) |
| TrueHD / MLP | `.thd` | ✅ | ⚠️ | experimental encoder |
| AIFF | `.aiff` `.aif` | ✅ | ✅ | |
| AMR-NB/WB | `.amr` | ✅ | ✅ | via libopencore/libvo |
| MP2 | `.mp2` | ✅ | ✅ | |
| AU | `.au` | ✅ | ✅ | Sun audio |
| CAF | `.caf` | ✅ | ✅ | Core Audio |
| VOC | `.voc` | ✅ | ✅ | |
| WavPack | `.wv` | ✅ | ✅ | lossless |
| TTA | `.tta` | ✅ | ✅ | lossless |
| GSM | `.gsm` | ✅ | ✅ | telephony |
| Speex | `.spx` | ✅ | ⚠️ | encode needs libspeex build |
| Monkey's Audio | `.ape` | ✅ | ❌ | **read-only** |
| RealAudio | `.ra` | ✅ | ❌ | **read-only** |
| MKA (Matroska audio) | `.mka` | ✅ | ✅ | holds any audio codec |
| Raw PCM | `.pcm` `.s16le`… | ✅ | ✅ | must specify sample fmt/rate |
| MIDI | `.mid` | ❌ | ❌ | **not supported at all** (not audio data) |

## Image formats

| Format | Ext | Read | Write | Notes |
|---|---|---|---|---|
| JPEG | `.jpg` `.jpeg` | ✅ | ✅ | |
| PNG | `.png` | ✅ | ✅ | |
| APNG | `.apng` | ✅ | ✅ | animated |
| GIF | `.gif` | ✅ | ✅ | use `palettegen`/`paletteuse` for quality |
| WebP | `.webp` | ✅ | ✅ | static + animated (libwebp) |
| AVIF | `.avif` | ✅ | ✅ | via libaom / libsvtav1 |
| HEIC / HEIF | `.heic` | ✅* | ❌ | *demux in FFmpeg ≥ 7.1; no native encode |
| JPEG XL | `.jxl` | ✅ | ✅ | needs libjxl build |
| JPEG 2000 | `.jp2` | ✅ | ✅ | |
| BMP | `.bmp` | ✅ | ✅ | |
| TIFF | `.tif` `.tiff` | ✅ | ✅ | |
| TGA | `.tga` | ✅ | ✅ | |
| DPX | `.dpx` | ✅ | ✅ | film scan |
| OpenEXR | `.exr` | ✅ | ✅ | encode in recent versions |
| PPM/PGM/PBM/PAM | `.ppm`… | ✅ | ✅ | |
| SGI | `.sgi` | ✅ | ✅ | |
| QOI | `.qoi` | ✅ | ✅ | FFmpeg ≥ 6.0 |
| PCX | `.pcx` | ✅ | ✅ | |
| XBM | `.xbm` | ✅ | ✅ | |
| ICO | `.ico` | ✅ | ⚠️ | write via `-f ico` (BMP/PNG inside) |
| FITS | `.fits` | ✅ | ✅ | astronomy |
| PSD | `.psd` | ✅ | ❌ | **read-only** (flattened) |
| DDS | `.dds` | ✅ | ❌ | **read-only** |
| XPM | `.xpm` | ✅ | ❌ | **read-only** |
| SVG | `.svg` | ⚠️ | ❌ | decode only with librsvg build; vector output impossible |

## Subtitle formats

| Format | Ext | Read | Write | Notes |
|---|---|---|---|---|
| SubRip | `.srt` | ✅ | ✅ | |
| ASS / SSA | `.ass` `.ssa` | ✅ | ✅ | styled |
| WebVTT | `.vtt` | ✅ | ✅ | |
| MOV text | (in MP4) | ✅ | ✅ | the only sub codec MP4 accepts |
| MicroDVD | `.sub` | ✅ | ✅ | |
| TTML | `.ttml` | ✅ | ✅ | write since FFmpeg 4.4 |
| JACOsub / SAMI / STL / RealText / SubViewer | various | ✅ | ❌ | read-only inputs |
| DVB / DVD subtitles | (bitmap) | ✅ | ✅ | bitmap↔bitmap only; OCR to text not built in |
| PGS (Blu-ray) | `.sup` | ✅ | ❌ | read-only; burn-in or keep as-is |

## Container ↔ codec compatibility (for output)

| Container | Video codecs allowed | Audio codecs allowed |
|---|---|---|
| MP4/M4V/MOV | H.264, H.265, AV1, MPEG-4, ProRes (MOV) | AAC, MP3, ALAC, AC-3, Opus (MP4) |
| MKV | **any** | **any** |
| WebM | VP8, VP9, AV1 | Vorbis, Opus |
| AVI | MPEG-4, H.264, MJPEG, … | MP3, AC-3, PCM |
| MPEG-TS | MPEG-2, H.264, H.265 | MP2, AAC, AC-3 |
| OGG/OGV | Theora | Vorbis, Opus, FLAC |
| FLV | H.264, FLV1 | AAC, MP3 |
| WMV/ASF | WMV1/2, VC-1 (decode-only) | WMA |

## Hard "impossible" list (worth encoding in the app's UI)

- **Write** RM/RMVB, APE, RealAudio, PSD, DDS, HEIC, SVG, PGS — read/convert *from* only.
- **MIDI** in any direction (it's sheet-music data, not audio).
- **Audio/Video → text subtitles** (no speech recognition in FFmpeg).
- **Raster → vector** (PNG → SVG etc.).
- Anything **DRM-protected** (encrypted M4V/WMA/DVD/Blu-ray).
