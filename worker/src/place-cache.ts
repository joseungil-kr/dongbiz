import { resolvePlaceId, scrapeFullPlaceMetrics } from './scraper';
import { cacheGet, cachePut, type CacheEnv } from './cache';

const pending = new Map<string, Promise<any>>();
const TTL = 86400;

async function once<T>(key: string, work: () => Promise<T>): Promise<T> {
  const existing = pending.get(key);
  if (existing) return existing;
  const task = work();
  pending.set(key, task);
  try { return await task; } finally { pending.delete(key); }
}

/** Resolve aliases once; cache by canonical ID and requested completeness. */
export async function cachedPlace(env: CacheEnv, query: string, includeFeed = false): Promise<any> {
  const input = query.trim();
  const aliasKey = `place-id:v1:${input}`;
  const id = /^[1-9]\d{6,11}$/.test(input) ? input : await once(aliasKey, async () => {
    const hit = await cacheGet<string>(env, aliasKey);
    if (hit) return hit;
    const resolved = await resolvePlaceId(input);
    await cachePut(env, aliasKey, resolved, TTL);
    return resolved;
  });
  const key = `place:v10:${id}:${includeFeed ? 'feed' : 'home'}`;
  const result = await once(key, async () => {
    const hit = await cacheGet<any>(env, key);
    if (hit) return hit;
    const fresh = await scrapeFullPlaceMetrics(id, includeFeed);
    fresh.collectedAt = new Date().toISOString();
    await cachePut(env, key, fresh, TTL);
    if (includeFeed) {
      await cachePut(env, `place:v10:${id}:home`, fresh, TTL);
    }
    return fresh;
  });
  // Callers add keyword-specific rankFactors. Never share a mutable result.
  return structuredClone(result);
}

/**
 * 미리보기(/p/:placeId)가 쓰는 "이미 있는 매장" 조회 — 네이버를 부르지 않는다.
 * cachedPlace(includeFeed=false)와 같은 키(place:v10:{id}:home)를 본다. 있으면 복사본, 없으면 null.
 */
export async function peekCachedPlace(env: CacheEnv, placeId: string): Promise<any | null> {
  if (!/^[1-9]\d{6,11}$/.test(placeId)) return null;
  const hit = await cacheGet<any>(env, `place:v10:${placeId}:home`);
  return hit ? structuredClone(hit) : null;
}

/**
 * /api/place(진단)가 캐시 히트로 네이버를 부르지 않고 끝나는지 — cachedPlace(query, true)와 같은 기준.
 * 요청 한도에서 "캐시 미스(=네이버 상세를 새로 긁는 요청)"만 더 좁게 막는 데 쓴다.
 */
export async function hasCachedDiagnosis(env: CacheEnv, query: string): Promise<boolean> {
  const input = query.trim();
  const id = /^[1-9]\d{6,11}$/.test(input) ? input : await cacheGet<string>(env, `place-id:v1:${input}`);
  return !!id && (await cacheGet(env, `place:v10:${id}:feed`)) !== null;
}
