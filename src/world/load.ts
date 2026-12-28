import type { CityData } from '../core/types.ts';

const KLW1_MAGIC = 'KLW1';

// Decompresses gzip bytes using the native Web Streams DecompressionStream API.
// Works in modern browsers, Web Workers, and Node 18+ (Vitest).
export async function gunzipBytes(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('DecompressionStream("gzip") is required but unavailable in this runtime.');
  }

  // Copy into a fresh ArrayBuffer-backed view so strict TS accepts the BufferSource.
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);

  const ds = new DecompressionStream('gzip');
  const writer = ds.writable.getWriter();
  const writePromise = writer.write(copy).then(() => writer.close());

  const reader = ds.readable.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value && value.byteLength > 0) {
      parts.push(value);
      total += value.byteLength;
    }
  }
  await writePromise;

  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

// Fetches and decompresses the global city metadata binary (/world/city.bin).
export async function loadCity(url = '/world/city.bin'): Promise<CityData> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to load city data from ${url}: HTTP ${res.status}`);
  }
  const gz = new Uint8Array(await res.arrayBuffer());
  const raw = await gunzipBytes(gz);
  const text = new TextDecoder().decode(raw);
  return JSON.parse(text) as CityData;
}

// Small FIFO byte queue so arbitrary ReadableStream chunk boundaries parse in O(n).
class ByteQueue {
  private readonly chunks: Uint8Array[] = [];
  private headOffset = 0;
  private availableBytes = 0;

  get available(): number {
    return this.availableBytes;
  }

  push(chunk: Uint8Array): void {
    if (chunk.byteLength === 0) return;
    this.chunks.push(chunk);
    this.availableBytes += chunk.byteLength;
  }

  take(count: number): Uint8Array {
    if (count > this.availableBytes) {
      throw new Error(`Truncated KLW1 stream: needed ${count} bytes, got ${this.availableBytes}.`);
    }
    const out = new Uint8Array(count);
    let written = 0;

    while (written < count) {
      const head = this.chunks[0];
      const remaining = head.byteLength - this.headOffset;
      const takeLen = Math.min(remaining, count - written);
      out.set(head.subarray(this.headOffset, this.headOffset + takeLen), written);
      written += takeLen;
      this.headOffset += takeLen;
      this.availableBytes -= takeLen;
      if (this.headOffset >= head.byteLength) {
        this.chunks.shift();
        this.headOffset = 0;
      }
    }
    return out;
  }
}

// Streams a KLW1 container: "KLW1" + uint32 LE headerLen + JSON index + gzipped chunk records.
export async function readChunks(
  stream: ReadableStream<Uint8Array>,
  onIndex: (index: Array<[string, number]>) => void,
  onRecord: (key: string, gzBytes: Uint8Array) => void,
): Promise<void> {
  const reader = stream.getReader();
  const queue = new ByteQueue();
  const decoder = new TextDecoder();

  let eof = false;
  async function ensure(needed: number): Promise<void> {
    while (queue.available < needed) {
      if (eof) {
        throw new Error(`Truncated KLW1 stream: expected ${needed} bytes, got ${queue.available}.`);
      }
      const { value, done } = await reader.read();
      if (done) {
        eof = true;
      } else if (value) {
        queue.push(value);
      }
    }
  }

  try {
    await ensure(8);
    const prefix = queue.take(8);
    const magic = String.fromCharCode(prefix[0], prefix[1], prefix[2], prefix[3]);
    if (magic !== KLW1_MAGIC) {
      throw new Error(`Invalid KLW1 magic header: expected "${KLW1_MAGIC}", got "${magic}".`);
    }
    const headerLen = new DataView(prefix.buffer, prefix.byteOffset, prefix.byteLength).getUint32(4, true);

    await ensure(headerLen);
    const headerBytes = queue.take(headerLen);
    const index = JSON.parse(decoder.decode(headerBytes)) as Array<[string, number]>;
    if (!Array.isArray(index)) {
      throw new Error('Invalid KLW1 index: expected an array of [key, byteLength] tuples.');
    }
    onIndex(index);

    for (const entry of index) {
      const [key, byteLen] = entry;
      if (typeof key !== 'string' || !Number.isInteger(byteLen) || byteLen < 0) {
        throw new Error(`Invalid KLW1 record descriptor: ${JSON.stringify(entry)}`);
      }
      await ensure(byteLen);
      // take() returns an isolated ArrayBuffer-backed Uint8Array safe for Worker transfer.
      const payload = queue.take(byteLen);
      onRecord(key, payload);
    }
  } finally {
    reader.releaseLock();
  }
}
