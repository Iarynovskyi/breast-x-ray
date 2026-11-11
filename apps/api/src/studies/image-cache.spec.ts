import { ImageCache } from './image-cache';

describe('ImageCache', () => {
  it('витісняє найдавніше використані записи понад ліміт байтів', () => {
    const c = new ImageCache(10);
    c.set('a', Buffer.alloc(4));
    c.set('b', Buffer.alloc(4));
    c.get('a'); // a — свіжіший за b
    c.set('c', Buffer.alloc(4));
    expect(c.get('b')).toBeUndefined();
    expect(c.get('a')).toBeDefined();
    expect(c.get('c')).toBeDefined();
    expect(c.size.bytes).toBe(8);
  });

  it('не кешує запис, більший за ліміт', () => {
    const c = new ImageCache(3);
    c.set('a', Buffer.alloc(4));
    expect(c.size.items).toBe(0);
  });

  it('getOrCreate рахує PNG один раз для одночасних запитів', async () => {
    const c = new ImageCache(100);
    let calls = 0;
    const make = async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 10));
      return Buffer.from('png');
    };
    const [x, y] = await Promise.all([c.getOrCreate('k', make), c.getOrCreate('k', make)]);
    expect(calls).toBe(1);
    expect(x.etag).toBe(y.etag);
    await c.getOrCreate('k', make);
    expect(calls).toBe(1);
  });
});
