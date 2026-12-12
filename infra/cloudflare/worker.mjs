import { DurableObject } from 'cloudflare:workers';

/*
 * Édition de test Cloudflare (ADR-088) : toutes les requêtes vont à UNE instance du conteneur
 * (site Next.js sur le port 3000, qui relaie lui-même /api vers l'API). Le conteneur démarre à
 * la première requête et s'arrête après IDLE_MS sans trafic (rien n'est facturé à l'arrêt).
 */

// ── Constantes ──
const PORT = 3000;
const IDLE_MS = 20 * 60_000;
const READY_TIMEOUT_MS = 150_000;
const HEALTH_URL = 'http://container/api/health/live';

/** Variables transmises au conteneur : les chaînes de l'environnement (vars + secrets), sans les liaisons */
const containerEnv = (env) =>
  Object.fromEntries(Object.entries(env).filter(([, value]) => typeof value === 'string'));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class GhrTest extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ready = null;
  }

  /** Démarre le conteneur si besoin, puis attend que le site ET l'API répondent */
  async start() {
    const container = this.ctx.container;
    if (!container.running) {
      container.start({ enableInternet: true, env: containerEnv(this.env) });
      this.ctx.waitUntil(
        container
          .monitor()
          .catch((error) => console.error('Conteneur arrêté :', error))
          .finally(() => {
            this.ready = null;
          }),
      );
    }
    await container.setInactivityTimeout(IDLE_MS).catch(() => undefined);
    const port = container.getTcpPort(PORT);
    const deadline = Date.now() + READY_TIMEOUT_MS;
    while (Date.now() < deadline) {
      try {
        const res = await port.fetch(HEALTH_URL);
        if (res.ok) return;
      } catch {
        // Port pas encore ouvert : le conteneur démarre
      }
      await sleep(1_000);
    }
    throw new Error('Application non prête dans le délai');
  }

  async fetch(request) {
    // Arrêt après IDLE_MS sans requête (repoussé à chaque requête)
    await this.ctx.storage.setAlarm(Date.now() + IDLE_MS);
    this.ready ??= this.start().catch((error) => {
      this.ready = null;
      throw error;
    });
    try {
      await this.ready;
    } catch (error) {
      console.error(error);
      return new Response('Démarrage de l’application en cours : réessayez dans une minute.', {
        status: 503,
        headers: { 'retry-after': '30', 'content-type': 'text/plain; charset=utf-8' },
      });
    }
    return this.ctx.container.getTcpPort(PORT).fetch(request);
  }

  async alarm() {
    if (this.ctx.container.running) await this.ctx.container.destroy();
    this.ready = null;
  }
}

export default {
  async fetch(request, env) {
    return env.GHR.get(env.GHR.idFromName('main')).fetch(request);
  },
};
