import { createHash } from 'node:crypto';

export interface CachedImage {
  body: Buffer;
  etag: string;
}

/**
 * LRU-кеш PNG у пам'яті, обмежений за байтами. На диск нічого не пишеться: знімки зберігаються лише в Orthanc.
 * Після рестарту кеш порожній — PNG перераховуються сервісом моделі (render ~0.1 с, маска ~0.5 с).
 */
export class ImageCache {
  private readonly items = new Map<string, CachedImage>();
  private bytes = 0;

  constructor(private readonly maxBytes: number) {}

  get(key: string): CachedImage | undefined {
    const hit = this.items.get(key);
    if (hit) {
      this.items.delete(key);
      this.items.set(key, hit); // свіжий — у кінець
    }
    return hit;
  }

  set(key: string, body: Buffer): CachedImage {
    const value = { body, etag: `"${createHash('sha1').update(body).digest('hex').slice(0, 16)}"` };
    if (body.length > this.maxBytes) return value;
    const old = this.items.get(key);
    if (old) {
      this.bytes -= old.body.length;
      this.items.delete(key);
    }
    this.items.set(key, value);
    this.bytes += body.length;
    for (const [k, v] of this.items) {
      if (this.bytes <= this.maxBytes) break;
      this.items.delete(k);
      this.bytes -= v.body.length;
    }
    return value;
  }

  /** Спільний виклик для однакових ключів, поки PNG рахується (щоб 2 запити не рахували його двічі). */
  private readonly pending = new Map<string, Promise<CachedImage>>();

  async getOrCreate(key: string, make: () => Promise<Buffer>): Promise<CachedImage> {
    const hit = this.get(key);
    if (hit) return hit;
    const running = this.pending.get(key);
    if (running) return running;
    const p = make()
      .then((body) => this.set(key, body))
      .finally(() => this.pending.delete(key));
    this.pending.set(key, p);
    return p;
  }

  get size(): { items: number; bytes: number } {
    return { items: this.items.size, bytes: this.bytes };
  }
}
