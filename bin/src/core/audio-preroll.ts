// 心海语音的开头静音缓冲（问候原声 + 本地 TTS 共用；只用于 HTTP 响应，不修改原始素材或磁盘缓存）。
//
// 为什么需要：三段问候原声与 GPT-SoVITS 生成的 WAV 在开头约 25–65 ms 就已经起音（几乎没有前导静音）。
// Windows 音频输出在冷启动、或者空闲后播放第一条新音频时，可能吞掉开头几十到几百毫秒；问候语音与
// 自动朗读都会稳定表现为「第一个字被吞掉」。在 PCM data 前统一插入 AUDIO_PREROLL_MS 的数字静音后，
// 设备启动延迟只会消耗这段缓冲静音，真正的第一个字仍从缓冲之后完整播出。
//
// 前端 bin/web/src/ui/voicePlayer.ts 里的 VOICE_PREROLL_MS 必须与这里保持一致：
// 自动朗读的逐字显示会等过同样的静音缓冲，再与真实语音一起开始。
export const AUDIO_PREROLL_MS = 400

interface PcmWavInfo {
  format: number
  channels: number
  sampleRate: number
  blockAlign: number
  bits: number
  /** Offset of the `data` chunk header. */
  dataOffset: number
  /** Declared data payload size from the `data` chunk header. */
  dataSize: number
  /** Byte offset where the data payload starts. */
  payloadStart: number
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  let s = ''
  for (let i = 0; i < length; i++) s += String.fromCharCode(bytes[offset + i] ?? 0)
  return s
}

/** Inspect a RIFF/WAVE file: only plain 8/16/24/32-bit PCM is buffered; anything else is left untouched. */
function inspectPcmWav(bytes: Uint8Array): PcmWavInfo | null {
  if (bytes.length < 44 || ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WAVE') return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let off = 12
  let fmtOff = -1
  let fmtSize = 0
  let dataOff = -1
  let dataSize = 0
  while (off + 8 <= bytes.length) {
    const id = ascii(bytes, off, 4)
    const size = view.getUint32(off + 4, true)
    if (id === 'fmt ' && fmtOff < 0 && off + 8 + 16 <= bytes.length) {
      fmtOff = off
      fmtSize = size
    } else if (id === 'data' && dataOff < 0) {
      dataOff = off
      dataSize = size
      break
    }
    const next = off + 8 + size + (size & 1) // RIFF chunks are word-aligned
    if (next <= off) return null
    off = next
  }
  if (fmtOff < 0 || fmtSize < 16 || dataOff < 0) return null
  const payloadStart = dataOff + 8
  const format = view.getUint16(fmtOff + 8, true) // WAVE_FORMAT_PCM
  const channels = view.getUint16(fmtOff + 10, true)
  const sampleRate = view.getUint32(fmtOff + 12, true)
  const blockAlign = view.getUint16(fmtOff + 20, true)
  const bits = view.getUint16(fmtOff + 22, true)
  if (format !== 1 || channels <= 0 || sampleRate <= 0 || blockAlign <= 0) return null
  if (bits !== 8 && bits !== 16 && bits !== 24 && bits !== 32) return null
  if (payloadStart >= bytes.length) return null
  return { format, channels, sampleRate, blockAlign, bits, dataOffset: dataOff, dataSize, payloadStart }
}

/**
 * Return a copy of a PCM WAV with `silenceMs` of digital silence inserted before its audio data.
 * The fmt chunk and all chunks before `data` are kept as-is; the RIFF size and data size are updated.
 * Files that are not plain PCM WAV (or have no usable frames) are returned unchanged.
 */
export function prependWavSilence(input: Uint8Array, silenceMs: number = AUDIO_PREROLL_MS): Uint8Array {
  if (!(silenceMs > 0) || !Number.isFinite(silenceMs)) return input
  const info = inspectPcmWav(input)
  if (!info) return input
  const available = input.length - info.payloadStart
  const payloadBytes = Math.min(info.dataSize, available)
  const alignedBytes = payloadBytes - (payloadBytes % info.blockAlign)
  if (alignedBytes <= 0) return input
  const silentFrames = Math.round((info.sampleRate * silenceMs) / 1000)
  const silentBytes = silentFrames * info.blockAlign
  if (silentBytes <= 0) return input

  // Header up to (not including) the old data chunk header, then a fresh `data` chunk: silence + original PCM frames.
  const out = new Uint8Array(info.dataOffset + 8 + silentBytes + alignedBytes)
  out.set(input.subarray(0, info.dataOffset), 0)
  const dv = new DataView(out.buffer)
  out[info.dataOffset] = 0x64 // 'd'
  out[info.dataOffset + 1] = 0x61 // 'a'
  out[info.dataOffset + 2] = 0x74 // 't'
  out[info.dataOffset + 3] = 0x61 // 'a'
  dv.setUint32(info.dataOffset + 4, silentBytes + alignedBytes, true)
  // 8-bit PCM is unsigned (silence = 0x80); 16/24/32-bit PCM silence is zero.
  out.fill(info.bits === 8 ? 0x80 : 0, info.dataOffset + 8, info.dataOffset + 8 + silentBytes)
  out.set(input.subarray(info.payloadStart, info.payloadStart + alignedBytes), info.dataOffset + 8 + silentBytes)
  dv.setUint32(4, out.length - 8, true) // RIFF size = file size - 8
  return out
}
