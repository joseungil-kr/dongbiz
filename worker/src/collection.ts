/** Shared Naver transport. No response bodies or credentials are logged. */
export type CollectionCode = 'RATE_LIMITED' | 'BLOCKED' | 'UPSTREAM_HTTP' | 'TIMEOUT' | 'NETWORK' | 'PARSE_CHANGED' | 'NOT_FOUND';
/**
 * 실패의 원인 구분 (2026-12-30). 같은 RATE_LIMITED라도
 *  - upstream_429     : 네이버가 이번 요청에 실제로 429를 돌려줬다
 *  - cooldown_active  : 직전 429/403 뒤 호스트 쿨다운이 살아 있어 네이버에 요청조차 보내지 않았다
 * 는 전혀 다른 사건이다. 12-30 14:41 장애 때는 첫 429 뒤의 2건이 후자였는데 응답·알림이
 * 모두 같아서 "관계없는 매장까지 429가 났다"처럼 보였다.
 */
export type CollectionCause = 'upstream_429' | 'upstream_403' | 'captcha_challenge' | 'cooldown_active';

export interface CollectionFailureDetail {
  reason?: CollectionCause;
  /** 지금부터 재시도가 가능해질 때까지 남은 초. */
  retryAfterSec?: number;
  /** 쿨다운이 끝나는 시각(epoch ms). 같은 쿨다운 구간의 알림을 하나로 묶는 열쇠로도 쓴다. */
  cooldownUntil?: number;
  /** 쿨다운이 걸린 호스트. */
  host?: string;
}

export class CollectionError extends Error {
  reason?: CollectionCause;
  retryAfterSec?: number;
  cooldownUntil?: number;
  host?: string;
  constructor(public code: CollectionCode, public stage: string, public upstreamStatus?: number, detail: CollectionFailureDetail = {}) {
    const phase = stage === 'resolve-url' ? '네이버 장소 링크를 인식하는 단계'
      : stage === 'resolve-redirect' ? '네이버 공유 링크를 확인하는 단계'
      : stage === 'resolve' ? '네이버 검색 결과에서 장소를 확인하는 단계'
      : stage.startsWith('detail') ? '네이버 장소 상세정보를 확인하는 단계'
      : stage.startsWith('feed') ? '네이버 장소 소식을 확인하는 단계'
      : '네이버 목록 정보를 확인하는 단계';
    const retryHint = detail.retryAfterSec ? ` 약 ${detail.retryAfterSec}초 후 다시 시도해 주세요.` : ' 잠시 후 다시 시도해 주세요.';
    super(code === 'NOT_FOUND'
      ? '네이버 응답에 해당 장소 정보가 없습니다. 잠시 후 다시 시도해 주세요.'
      : code === 'PARSE_CHANGED'
      ? phase + '에서 필요한 정보를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.'
      : code === 'RATE_LIMITED' && detail.reason === 'cooldown_active'
      ? phase + '의 수집이 잠시 멈춰 있습니다. 최근 네이버 요청 제한의 여파로 기다리는 중입니다.' + retryHint
      : code === 'RATE_LIMITED'
      ? phase + '에서 일시적으로 수집이 지연되고 있습니다.' + retryHint
      : phase + '에서 일시적으로 수집이 지연되고 있습니다. 잠시 후 다시 시도해 주세요.');
    this.name = 'CollectionError';
    this.reason = detail.reason;
    this.retryAfterSec = detail.retryAfterSec;
    this.cooldownUntil = detail.cooldownUntil;
    this.host = detail.host;
  }
}

// Isolate-local protection, not a distributed lock. Independent Worker instances
// can still overlap; a shared scheduler is a separate deployment decision.
const pending = new Map<string, Promise<string>>();
const cooldowns = new Map<string, { until: number; code: 'RATE_LIMITED' | 'BLOCKED'; status: number }>();
let nextStart = 0;
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export function collectionFailure(code: CollectionCode, stage: string, status?: number, detail: CollectionFailureDetail = {}): CollectionError {
  console.error(JSON.stringify({ event: 'naver_collection_failure', code, stage, upstreamStatus: status, cause: detail.reason, retryAfterSec: detail.retryAfterSec, at: new Date().toISOString() }));
  return new CollectionError(code, stage, status, detail);
}

export async function naverHtml(url: string, stage: string, headers: HeadersInit = {}, redirectOnly = false, body?: string): Promise<string> {
  const requestKey = `${redirectOnly ? 'redirect:' : 'html:'}${url}:${body || ''}`;
  const existing = pending.get(requestKey);
  if (existing) return existing;
  const host = new URL(url).hostname;
  const task = (async () => {
    const delay = Math.max(0, nextStart - Date.now());
    nextStart = Date.now() + delay + 1000;
    if (delay) await sleep(delay);
    const cooldown = cooldowns.get(host);
    if (cooldown && cooldown.until > Date.now()) {
      const retryAfterSec = Math.max(1, Math.ceil((cooldown.until - Date.now()) / 1000));
      throw collectionFailure(cooldown.code, stage, cooldown.status, { reason: 'cooldown_active', retryAfterSec, cooldownUntil: cooldown.until, host });
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const res = await fetch(url, { headers, signal: controller.signal, redirect: redirectOnly ? 'manual' : 'follow',
        ...(body ? { method: 'POST', body } : {}) });
      if (redirectOnly && res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        await res.body?.cancel();
        if (!location) throw collectionFailure('PARSE_CHANGED', stage, res.status);
        return location;
      }
      if (!res.ok) {
        if (res.status === 429 || res.status === 403) {
          const code: 'RATE_LIMITED' | 'BLOCKED' = res.status === 429 ? 'RATE_LIMITED' : 'BLOCKED';
          const retry = res.headers.get('Retry-After');
          const seconds = retry && /^\d+$/.test(retry) ? Number(retry) : 60;
          const wait = Math.min(Math.max(seconds, 60), 900);
          const until = Date.now() + wait * 1000;
          cooldowns.set(host, { until, code, status: res.status });
          await res.body?.cancel();
          throw collectionFailure(code, stage, res.status, {
            reason: res.status === 429 ? 'upstream_429' : 'upstream_403',
            retryAfterSec: wait, cooldownUntil: until, host,
          });
        }
        await res.body?.cancel();
        throw collectionFailure('UPSTREAM_HTTP', stage, res.status);
      }
      const html = await res.text();
      // Merely containing an ncaptcha script is NOT proof of a challenge.
      if (/<title[^>]*>[^<]*(?:captcha|접근\s*제한|접속\s*차단|보안\s*확인)/i.test(html)) {
        const until = Date.now() + 60000;
        cooldowns.set(host, { until, code: 'BLOCKED', status: res.status });
        throw collectionFailure('BLOCKED', stage, res.status, { reason: 'captcha_challenge', retryAfterSec: 60, cooldownUntil: until, host });
      }
      return html;
    } catch (err) {
      if (err instanceof CollectionError) throw err;
      throw collectionFailure(controller.signal.aborted ? 'TIMEOUT' : 'NETWORK', stage);
    } finally {
      clearTimeout(timer);
    }
  })();
  pending.set(requestKey, task);
  try { return await task; } finally { pending.delete(requestKey); }
}
