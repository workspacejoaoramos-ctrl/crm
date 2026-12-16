import type { Redis } from "ioredis";
import { z } from "zod";

export const sendLimitsSchema = z.object({
  minIntervalSeconds: z.number().int().nonnegative().default(0),
  player: z.array(z.object({ channel: z.string(), windowSeconds: z.number().int().positive(), max: z.number().int().positive() })).default([]),
  global: z.array(z.object({ channel: z.string(), windowSeconds: z.number().int().positive(), max: z.number().int().positive() })).default([]),
});
export type SendLimits = z.infer<typeof sendLimitsSchema>;

/**
 * Checks every counter and, only if all pass, increments them all: a blocked message never
 * consumes quota. Runs atomically in Redis. Fixed windows (bucketed by window length):
 * simple and cheap, at the cost of allowing up to 2x the limit across a bucket boundary.
 *
 * KEYS: [minIntervalKey, ...playerKeys, ...globalKeys]
 * ARGV: [minIntervalSeconds, nPlayer, (max, ttl) per counter..., nowSeconds]
 * Returns 0 = reserved, 1 = player cap, 2 = global cap, 3 = minimum interval between messages.
 */
const RESERVE = `
local minInterval = tonumber(ARGV[1])
local nPlayer = tonumber(ARGV[2])
local now = tonumber(ARGV[#ARGV])
local last = tonumber(redis.call('GET', KEYS[1]) or '0')
if minInterval > 0 and last > now - minInterval then return 3 end
for i = 2, #KEYS do
  local max = tonumber(ARGV[1 + (i - 1) * 2])
  local current = tonumber(redis.call('GET', KEYS[i]) or '0')
  if current >= max then
    if i - 1 <= nPlayer then return 1 else return 2 end
  end
end
for i = 2, #KEYS do
  local ttl = tonumber(ARGV[2 + (i - 1) * 2])
  local v = redis.call('INCR', KEYS[i])
  if v == 1 then redis.call('EXPIRE', KEYS[i], ttl) end
end
if minInterval > 0 then redis.call('SET', KEYS[1], tostring(now), 'EX', minInterval) end
return 0
`;

export type CapResult = "ok" | "frequency_cap" | "global_cap" | "min_interval";

export async function reserveSend(
  redis: Redis,
  limits: SendLimits,
  args: { brand: string; playerId: string; channel: string; now: Date },
): Promise<CapResult> {
  const t = Math.floor(args.now.getTime() / 1000);
  const applies = (c: { channel: string }) => c.channel === "*" || c.channel === args.channel;
  const player = limits.player.filter(applies);
  const global = limits.global.filter(applies);
  const bucket = (w: number) => Math.floor(t / w);
  const keys = [
    `cap:min:${args.brand}:${args.playerId}`,
    ...player.map((c) => `cap:p:${args.brand}:${args.playerId}:${c.channel}:${c.windowSeconds}:${bucket(c.windowSeconds)}`),
    ...global.map((c) => `cap:g:${args.brand}:${c.channel}:${c.windowSeconds}:${bucket(c.windowSeconds)}`),
  ];
  const argv = [limits.minIntervalSeconds, player.length, ...[...player, ...global].flatMap((c) => [c.max, c.windowSeconds]), t];
  const r = (await redis.eval(RESERVE, keys.length, ...keys, ...argv.map(String))) as number;
  return r === 0 ? "ok" : r === 1 ? "frequency_cap" : r === 2 ? "global_cap" : "min_interval";
}
