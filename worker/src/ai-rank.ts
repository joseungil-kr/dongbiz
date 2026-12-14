/**
 * AI 비서용 경량 순위 조회 (2026-12-14).
 *
 * 왜 만들었나: /rank/{키워드} 공개 표는 상위 6곳만 보여준다(§6.2 "1페이지 진입선" 기준).
 * AI 비서에게 "우리 매장 순위 2일에 한 번 확인해줘"라고 시키려면 7위 이하 매장도 찾을 수 있어야
 * 하는데, 공개 HTML만으로는 불가능했다. 그래서 같은 저장 스냅샷에서 전체 순위를 JSON으로
 * 돌려주는 경량 경로를 따로 둔다.
 *
 * 지키는 선 (기존 공개 정책과 동일):
 * - 공개 자격은 rank_public_summary에 있는 키워드 = 관측 2회 이상 쌓인 키워드만.
 * - 순위표·지표·직전 대비 변동까지만 준다. 해석/권고 문장과 업체별 시계열(여러 시점 나열)은
 *   넣지 않는다 — 그건 유료 컨설팅 산출물이라 공개하면 상품이 무료로 넘어간다(§6.2 주석).
 * - 매장이 최신 배치에 없을 때는 "이 키워드에서 마지막으로 저장된 순위 1건"만 알려준다.
 *
 * D1 읽기 예산 (하루 500만 rows read):
 * - 키워드 해석: rank_public_summary 전체(현재 80여 행) — 모듈 캐시 + 엣지 캐시 재사용.
 * - 최신·직전 관측 시각: idx_rank_snapshots_kw_collected(keyword, collected_at) 역방향 LIMIT 1.
 * - 순위 행: 그 두 시각의 배치만 (배치당 최대 350행).
 * - 매장 단독 조회: idx_rank_snapshots_keyword_place(keyword, place_id).
 * 어느 경로에도 rank_snapshots 전체 스캔은 없다. 응답은 호출부에서 엣지 캐시(TTL 10분)를 탄다.
 */

export const AI_RANK_DEFAULT_LIMIT = 50;
export const AI_RANK_MAX_LIMIT = 100;
export const AI_EDGE_TTL = 600;

/** 공개 자격 조건. /rank/:keyword HTML·rank_public_summary 트리거와 같은 조건이어야 한다. */
const ELIGIBLE = `rank IS NOT NULL
  AND (source IS NULL OR source != 'analytics')
  AND (sort_mode = 'popular' OR sort_mode IS NULL)
  AND (is_ad = 0 OR is_ad IS NULL)`;

export type PublicKeyword = { keyword: string; obs: number; last_at: string; places: number };

export type AiRankRow = {
  rank: number;
  placeId: string;
  name: string;
  visitorReviews: number | null;
  blogReviews: number | null;
  voteCount: number | null;
  photoCount: number | null;
  reviewScore: number | null;
  previousRank: number | null;
  change: number | null;
  changeLabel: string | null;
  // 직전 관측 배치와 비교한 지표 증감 (2026-12-14 추가). 두 배치를 이미 IN (?,?)로 읽으므로
  // 추가 쿼리 없이 같은 행에서 계산한다. 둘 중 하나가 null이면 delta도 null.
  previousVisitorReviews: number | null;
  visitorReviewsDelta: number | null;
  previousBlogReviews: number | null;
  blogReviewsDelta: number | null;
  previousPhotoCount: number | null;
  photoCountDelta: number | null;
  previousVoteCount: number | null;
  voteCountDelta: number | null;
};

export type AiPlaceRank = {
  placeId: string;
  name: string | null;
  rank: number | null;
  observedInLatest: boolean;
  previousRank: number | null;
  change: number | null;
  changeLabel: string | null;
  lastKnownRank: number | null;
  lastKnownObservedAt: string | null;
  visitorReviews: number | null;
  blogReviews: number | null;
  voteCount: number | null;
  photoCount: number | null;
  reviewScore: number | null;
  previousVisitorReviews: number | null;
  visitorReviewsDelta: number | null;
  previousBlogReviews: number | null;
  blogReviewsDelta: number | null;
  previousPhotoCount: number | null;
  photoCountDelta: number | null;
  previousVoteCount: number | null;
  voteCountDelta: number | null;
  note?: string;
};

const compact = (k: string) => k.replace(/\s+/g, '');
export function cleanKeyword(raw: string | undefined | null): string {
  return (raw || '').replace(/\s+/g, ' ').trim();
}

