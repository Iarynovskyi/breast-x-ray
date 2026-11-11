import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';

import { APP_CONFIG, type AppConfig } from '../config/config';

/** redis://[:пароль@]хост:порт[/db] -> параметри ioredis. */
export function redisOptions(url: string) {
  const u = new URL(url);
  return {
    host: u.hostname,
    port: Number(u.port || 6379),
    password: u.password ? decodeURIComponent(u.password) : undefined,
    db: u.pathname.length > 1 ? Number(u.pathname.slice(1)) : 0,
  };
}

/** Спільне з'єднання Redis для сесій і лічильників входу (черга BullMQ має власні з'єднання). */
@Injectable()
export class RedisService extends Redis implements OnModuleDestroy {
  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    super({ ...redisOptions(config.REDIS_URL), lazyConnect: false, maxRetriesPerRequest: 3 });
  }

  onModuleDestroy(): void {
    this.disconnect();
  }
}
