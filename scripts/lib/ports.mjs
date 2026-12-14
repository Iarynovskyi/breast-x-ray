import { createServer } from 'node:net';

export const COMPOSE_PORTS = [
  { name: 'POSTGRES_PORT', port: 5432, bind: '127.0.0.1', what: 'PostgreSQL' },
  { name: 'REDIS_PORT', port: 6379, bind: '127.0.0.1', what: 'Redis' },
  { name: 'API_PORT', port: 3000, bind: '127.0.0.1', what: 'api' },
  { name: 'INFERENCE_PORT', port: 8001, bind: '127.0.0.1', what: 'сервіс моделі' },
  { name: 'ORTHANC_HTTP_PORT', port: 8042, bind: '127.0.0.1', what: 'Orthanc REST' },
  { name: 'DICOM_PORT', port: 4242, bindVar: 'DICOM_BIND', bind: '0.0.0.0', what: 'DICOM (Orthanc)' },
  { name: 'VIEWER_PORT', port: 8043, bindVar: 'VIEWER_BIND', bind: '127.0.0.1', what: 'OHIF' },
  { name: 'WEB_PORT', port: 8080, bindVar: 'WEB_BIND', bind: '127.0.0.1', what: 'web' },
];

export function resolvePorts(env = {}, processEnv = {}) {
  const get = (k) => processEnv[k] || env[k];
  return COMPOSE_PORTS.map((p) => ({
    ...p,
    port: Number(get(p.name)) || p.port,
    bind: (p.bindVar && get(p.bindVar)) || p.bind,
  }));
}

export function portFree(port, host) {
  return new Promise((resolve) => {
    const srv = createServer();
    srv.once('error', () => resolve(false));
    srv.listen({ port, host, exclusive: true }, () => srv.close(() => resolve(true)));
  });
}

export async function busyPorts(ports, own = new Set()) {
  const busy = [];
  for (const p of ports) {
    if (own.has(p.port)) continue;
    if (!(await portFree(p.port, p.bind))) busy.push(p);
  }
  return busy;
}

export function busyMessage(p, holders = []) {
  const who = holders.length ? `контейнер Docker ${holders.join(', ')}` : 'інша програма';
  const alt = p.port + 50000 <= 65535 ? p.port + 50000 : p.port + 1;
  return (
    `Порт ${p.port} (${p.what}, ${p.name}) зайнятий: його тримає ${who}.\n` +
    `  Зупиніть її (наприклад, docker stop <ім'я> або інший локальний ${p.what}) або задайте інший порт:\n` +
    `  у .env: ${p.name}=${alt}, або лише для цього запуску: ${p.name}=${alt} pnpm demo`
  );
}
