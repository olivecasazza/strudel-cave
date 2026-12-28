// Minimal RIFF/WAVE codec: PCM 8/16/24/32-bit integer and 32/64-bit float, including
// WAVE_FORMAT_EXTENSIBLE. Samples are returned as Float32Array per channel in [-1, 1].

const FMT_PCM = 1;
const FMT_FLOAT = 3;
const FMT_EXTENSIBLE = 0xfffe;

export function decodeWav(bytes) {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const tag = (o) => String.fromCharCode(buf[o], buf[o + 1], buf[o + 2], buf[o + 3]);
  if (buf.length < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('not a RIFF/WAVE file');

  let fmt = null;
  let dataStart = -1;
  let dataLen = 0;
  let o = 12;
  while (o + 8 <= buf.length) {
    const id = tag(o);
    let size = dv.getUint32(o + 4, true);
    const body = o + 8;
    if (id === 'fmt ') {
      let format = dv.getUint16(body, true);
      const bits = dv.getUint16(body + 14, true);
      if (format === FMT_EXTENSIBLE && size >= 26) format = dv.getUint16(body + 24, true);
      fmt = { format, channels: dv.getUint16(body + 2, true), sampleRate: dv.getUint32(body + 4, true), bits };
    } else if (id === 'data') {
      dataStart = body;
      // Streaming writers leave 0 or 0xFFFFFFFF; clamp to the file.
      if (size === 0 || body + size > buf.length) size = buf.length - body;
      dataLen = size;
      break;
    }
    o = body + size + (size & 1);
  }
  if (!fmt) throw new Error('WAV has no fmt chunk');
  if (dataStart < 0) throw new Error('WAV has no data chunk');
  const { format, channels, sampleRate, bits } = fmt;
  if (format !== FMT_PCM && format !== FMT_FLOAT) throw new Error(`unsupported WAV format tag ${format}`);

  const bytesPer = bits / 8;
  const frames = Math.floor(dataLen / (bytesPer * channels));
  const out = Array.from({ length: channels }, () => new Float32Array(frames));
  for (let n = 0; n < frames; n++) {
    for (let c = 0; c < channels; c++) {
      const p = dataStart + (n * channels + c) * bytesPer;
      let v;
      if (format === FMT_FLOAT) {
        if (bits === 32) v = dv.getFloat32(p, true);
        else if (bits === 64) v = dv.getFloat64(p, true);
        else throw new Error(`unsupported float width ${bits}`);
      } else if (bits === 8) v = (buf[p] - 128) / 128;
      else if (bits === 16) v = dv.getInt16(p, true) / 32768;
      else if (bits === 24) {
        let i = buf[p] | (buf[p + 1] << 8) | (buf[p + 2] << 16);
        if (i & 0x800000) i |= ~0xffffff;
        v = i / 8388608;
      } else if (bits === 32) v = dv.getInt32(p, true) / 2147483648;
      else throw new Error(`unsupported PCM width ${bits}`);
      out[c][n] = v;
    }
  }
  return { sampleRate, channels: out };
}

/** encodeWav({ sampleRate, channels: [Float32Array...] }, { bits: 16 | 24 | 32, float?: boolean }) */
export function encodeWav({ sampleRate, channels }, { bits = 16, float = false } = {}) {
  if (float && bits !== 32) throw new Error('float WAV is 32-bit only');
  const nch = channels.length;
  const frames = channels[0].length;
  const bytesPer = bits / 8;
  const dataLen = frames * nch * bytesPer;
  const out = new Uint8Array(44 + dataLen);
  const dv = new DataView(out.buffer);
  const put = (o, s) => [...s].forEach((ch, i) => (out[o + i] = ch.charCodeAt(0)));
  put(0, 'RIFF');
  dv.setUint32(4, 36 + dataLen, true);
  put(8, 'WAVE');
  put(12, 'fmt ');
  dv.setUint32(16, 16, true);
  dv.setUint16(20, float ? FMT_FLOAT : FMT_PCM, true);
  dv.setUint16(22, nch, true);
  dv.setUint32(24, sampleRate, true);
  dv.setUint32(28, sampleRate * nch * bytesPer, true);
  dv.setUint16(32, nch * bytesPer, true);
  dv.setUint16(34, bits, true);
  put(36, 'data');
  dv.setUint32(40, dataLen, true);
  for (let n = 0; n < frames; n++) {
    for (let c = 0; c < nch; c++) {
      const p = 44 + (n * nch + c) * bytesPer;
      const v = channels[c][n];
      // Scale by 2^(bits-1), matching decode, and clamp to the integer range.
      const q = (bitsN) => Math.max(-(2 ** (bitsN - 1)), Math.min(2 ** (bitsN - 1) - 1, Math.round(v * 2 ** (bitsN - 1))));
      if (float) dv.setFloat32(p, v, true);
      else if (bits === 16) dv.setInt16(p, q(16), true);
      else if (bits === 24) {
        const i = q(24);
        out[p] = i & 0xff;
        out[p + 1] = (i >> 8) & 0xff;
        out[p + 2] = (i >> 16) & 0xff;
      } else if (bits === 32) dv.setInt32(p, q(32), true);
      else throw new Error(`unsupported PCM width ${bits}`);
    }
  }
  return out;
}
