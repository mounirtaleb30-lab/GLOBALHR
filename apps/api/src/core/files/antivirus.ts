import { Socket } from 'node:net';
import { ErrorCode } from '@ghr/contracts';
import { DomainError } from '../errors/domain-error.js';

export class FileInfectedError extends DomainError {
  constructor(readonly signature: string) {
    super(ErrorCode.FILE_INFECTED, 422, 'The file was rejected by the antivirus.');
  }
}

export class AntivirusUnavailableError extends DomainError {
  constructor() {
    super(
      ErrorCode.SERVICE_UNAVAILABLE,
      503,
      'The antivirus is unavailable: the file cannot be accepted for now.',
    );
  }
}

export interface AntivirusOptions {
  mode: 'clamav' | 'disabled';
  host: string;
  port: number;
  timeoutMs: number;
}

const CHUNK = 64 * 1024;

/**
 * Analyse antivirus par clamd (protocole INSTREAM sur TCP, docs/03) AVANT toute écriture :
 * un fichier infecté n'est jamais stocké. Échec fermé : clamd injoignable ⇒ dépôt refusé.
 * Mode `disabled` (refusé en production) : fichiers marqués « non analysé ».
 */
export class AntivirusScanner {
  constructor(private readonly options: AntivirusOptions) {}

  get enabled(): boolean {
    return this.options.mode === 'clamav';
  }

  private exchange(write: (socket: Socket) => void): Promise<string> {
    return new Promise((resolve, reject) => {
      const socket = new Socket();
      const chunks: Buffer[] = [];
      let settled = false;
      const done = (error: Error | null, reply?: string) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        if (error) reject(error);
        else resolve(reply ?? '');
      };
      socket.setTimeout(this.options.timeoutMs, () => done(new Error('clamd timeout')));
      socket.on('error', (e) => done(e));
      socket.on('data', (data) => {
        chunks.push(data);
        const text = Buffer.concat(chunks).toString('utf8');
        if (text.includes('\0')) done(null, text.slice(0, text.indexOf('\0')));
      });
      socket.on('end', () =>
        done(null, Buffer.concat(chunks).toString('utf8').replace(/\0+$/, '')),
      );
      socket.connect(this.options.port, this.options.host, () => write(socket));
    });
  }

  /** Disponibilité de clamd (PING → PONG) */
  async ping(): Promise<boolean> {
    if (!this.enabled) return false;
    try {
      return (await this.exchange((s) => s.write('zPING\0'))).trim() === 'PONG';
    } catch {
      return false;
    }
  }

  async scan(bytes: Buffer): Promise<'CLEAN' | 'NOT_SCANNED'> {
    if (!this.enabled) return 'NOT_SCANNED';
    let reply: string;
    try {
      reply = await this.exchange((socket) => {
        socket.write('zINSTREAM\0');
        for (let offset = 0; offset < bytes.length; offset += CHUNK) {
          const chunk = bytes.subarray(offset, offset + CHUNK);
          const size = Buffer.alloc(4);
          size.writeUInt32BE(chunk.length);
          socket.write(size);
          socket.write(chunk);
        }
        socket.write(Buffer.alloc(4));
      });
    } catch {
      throw new AntivirusUnavailableError();
    }
    const result = reply.replace(/^stream:\s*/, '').trim();
    if (result === 'OK') return 'CLEAN';
    const found = /^(.*) FOUND$/.exec(result);
    if (found) throw new FileInfectedError(found[1]!.trim());
    // ERROR (taille maximale de clamd dépassée…) : jamais accepté sans analyse
    throw new AntivirusUnavailableError();
  }
}
