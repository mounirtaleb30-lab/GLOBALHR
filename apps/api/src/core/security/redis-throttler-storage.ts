import type { ThrottlerStorage } from '@nestjs/throttler';
import type { Redis } from 'ioredis';

/** Compteur à fenêtre fixe + blocage, ATOMIQUE (une seule exécution Lua par requête) */
const SCRIPT = `
local hitsKey = KEYS[1]
local blockKey = KEYS[2]
local ttl = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])
local block = tonumber(ARGV[3])
local blocked = redis.call('PTTL', blockKey)
if blocked > 0 then
  local hits = tonumber(redis.call('GET', hitsKey) or (limit + 1))
  return {hits, redis.call('PTTL', hitsKey), 1, blocked}
end
local hits = redis.call('INCR', hitsKey)
if hits == 1 then redis.call('PEXPIRE', hitsKey, ttl) end
local pttl = redis.call('PTTL', hitsKey)
if hits > limit then
  redis.call('SET', blockKey, '1', 'PX', block)
  return {hits, pttl, 1, block}
end
return {hits, pttl, 0, 0}
`;

const seconds = (ms: number) => Math.max(0, Math.ceil(ms / 1000));

/**
 * Stockage PARTAGÉ des limites de débit (audit GHR-06, ADR-080) : toutes les instances de
 * l'API comptent dans Redis — une limite n'est plus multipliée par le nombre d'instances.
 * Redis indisponible : la requête passe (le service reste disponible) et l'erreur est
 * signalée (journal, métrique) ; la limite par instance n'est plus garantie pendant la panne.
 */
export class RedisThrottlerStorage implements ThrottlerStorage {
  constructor(
    private readonly redis: Redis,
    private readonly onError: (error: unknown) => void = () => undefined,
    private readonly prefix = 'ghr:rl',
  ) {}

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ) {
    const base = `${this.prefix}:${throttlerName}:${key}`;
    try {
      const [hits, pttl, blocked, blockTtl] = (await this.redis.eval(
        SCRIPT,
        2,
        `${base}:hits`,
        `${base}:block`,
        String(ttl),
        String(limit),
        String(blockDuration),
      )) as [number, number, number, number];
      return {
        totalHits: hits,
        timeToExpire: seconds(pttl),
        isBlocked: blocked === 1,
        timeToBlockExpire: blocked === 1 ? seconds(blockTtl) : 0,
      };
    } catch (error) {
      this.onError(error);
      return { totalHits: 0, timeToExpire: seconds(ttl), isBlocked: false, timeToBlockExpire: 0 };
    }
  }
}
