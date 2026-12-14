import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { join } from 'node:path';
import tls from 'node:tls';

function pemCerts(file) {
  if (!file || !existsSync(file)) return [];
  return (
    readFileSync(file, 'utf8').match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? []
  );
}

export function mkcertCaRoot() {
  const r = spawnSync('mkcert', ['-CAROOT'], { encoding: 'utf8' });
  const dir = r.status === 0 ? r.stdout.trim() : '';
  return dir && existsSync(join(dir, 'rootCA.pem')) ? dir : null;
}

export function webTarget(root, env) {
  const port = env.WEB_PORT || 8080;
  const crt = join(root, 'infra', 'tls', 'server.crt');
  if (!existsSync(crt)) return { base: `http://localhost:${port}`, tls: false, ca: undefined, caSources: [] };
  const caSources = [crt];
  const ca = [...pemCerts(crt)];
  if (process.env.NODE_EXTRA_CA_CERTS) {
    caSources.push(process.env.NODE_EXTRA_CA_CERTS);
    ca.push(...pemCerts(process.env.NODE_EXTRA_CA_CERTS));
  }
  const caroot = mkcertCaRoot();
  if (caroot) {
    caSources.push(join(caroot, 'rootCA.pem'));
    ca.push(...pemCerts(join(caroot, 'rootCA.pem')));
  }
  ca.push(...tls.rootCertificates);
  return { base: `https://localhost:${port}`, tls: true, ca, caSources };
}

export function request(target, path, { method = 'GET', headers = {}, body, timeoutMs = 10_000 } = {}) {
  const url = new URL(path, target.base);
  const lib = url.protocol === 'https:' ? https : http;
  const payload = body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = lib.request(
      url,
      {
        method,
        headers: {
          ...(payload !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...headers,
        },
        ca: target.ca,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          const sc = res.headers['set-cookie'];
          resolve({
            status: res.statusCode ?? 0,
            ok: (res.statusCode ?? 0) >= 200 && (res.statusCode ?? 0) < 300,
            setCookies: Array.isArray(sc) ? sc : sc ? [sc] : [],
            location: res.headers.location ?? null,
            text: async () => text,
            json: async () => JSON.parse(text),
          });
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error(`тайм-аут ${timeoutMs} мс`)));
    req.on('error', reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

export function describeError(target, e) {
  const code = e?.code ?? '';
  if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_TLS/.test(code)) {
    return (
      `сертифікат ${target.base} не перевірено (${code}). Довірені: ${target.caSources.join(', ')}. ` +
      'Сертифікат має містити localhost (infra/tls/README.md, розд. 1); якщо його випущено mkcert на іншому ' +
      "комп'ютері, задайте NODE_EXTRA_CA_CERTS=<шлях до rootCA.pem>."
    );
  }
  if (code === 'ECONNREFUSED') return `${target.base} не відповідає (web не запущено?)`;
  return e?.message ?? String(e);
}