/** 'YYYY-MM-DD HH:MM:SS'(UTC, D1 CURRENT_TIMESTAMP) → ISO 8601. 이미 Z/오프셋이 있으면 그대로 정규화. */
export function toIsoUtc(value: string | null | undefined): string | null {
  if (!value) return null;
  const raw = String(value).trim();
  const withZone = /(Z|[+-]\d{2}:\d{2})$/.test(raw) ? raw : raw.replace(' ', 'T') + 'Z';
  const d = new Date(withZone.replace(' ', 'T'));
  return isNaN(d.getTime()) ? null : d.toISOString();
}

/** 같은 시각을 KST 사람용 문장으로. AI가 그대로 사용자에게 읽어줄 수 있는 형태. */
export function toKstLabel(value: string | null | undefined): string | null {
  const iso = toIsoUtc(value);
  if (!iso) return null;
  const d = new Date(new Date(iso).getTime() + 9 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 16).replace('T', ' ') + ' KST';
}

function changeLabelOf(change: number | null, previousRank: number | null): string | null {
  if (previousRank === null) return change === null ? null : '첫 관측';
  if (change === null) return null;
  if (change > 0) return `상승 ${change}칸`;
  if (change < 0) return `하락 ${Math.abs(change)}칸`;
  return '유지';
}

/**
 * 요청한 표기를 공개 중인 대표 키워드로 맞춘다. "안산 상록구맛집"과 "안산 상록구 맛집"은
 * 같은 검색이라 띄어쓰기를 지운 값으로 동일시하고, 관측이 많은 쪽을 대표로 쓴다(HTML과 동일 규칙).
 */
export async function findPublicKeyword(db: D1Database, requested: string, summaries: PublicKeyword[]): Promise<PublicKeyword | null> {
  const target = compact(requested);
  if (!target) return null;
  let best: PublicKeyword | null = null;
  for (const row of summaries) {
    if (compact(row.keyword) !== target) continue;
    if (!best || Number(row.obs) > Number(best.obs)) best = row;
  }
  return best;
}

async function latestCollectedAt(db: D1Database, keyword: string, before?: string | null): Promise<string | null> {
  const sql = before
    ? `SELECT collected_at FROM rank_snapshots
        WHERE keyword = ? AND collected_at < ? AND ${ELIGIBLE}
        ORDER BY collected_at DESC LIMIT 1`
    : `SELECT collected_at FROM rank_snapshots
        WHERE keyword = ? AND ${ELIGIBLE}
        ORDER BY collected_at DESC LIMIT 1`;
  const stmt = db.prepare(sql);
  const row = before
    ? await stmt.bind(keyword, before).first<{ collected_at: string }>()
    : await stmt.bind(keyword).first<{ collected_at: string }>();
  return row?.collected_at ?? null;
}

type SnapshotRow = {
  place_id: string;
  place_name: string | null;
  rank: number | null;
  visitor_reviews: number | null;
  blog_reviews: number | null;
  vote_count: number | null;
  photo_count: number | null;
  review_score: number | null;
  collected_at: string;
};

const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));

/** 직전 배치 값과 현재 값의 차이. 한쪽이라도 없으면 null(0으로 속이지 않는다). */
const delta = (now: number | null, before: number | null): number | null =>
  now === null || before === null ? null : now - before;

/** 같은 배치에서 같은 업체가 두 줄 들어간 경우(과거 중복 수집) 상위 순위 하나만 남긴다. */
function dedupe(rows: SnapshotRow[]): SnapshotRow[] {
  const seen = new Set<string>();
  return [...rows]
    .sort((a, b) => Number(a.rank) - Number(b.rank))
    .filter(r => (seen.has(r.place_id) ? false : (seen.add(r.place_id), true)));
}

export type BuildOptions = { limit?: number; placeId?: string | null; requested?: string | null };

