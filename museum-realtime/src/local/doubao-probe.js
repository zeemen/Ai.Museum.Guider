/** Explicit short synthesis probe. Produces a WAV for manual listening; never changes trial/billing settings. */
import { open, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DoubaoTtsProvider } from '../adapters/doubao-tts.js';

export function wavHeader(bytes) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0); header.writeUInt32LE(bytes + 36, 4); header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(24000, 24); header.writeUInt32LE(48000, 28);
  header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34); header.write('data', 36); header.writeUInt32LE(bytes, 40);
  return header;
}

export async function saveDoubaoSample({ apiKey, speaker, text, outputPath, signal, fetchImpl } = {}) {
  if (typeof text !== 'string' || !text.trim() || [...text].length > 500 || typeof outputPath !== 'string' || !outputPath) {
    throw new Error('doubao_probe_invalid_options');
  }
  const provider = new DoubaoTtsProvider({ apiKey, speaker, fetchImpl });
  let file; let size = 0; let success = false;
  try {
    file = await open(outputPath, 'wx', 0o600); // Never overwrite an existing recording.
    const writeAll = async (bytes, position) => {
      let offset = 0;
      while (offset < bytes.length) {
        const { bytesWritten } = await file.write(bytes, offset, bytes.length - offset, position + offset);
        if (!bytesWritten) throw new Error('doubao_probe_write_failed');
        offset += bytesWritten;
      }
    };
    await writeAll(wavHeader(0), 0);
    for await (const bytes of provider.synthesize({ segment: { text }, format: 'pcm_s16le',
      sampleRate: 24000, channels: 1, signal })) {
      await writeAll(bytes, 44 + size); size += bytes.length;
    }
    await writeAll(wavHeader(size), 0); await file.sync(); success = true;
    return { bytes: size, durationMs: size / 48 };
  } finally {
    await file?.close();
    if (file && !success) await unlink(outputPath).catch(() => {});
  }
}

export async function runProbe({ args = process.argv.slice(2), env = process.env, output = process.stdout, signals = process } = {}) {
  if (args.length === 1 && args[0] === '--help') {
    output.write('用法：npm run tts:doubao -- --text "欢迎来到展厅" --output /tmp/doubao-sample.wav\n凭据：DOUBAO_TTS_API_KEY；可选音色：DOUBAO_TTS_SPEAKER。最多500字，仅用于试听。\n请先在控制台确认免费试用已开通且额度充足；API 不保证无限免费。\n'); return 0;
  }
  const values = {};
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i]; const value = args[i + 1];
    if (!['--text', '--output'].includes(key) || Object.hasOwn(values, key) || !value || value.startsWith('--')) {
      output.write('参数错误，请使用 --help。\n'); return 1;
    }
    values[key] = value;
  }
  const controller = new AbortController(); const cancel = () => controller.abort();
  signals.on('SIGINT', cancel); signals.on('SIGTERM', cancel);
  try {
    const result = await saveDoubaoSample({ apiKey: env.DOUBAO_TTS_API_KEY, speaker: env.DOUBAO_TTS_SPEAKER,
      text: values['--text'], outputPath: values['--output'], signal: controller.signal });
    output.write(`豆包TTS试听文件已生成；PCM ${result.bytes} 字节，${result.durationMs} ms。\n`);
    return 0;
  } catch {
    output.write('豆包TTS试听失败：请检查语音API Key、模型/音色权限、试用额度及输出文件是否已存在。未完成的试听文件会清理。\n');
    return 1;
  } finally { signals.removeListener('SIGINT', cancel); signals.removeListener('SIGTERM', cancel); }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await runProbe();
