import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { test } from 'node:test';

import { busyMessage, busyPorts, portFree, resolvePorts } from './ports.mjs';

test('порти з .env і змінних середовища (змінна середовища має перевагу)', () => {
  const ports = resolvePorts({ POSTGRES_PORT: '5433', WEB_BIND: '0.0.0.0' }, { POSTGRES_PORT: '55432' });
  const pg = ports.find((p) => p.name === 'POSTGRES_PORT');
  assert.equal(pg.port, 55432);
  assert.equal(ports.find((p) => p.name === 'WEB_PORT').bind, '0.0.0.0');
  assert.equal(ports.find((p) => p.name === 'REDIS_PORT').port, 6379);
});

test('зайнятий порт знаходиться; порти самого стеку пропускаються', async () => {
  const srv = createServer();
  await new Promise((r) => srv.listen({ port: 0, host: '127.0.0.1' }, r));
  const port = srv.address().port;
  try {
    assert.equal(await portFree(port, '127.0.0.1'), false);
    const ports = [{ name: 'POSTGRES_PORT', port, bind: '127.0.0.1', what: 'PostgreSQL' }];
    assert.deepEqual(
      (await busyPorts(ports)).map((p) => p.port),
      [port],
    );
    assert.deepEqual(await busyPorts(ports, new Set([port])), []);
  } finally {
    srv.close();
  }
  assert.equal(await portFree(port, '127.0.0.1'), true);
});

test('повідомлення: хто тримає порт і як обійти', () => {
  const m = busyMessage({ name: 'POSTGRES_PORT', port: 5432, what: 'PostgreSQL' }, ['shop_db']);
  assert.match(m, /Порт 5432 \(PostgreSQL, POSTGRES_PORT\) зайнятий: його тримає контейнер Docker shop_db/);
  assert.match(m, /POSTGRES_PORT=55432 pnpm demo/);
});