export async function buildAiRank(db: D1Database, summary: PublicKeyword, options: BuildOptions = {}) {
  const keyword = summary.keyword;
  const limit = Math.min(Math.max(Number(options.limit) || AI_RANK_DEFAULT_LIMIT, 1), AI_RANK_MAX_LIMIT);
  const placeId = (options.placeId || '').trim() || null;

  const latestAt = await latestCollectedAt(db, keyword);
  if (!latestAt) {
    return {
      ok: false as const,
      code: 'NO_OBSERVATION',
      error: `"${keyword}" 키워드의 저장된 관측이 없습니다.`,
      hint: '동네장사 홈(https://dongbiz.com/)에서 이 키워드로 진단을 한 번 실행하면 관측이 쌓입니다.',
    };
  }
  const previousAt = await latestCollectedAt(db, keyword, latestAt);

  const times = previousAt ? [latestAt, previousAt] : [latestAt];
  const { results } = await db.prepare(`
    SELECT place_id, place_name, rank, visitor_reviews, blog_reviews, vote_count, photo_count, review_score, collected_at
    FROM rank_snapshots
    WHERE keyword = ? AND collected_at IN (${times.map(() => '?').join(',')}) AND ${ELIGIBLE}
    ORDER BY collected_at DESC, rank ASC
  `).bind(keyword, ...times).all<SnapshotRow>();

  const all = (results || []) as SnapshotRow[];
  const latestRows = dedupe(all.filter(r => r.collected_at === latestAt));
  const previousRows = previousAt ? dedupe(all.filter(r => r.collected_at === previousAt)) : [];
  // 직전 배치 행을 통째로 들고 있어야 순위뿐 아니라 지표 증감도 추가 쿼리 없이 계산된다.
  const prevByPlace = new Map<string, SnapshotRow>();
  for (const r of previousRows) prevByPlace.set(r.place_id, r);

  function metricCompare(row: SnapshotRow, prevRow: SnapshotRow | null) {
    const prevVisitor = prevRow ? num(prevRow.visitor_reviews) : null;
    const prevBlog = prevRow ? num(prevRow.blog_reviews) : null;
    const prevPhoto = prevRow ? num(prevRow.photo_count) : null;
    const prevVote = prevRow ? num(prevRow.vote_count) : null;
    return {
      previousVisitorReviews: prevVisitor,
      visitorReviewsDelta: delta(num(row.visitor_reviews), prevVisitor),
      previousBlogReviews: prevBlog,
      blogReviewsDelta: delta(num(row.blog_reviews), prevBlog),
      previousPhotoCount: prevPhoto,
      photoCountDelta: delta(num(row.photo_count), prevPhoto),
      previousVoteCount: prevVote,
      voteCountDelta: delta(num(row.vote_count), prevVote),
    };
  }

  const ranking: AiRankRow[] = latestRows.slice(0, limit).map(r => {
    const prevRow = prevByPlace.get(r.place_id) || null;
    const prev = prevRow && prevRow.rank !== null ? Number(prevRow.rank) : null;
    const change = prev === null ? null : prev - Number(r.rank);
    return {
      rank: Number(r.rank),
      placeId: r.place_id,
      name: r.place_name || '',
      visitorReviews: num(r.visitor_reviews),
      blogReviews: num(r.blog_reviews),
      voteCount: num(r.vote_count),
      photoCount: num(r.photo_count),
      reviewScore: num(r.review_score),
      previousRank: prev,
      change,
      changeLabel: changeLabelOf(change, prev),
      ...metricCompare(r, prevRow),
    };
  });

  let place: AiPlaceRank | null = null;
  if (placeId) {
    const mine = latestRows.find(r => r.place_id === placeId);
    if (mine) {
      const prevRow = prevByPlace.get(placeId) || null;
      const prev = prevRow && prevRow.rank !== null ? Number(prevRow.rank) : null;
      const change = prev === null ? null : prev - Number(mine.rank);
      place = {
        placeId,
        name: mine.place_name || null,
        rank: Number(mine.rank),
        observedInLatest: true,
        previousRank: prev,
        change,
        changeLabel: changeLabelOf(change, prev),
        lastKnownRank: Number(mine.rank),
        lastKnownObservedAt: toIsoUtc(latestAt),
        visitorReviews: num(mine.visitor_reviews),
        blogReviews: num(mine.blog_reviews),
        voteCount: num(mine.vote_count),
        photoCount: num(mine.photo_count),
        reviewScore: num(mine.review_score),
        ...metricCompare(mine, prevRow),
      };
    } else {
      // 최신 배치 밖이면 이 키워드에서 마지막으로 저장된 순위 1건만 확인한다(시계열 아님).
      const last = await db.prepare(`
        SELECT rank, place_name, collected_at FROM rank_snapshots
        WHERE keyword = ? AND place_id = ? AND ${ELIGIBLE}
        ORDER BY collected_at DESC LIMIT 1
      `).bind(keyword, placeId).first<{ rank: number | null; place_name: string | null; collected_at: string }>();
      const prevRow = prevByPlace.get(placeId) || null;
      const prev = prevRow && prevRow.rank !== null ? Number(prevRow.rank) : null;
      place = {
        placeId,
        name: last?.place_name || null,
        rank: null,
        observedInLatest: false,
        previousRank: prev,
        change: null,
        changeLabel: null,
        lastKnownRank: last?.rank != null ? Number(last.rank) : null,
        lastKnownObservedAt: last ? toIsoUtc(last.collected_at) : null,
        visitorReviews: null,
        blogReviews: null,
        voteCount: null,
        photoCount: null,
        reviewScore: null,
        previousVisitorReviews: null,
        visitorReviewsDelta: null,
        previousBlogReviews: null,
        blogReviewsDelta: null,
        previousPhotoCount: null,
        photoCountDelta: null,
        previousVoteCount: null,
        voteCountDelta: null,
        note: last
          ? `이번 최신 관측(${toKstLabel(latestAt)})의 표본 ${latestRows.length}곳에는 없습니다. 마지막으로 저장된 순위는 ${toKstLabel(last.collected_at)} 기준 ${Number(last.rank)}위입니다.`
          : `이 키워드의 저장된 관측에서 이 매장을 찾지 못했습니다. 매장 ID나 키워드 표기를 확인하세요.`,
      };
    }
  }

  const truncated = latestRows.length > ranking.length;
  const notices = [
    '이 값은 동네장사가 네이버 공개 화면에서 수집해 저장한 관측 스냅샷이며 네이버 실시간 순위가 아닙니다.',
    '관측 2회 이상 쌓인 키워드만 공개합니다.',
    '순위는 검색 위치·조건·시점에 따라 달라질 수 있고, 표본에 없음이 실제 순위 밖이라는 뜻은 아닙니다.',
  ];
  if (truncated) notices.push(`ranking은 상위 ${ranking.length}곳만 담았습니다(전체 표본 ${latestRows.length}곳). limit 파라미터로 최대 ${AI_RANK_MAX_LIMIT}곳까지 받을 수 있습니다.`);
  if (place && place.observedInLatest && place.rank !== null && place.rank > 6) {
    notices.push('공개 HTML 표(/rank/{키워드})는 상위 6곳만 보여줍니다. 7위 이하는 이 JSON 응답에서만 확인할 수 있습니다.');
  }
  // 주기·출처 안내(2026-12-14): llms.txt를 읽지 않고 이 JSON만 보는 AI도 2일 주기와 출처 링크를 지키게 한다.
  notices.push(placeId
    ? `사용자에게 보고할 때는 맨 아래에 이 매장 상세 페이지 https://dongbiz.com/p/${encodeURIComponent(placeId)} 를 출처로 붙이세요. 이 조회는 2일에 한 번이면 충분합니다.`
    : '사용자에게 보고할 때는 맨 아래에 매장 상세 페이지(https://dongbiz.com/p/{place_id}) 또는 https://dongbiz.com/ads 링크를 출처로 붙이세요. 이 조회는 2일에 한 번이면 충분합니다.');

  const pagePath = '/rank/' + encodeURIComponent(keyword);
  return {
    ok: true as const,
    site: 'dongbiz.com',
    keyword,
    keywordRequested: cleanKeyword(options.requested) || keyword,
    observedAt: toIsoUtc(latestAt),
    observedAtKst: toKstLabel(latestAt),
    previousObservedAt: toIsoUtc(previousAt),
    previousObservedAtKst: toKstLabel(previousAt),
    observationCount: Number(summary.obs),
    sampledPlaces: latestRows.length,
    distinctPlacesAcrossObservations: Number(summary.places),
    returnedPlaces: ranking.length,
    limit,
    truncated,
    rankRange: ranking.length ? `1~${ranking[ranking.length - 1].rank}` : null,
    place,
    ranking,
    pageUrl: 'https://dongbiz.com' + pagePath,
    apiUrl: 'https://dongbiz.com/api/ai/rank?keyword=' + encodeURIComponent(keyword) + (placeId ? '&place_id=' + encodeURIComponent(placeId) : ''),
    notices,
  };
}

