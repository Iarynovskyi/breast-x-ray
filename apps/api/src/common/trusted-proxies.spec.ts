import { TrustedProxies } from './trusted-proxies';

describe('TrustedProxies — кому довіряти X-Forwarded-For', () => {
  it('loopback і явні IP / CIDR; приватні мережі цілком — ні', () => {
    const t = new TrustedProxies('loopback, 10.9.0.0/24, 192.0.2.7', []);
    expect(t.trust('127.0.0.1')).toBe(true);
    expect(t.trust('::1')).toBe(true);
    expect(t.trust('::ffff:127.0.0.1')).toBe(true);
    expect(t.trust('10.9.0.200')).toBe(true);
    expect(t.trust('192.0.2.7')).toBe(true);
    // раніше (uniquelocal) довірялися — тепер ні: клієнт мережі лікарні не може підставити собі IP
    expect(t.trust('172.18.0.1')).toBe(false);
    expect(t.trust('192.168.1.50')).toBe(false);
    expect(t.trust('10.0.0.1')).toBe(false);
    expect(t.trust('не-ip')).toBe(false);
  });

  it('імена з DNS (контейнери compose) — після оновлення; ім’я, що не резолвиться, пропускається', async () => {
    const t = new TrustedProxies('', ['localhost', 'mediscan-no-such-host.invalid']);
    expect(t.trust('127.0.0.1')).toBe(false);
    await t.start(60_000);
    expect(t.trust('127.0.0.1') || t.trust('::1')).toBe(true);
    t.stop();
  });

  it('некоректний TRUST_PROXY — помилка при старті', () => {
    expect(() => new TrustedProxies('uniquelocal', [])).toThrow(/TRUST_PROXY/);
  });
});
