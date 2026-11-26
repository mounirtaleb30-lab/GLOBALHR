import { createServer, type Server } from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { redisPing } from './redis-ping.js';

/** Faux serveur Redis : vérifie AUTH (si mot de passe attendu) puis répond à PING */
function fakeRedis(expectedPassword: string | null): Promise<{ server: Server; port: number }> {
  return new Promise((resolve) => {
    const server = createServer((socket) => {
      let buffer = '';
      socket.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        if (expectedPassword !== null && buffer.includes('AUTH')) {
          if (!buffer.includes(expectedPassword)) socket.write('-WRONGPASS invalid password\r\n');
        }
        if (
          buffer.includes('PING') &&
          (expectedPassword === null || buffer.includes(expectedPassword))
        )
          socket.write('+PONG\r\n');
      });
    });
    server.listen(0, '127.0.0.1', () =>
      resolve({ server, port: (server.address() as AddressInfo).port }),
    );
  });
}

describe('redisPing (readiness probe)', () => {
  let server: Server | null = null;
  afterEach(() => server?.close());

  it('answers for a plain redis:// server, with or without password', async () => {
    const plain = await fakeRedis(null);
    server = plain.server;
    await expect(redisPing(`redis://127.0.0.1:${plain.port}`)).resolves.toBeUndefined();
    plain.server.close();

    const auth = await fakeRedis('s3cret-pw');
    server = auth.server;
    const good = `redis://default:s3cret-pw@127.0.0.1:${auth.port}`; // valeur factice, ghr-allow-secret
    const bad = `redis://default:wrong@127.0.0.1:${auth.port}`; // valeur factice, ghr-allow-secret
    await expect(redisPing(good)).resolves.toBeUndefined();
    await expect(redisPing(bad)).rejects.toThrow();
  });

  it('negotiates TLS for rediss:// (a plain server cannot complete the handshake)', async () => {
    const plain = await fakeRedis(null);
    server = plain.server;
    // Auparavant : rejet immédiat « TLS Redis health check not supported yet »
    const error = await redisPing(`rediss://127.0.0.1:${plain.port}`, 1500).catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).not.toMatch(/not supported/);
  });
});