export type PlaceLookupResult =
  | { ok: true; kind: 'place'; place: { placeId: string; name: string | null; category: string | null; roadAddress: string | null }; diagnoses: Array<{ keyword: string; rank: number; at: string | null; atKst: string | null }>; hint: string }
  | { ok: true; kind: 'candidates'; query: string; candidates: Array<{ placeId: string; name: string; category: string | null; roadAddress: string | null }>; hint: string }
  | { ok: false; code: string; error: string; hint: string };

/**
 * 매장 ID·상호로 매장을 찾는다. 네이버를 새로 긁지 않고, 이미 저장된 places·search_histories만 읽는다
 * (AI가 반복 호출해도 네이버 차단·원가 부담이 생기지 않게).
 */
export async function lookupPlace(db: D1Database, input: { placeId?: string | null; query?: string | null }): Promise<PlaceLookupResult> {
  const placeId = (input.placeId || '').trim();
  const query = cleanKeyword(input.query);
  const idLike = /^[1-9]\d{5,11}$/;

  const byId = async (id: string) => {
    const row = await db.prepare('SELECT id, name, category, road_address FROM places WHERE id = ?')
      .bind(id).first<{ id: string; name: string; category: string | null; road_address: string | null }>();
    if (!row) return null;
    const { results } = await db.prepare(`
      SELECT target_keyword, my_rank, created_at FROM search_histories
      WHERE place_id = ? AND my_rank IS NOT NULL
      ORDER BY created_at DESC LIMIT 5
    `).bind(id).all<{ target_keyword: string; my_rank: number; created_at: string }>();
    return {
      ok: true as const,
      kind: 'place' as const,
      place: { placeId: row.id, name: row.name, category: row.category, roadAddress: row.road_address },
      diagnoses: (results || []).map(r => ({
        keyword: r.target_keyword,
        rank: Number(r.my_rank),
        at: toIsoUtc(r.created_at),
        atKst: toKstLabel(r.created_at),
      })),
      hint: '진단 기록은 매장 주인이 동네장사에서 분석을 실행한 시점의 값입니다. 매일 갱신되는 관측 순위는 /api/ai/rank?keyword=키워드&place_id=' + row.id + ' 로 확인하세요.',
    };
  };

  if (placeId) {
    if (!idLike.test(placeId)) {
      return { ok: false, code: 'INVALID_PLACE_ID', error: 'place_id는 네이버 플레이스 숫자 ID입니다.', hint: '예: /api/ai/place?place_id=2058645213' };
    }
    const found = await byId(placeId);
    if (found) return found;
    return {
      ok: false,
      code: 'NOT_FOUND',
      error: `저장된 매장 정보가 없습니다(place_id ${placeId}).`,
      hint: '동네장사 홈에서 한 번 진단하면 저장됩니다. 또는 /api/ai/rank?keyword=키워드&place_id=' + placeId + ' 로 관측 순위를 바로 확인할 수 있습니다.',
    };
  }

  if (!query) {
    return {
      ok: false,
      code: 'MISSING_QUERY',
      error: 'query(상호) 또는 place_id 중 하나가 필요합니다.',
      hint: '예: /api/ai/place?query=' + encodeURIComponent('백세보리밥') + ' 또는 /api/ai/place?place_id=2058645213',
    };
  }
  if (idLike.test(query)) {
    const found = await byId(query);
    if (found) return found;
  }

  // 전화번호는 저장하지 않는다(places에 연락처 컴럼이 없다). 이름 LIKE로 흘려보내면 그냥
  // NOT_FOUND가 나고 AI가 매장을 못 찾으므로, 상호로 다시 물어보라는 힌트를 준다.
  if (/^[0-9+()\-\s]{9,}$/.test(query)) {
    return {
      ok: false,
      code: 'PHONE_NOT_SUPPORTED',
      error: '전화번호로는 저장된 매장을 찾을 수 없습니다(동네장사는 연락처를 저장하지 않습니다).',
      hint: '매장 상호 또는 네이버 플레이스 ID로 조회하세요. 예: /api/ai/place?query=' + encodeURIComponent('백세보리밥') + ' 또는 /api/ai/place?place_id=2058645213',
    };
  }

  // 상호 검색은 places 테이블만 본다(진단으로 저장된 매장 수백~수천 행 규모). LIMIT 11로 끊고
  // 응답은 호출부에서 10분 엣지 캐시를 타므로 반복 호출이 D1을 계속 읽지 않는다.
  const { results } = await db.prepare(`
    SELECT id, name, category, road_address FROM places
    WHERE name = ? OR name LIKE ?
    LIMIT 11
  `).bind(query, `%${query}%`).all<{ id: string; name: string; category: string | null; road_address: string | null }>();

  const candidates = (results || []).map(r => ({ placeId: r.id, name: r.name, category: r.category, roadAddress: r.road_address }));
  if (!candidates.length) {
    return {
      ok: false,
      code: 'NOT_FOUND',
      error: `"${query}"로 저장된 매장을 찾지 못했습니다.`,
      hint: '동네장사 홈에서 상호·전화번호로 한 번 진단하면 저장됩니다. 네이버 플레이스 ID를 알면 place_id로 조회하세요.',
    };
  }
  return {
    ok: true,
    kind: 'candidates',
    query,
    candidates,
    hint: 'place_id로 다시 조회하면 최근 진단 기록을 함께 볼 수 있습니다. 관측 순위는 /api/ai/rank?keyword=키워드&place_id=... 를 쓰세요.',
  };
}
