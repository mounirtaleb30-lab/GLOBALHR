import { connect } from 'node:net';

/**
 * Vérifie qu'un serveur Redis répond à PING (protocole RESP), sans dépendance.
 * Utilisé uniquement par le contrôle de disponibilité. Gère l'authentification
 * par mot de passe présente dans l'URL (redis://:motdepasse@hote:port).
 */
export function redisPing(url: string, timeoutMs = 1000): Promise<void> {
  const target = new URL(url);
  if (target.protocol === 'rediss:') {
    return Promise.reject(new Error('TLS Redis health check not supported yet'));
  }
  const password = decodeURIComponent(target.password);
  const username = decodeURIComponent(target.username);

  return new Promise((resolve, reject) => {
    const socket = connect({ host: target.hostname, port: Number(target.port || 6379) });
    let buffer = '';
    const done = (error?: Error) => {
      socket.destroy();
      if (error) reject(error);
      else resolve();
    };
    socket.setTimeout(timeoutMs, () => done(new Error('Redis ping timeout')));
    socket.on('error', (error) => done(error));
    socket.on('connect', () => {
      if (password) {
        const auth = username ? ['AUTH', username, password] : ['AUTH', password];
        socket.write(
          `*${auth.length}\r\n${auth.map((a) => `$${Buffer.byteLength(a)}\r\n${a}\r\n`).join('')}`,
        );
      }
      socket.write('*1\r\n$4\r\nPING\r\n');
    });
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      if (buffer.includes('+PONG')) done();
      else if (buffer.startsWith('-') || buffer.includes('\r\n-'))
        done(new Error('Redis returned an error'));
    });
  });
}
