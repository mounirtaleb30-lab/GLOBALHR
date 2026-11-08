/**
 * Doublures RÉSEAU des services de fichiers (ADR-055), pour des tests autonomes :
 * - un serveur compatible S3 minimal (adressage par chemin : compartiments et objets) ;
 * - un clamd minimal (PING, INSTREAM) qui détecte la signature de test EICAR.
 * Le code de production les appelle par ses vrais clients (SDK S3, socket clamd).
 */
import { type Server, createServer as createHttpServer } from 'node:http';
import { type AddressInfo, createServer as createTcpServer } from 'node:net';

/**
 * Chaîne de test antivirus standard (EICAR), reconnue par tous les antivirus. Assemblée à
 * l'exécution : écrite d'un seul tenant dans ce fichier, elle le ferait mettre en quarantaine
 * par l'antivirus du poste.
 */
export const EICAR = [
  'X5O!P%@AP[4\\PZX54(P^)7CC)7}$',
  'EICAR-STANDARD-ANTIVIRUS',
  '-TEST-FILE!$H+H*',
].join('');

export interface FakeS3 {
  endpoint: string;
  /** Objets stockés par clé `bucket/key` (contenu tel que reçu : chiffré) */
  objects: Map<string, Buffer>;
  /** Simule une panne du stockage */
  failing: boolean;
  close(): Promise<void>;
}

export async function startFakeS3(port = 0): Promise<FakeS3> {
  const buckets = new Set<string>();
  const objects = new Map<string, Buffer>();
  const state = { failing: false };
  const server: Server = createHttpServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      if (state.failing) {
        res.writeHead(503).end();
        return;
      }
      const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname).slice(1);
      const [bucket, ...rest] = path.split('/');
      const key = rest.join('/');
      const id = `${bucket}/${key}`;
      const notFound = (code: string) =>
        res
          .writeHead(404, { 'Content-Type': 'application/xml' })
          .end(`<?xml version="1.0"?><Error><Code>${code}</Code></Error>`);
      if (!key) {
        if (req.method === 'HEAD') {
          res.writeHead(buckets.has(bucket!) ? 200 : 404).end();
        } else if (req.method === 'PUT') {
          buckets.add(bucket!);
          res.writeHead(200).end();
        } else res.writeHead(405).end();
        return;
      }
      if (!buckets.has(bucket!)) return notFound('NoSuchBucket');
      if (req.method === 'PUT') {
        objects.set(id, Buffer.concat(chunks));
        res.writeHead(200, { ETag: '"fake"' }).end();
      } else if (req.method === 'GET') {
        const body = objects.get(id);
        if (!body) return notFound('NoSuchKey');
        res
          .writeHead(200, {
            'Content-Type': 'application/octet-stream',
            'Content-Length': body.length,
          })
          .end(body);
      } else if (req.method === 'DELETE') {
        objects.delete(id);
        res.writeHead(204).end();
      } else res.writeHead(405).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  const bound = (server.address() as AddressInfo).port;
  return {
    endpoint: `http://127.0.0.1:${bound}`,
    objects,
    get failing() {
      return state.failing;
    },
    set failing(v: boolean) {
      state.failing = v;
    },
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

export interface FakeClamd {
  port: number;
  /** Nombre de flux analysés */
  scans: number;
  close(): Promise<void>;
}

/** clamd minimal : `zPING` → PONG ; `zINSTREAM` → OK, ou FOUND si le flux contient EICAR */
export async function startFakeClamd(port = 0): Promise<FakeClamd> {
  const stats = { scans: 0 };
  const server = createTcpServer((socket) => {
    let buffer = Buffer.alloc(0);
    let command: string | null = null;
    const received: Buffer[] = [];
    socket.on('data', (data: Buffer) => {
      buffer = Buffer.concat([buffer, data]);
      if (command === null) {
        const end = buffer.indexOf(0);
        if (end < 0) return;
        command = buffer.subarray(0, end).toString();
        buffer = buffer.subarray(end + 1);
        if (command === 'zPING') {
          socket.end('PONG\0');
          return;
        }
      }
      if (command !== 'zINSTREAM') return;
      while (buffer.length >= 4) {
        const size = buffer.readUInt32BE(0);
        if (size === 0) {
          stats.scans++;
          const content = Buffer.concat(received).toString('latin1');
          socket.end(
            content.includes(EICAR) ? 'stream: Eicar-Test-Signature FOUND\0' : 'stream: OK\0',
          );
          return;
        }
        if (buffer.length < 4 + size) return;
        received.push(buffer.subarray(4, 4 + size));
        buffer = buffer.subarray(4 + size);
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  return {
    port: (server.address() as AddressInfo).port,
    get scans() {
      return stats.scans;
    },
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

/** Fichiers de test valides, construits en mémoire */
export function samplePdf(extra = ''): Buffer {
  return Buffer.from(
    `%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R ${extra}>> endobj\n` +
      '2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n',
    'latin1',
  );
}
