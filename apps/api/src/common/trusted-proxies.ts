import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

import { Logger } from '@nestjs/common';

/**
 * Від кого api приймає X-Forwarded-For / X-Forwarded-Proto (Express «trust proxy»).
 *
 * Лише від власних проксі: loopback (розробка, тести) і контейнери nginx мережі compose (`web`, `viewer` —
 * TRUST_PROXY_HOSTS, їхні IP читаються з DNS docker і оновлюються кожні 30 с, бо після перезапуску контейнер може
 * отримати іншу адресу). Раніше довірялися всі приватні мережі (uniquelocal), тож будь-який комп'ютер лікарні міг
 * підставити собі чужу IP. nginx перезаписує X-Forwarded-For адресою з'єднання (apps/web/nginx/locations.conf).
 */
export class TrustedProxies {
  private static readonly log = new Logger('TrustedProxies');
  private fixed = new BlockList();
  private hostIps = new Set<string>();
  private timer: NodeJS.Timeout | null = null;

  /** spec — «loopback», IP або CIDR через кому (TRUST_PROXY); hosts — імена DNS (TRUST_PROXY_HOSTS). */
  constructor(
    spec: string,
    private readonly hosts: string[],
  ) {
    for (const raw of spec
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean)) {
      if (raw === 'loopback') {
        this.fixed.addSubnet('127.0.0.0', 8, 'ipv4');
        this.fixed.addAddress('::1', 'ipv6');
        continue;
      }
      const [addr, bits] = raw.split('/');
      const v = isIP(addr);
      if (!v) throw new Error(`TRUST_PROXY: не IP / CIDR: «${raw}»`);
      const type = v === 4 ? 'ipv4' : 'ipv6';
      if (bits === undefined) this.fixed.addAddress(addr, type);
      else this.fixed.addSubnet(addr, Number(bits), type);
    }
  }

  /** Для express.set('trust proxy', …): чи довіряти адресі (безпосереднього співрозмовника або проксі в ланцюжку). */
  readonly trust = (addr: string): boolean => {
    const a = normalize(addr);
    const v = isIP(a);
    if (!v) return false;
    return this.hostIps.has(a) || this.fixed.check(a, v === 4 ? 'ipv4' : 'ipv6');
  };

  /** IP імен із TRUST_PROXY_HOSTS (ім'я, що не резолвиться, — пропускається: сервіс ще не запущено). */
  async refresh(): Promise<void> {
    const next = new Set<string>();
    for (const h of this.hosts) {
      try {
        for (const r of await lookup(h, { all: true })) next.add(normalize(r.address));
      } catch {
        /* контейнера ще немає — спробуємо при наступному оновленні */
      }
    }
    const before = [...this.hostIps].sort().join(',');
    this.hostIps = next;
    const after = [...next].sort().join(',');
    if (after !== before)
      TrustedProxies.log.log(`Довірені проксі ${this.hosts.join(', ')}: ${after || 'немає'}`);
  }

  /** Перше оновлення й далі кожні intervalMs (таймер не тримає процес). */
  async start(intervalMs = 30_000): Promise<void> {
    if (!this.hosts.length) return;
    await this.refresh();
    this.timer = setInterval(() => void this.refresh(), intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

/** «::ffff:172.18.0.5» -> «172.18.0.5». */
function normalize(addr: string): string {
  return addr.startsWith('::ffff:') && isIP(addr.slice(7)) === 4 ? addr.slice(7) : addr;
}
