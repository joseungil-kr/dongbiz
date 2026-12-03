export type StoredVolume = { pc: number | null; mobile: number | null; measured_at: string; is_under_ten?: boolean };
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const number = (v: unknown) => v == null ? '미관측' : Number(v).toLocaleString('ko-KR');
const sourceOf = (r: any) => r.source ?? 'unknown';
export function observationSeries(rows: any[]) {
  const ordered = [...rows].filter(r => r.rank != null).sort((a,b) => String(b.collected_at).localeCompare(String(a.collected_at)) || sourceOf(a).localeCompare(sourceOf(b)));
  const source = ordered.length ? sourceOf(ordered[0]) : 'unknown';
  const series = ordered.filter(r => sourceOf(r) === source);
  const dates = [...new Set<string>(series.map(r => r.collected_at))].sort();
  const at = (date: string) => {
    const seen = new Set<string>();
    return series.filter(r => r.collected_at === date).sort((a,b) => a.rank-b.rank).filter(r => !seen.has(r.place_id) && !!seen.add(r.place_id));
  };
  return {source,dates,at,latest:dates.at(-1),previous:dates.at(-2)};
}
export function renderObservationPage(keyword: string, rows: any[], canonicalKeyword: string, siblings: string[], volume: StoredVolume | null, style: string, footer: string) {
  const s=observationSeries(rows.filter(r => r.keyword == null || r.keyword === keyword)), latest=s.at(s.latest!), top=latest.slice(0,6), previous=s.previous?s.at(s.previous):[];
  const prev=new Map(previous.map(r=>[r.place_id,r.rank]));
  const source=s.source==='cron'?'자동 관측':s.source==='user'?'사용자 진단 관측':'출처 미기록';
  const fmt=(t:string)=>new Date(t.replace(' ','T') + (/Z$|[+-]\d\d:\d\d$/.test(t) ? '' : 'Z')).toLocaleString('ko-KR',{timeZone:'Asia/Seoul',hour12:false});
  const recent=s.dates.slice(-10);let changes=0;
  for(let i=1;i<recent.length;i++) if(s.at(recent[i]).slice(0,6).map(r=>r.place_id).join(',')!==s.at(recent[i-1]).slice(0,6).map(r=>r.place_id).join(',')) changes++;
  const photo=top.some(r=>r.photo_count!=null),vote=top.some(r=>r.vote_count!=null);
  const motion=(r:any)=>!s.previous?'비교 관측 없음':!prev.has(r.place_id)?'신규 관측 (직전 표본 미관측)':prev.get(r.place_id)===r.rank?'유지':`${prev.get(r.place_id)!>r.rank?'상승':'하락'} ${Math.abs(prev.get(r.place_id)!-r.rank)}칸`;
  const first=top.find(r=>r.rank===1),sixth=top.find(r=>r.rank===6);
  const compare=first&&sixth?`<p>관측 1위 ${esc(first.place_name)}: 방문자 ${number(first.visitor_reviews)}건 · 블로그 ${number(first.blog_reviews)}건. 관측 6위 ${esc(sixth.place_name)}: 방문자 ${number(sixth.visitor_reviews)}건 · 블로그 ${number(sixth.blog_reviews)}건.</p>`:'';
  const fewer=sixth&&sixth.visitor_reviews!=null?top.filter(r=>r.rank<6&&r.visitor_reviews!=null&&r.visitor_reviews<sixth.visitor_reviews):[];
  const title=`${keyword} · ${fmt(s.latest!).split(' ').slice(0,3).join(' ')} 자체 관측`;
  const canonical='https://dongbiz.com/rank/'+encodeURIComponent(canonicalKeyword);
  const jsonLd=JSON.stringify({'@context':'https://schema.org','@type':'ItemList',name:keyword+' 자체 관측 기록',numberOfItems:top.length,itemListElement:top.map(r=>({'@type':'ListItem',position:r.rank,name:r.place_name}))}).replace(/</g,'\\u003c');
  const table=top.map(r=>`<tr><td>${r.rank}</td><td>${esc(r.place_name)}</td><td>${motion(r)}</td><td>${number(r.visitor_reviews)}</td><td>${number(r.blog_reviews)}</td>${vote?`<td>${number(r.vote_count)}</td>`:''}${photo?`<td>${number(r.photo_count)}</td>`:''}</tr>`).join('');
  return `<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} | 동네장사</title><meta name="description" content="${esc(keyword)}의 ${esc(source)} ${s.dates.length}회. 마지막 표본 ${latest.length}곳 중 ${top.length}곳의 당시 지표 비교."><link rel="canonical" href="${esc(canonical)}"><meta property="og:title" content="${esc(title)}"><meta property="og:url" content="${esc(canonical)}"><script type="application/ld+json">${jsonLd}</script><style>${style}</style></head><body><div class="wrap"><header><a href="/rank">키워드 관측 목록</a> · <a href="/">동네장사</a></header><h1>${esc(keyword)} 관측 기록</h1>
<p class="meta">마지막 관측 ${esc(fmt(s.latest!))} KST · ${esc(source)} · 같은 출처 ${s.dates.length}회</p>
<p>자체 저장 스냅샷입니다. 현재 실적이나 실시간 지도 순위가 아닙니다. 과거 기록에는 원본 검색 채널이 보존되지 않아 채널까지 동일하다고 확인할 수 없습니다.</p>
<div class="observation"><span>전체 관측 표본 <b>${latest.length}곳</b></span><span>이 표에 표시 <b>${top.length}곳</b></span></div>
<table><thead><tr><th>관측 순서</th><th>업체</th><th>직전 동일 출처 대비</th><th>방문자 리뷰</th><th>블로그 리뷰</th>${vote?'<th>키워드 투표</th>':''}${photo?'<th>사진</th>':''}</tr></thead><tbody>${table}</tbody></table>
${s.previous?`<p class="meta">비교 기준 ${esc(fmt(s.previous))} KST. 신규 관측은 실제 신규 개업이나 지도 진입을 의미하지 않습니다.</p>`:''}
<h2>이 관측의 리뷰 비교</h2>${compare}${fewer.length?`<p>6위보다 방문자 리뷰가 적은 상위 업체: ${fewer.map(r=>`${r.rank}위 ${number(r.visitor_reviews)}건`).join(', ')}.</p>`:''}<p>리뷰 수는 이 시점의 관측값이며 노출에 필요한 최소 목표가 아닙니다.</p>
${recent.length>1?`<h2>동일 출처 관측의 변동</h2><p>${esc(fmt(recent[0]))}부터 ${esc(fmt(recent.at(-1)!))}까지 ${recent.length}회 관측, 인접한 ${recent.length-1}구간 중 상위 표시 순서 변경 ${changes}회. 수집 간격과 표본 범위의 영향을 받습니다.</p>`:''}
${volume?`<h2>저장된 월간 검색량</h2><p>PC ${number(volume.pc)} · 모바일 ${number(volume.mobile)} · 측정 ${esc(fmt(volume.measured_at))} KST${volume.is_under_ten?' · 10 미만 값을 포함한 근삿값':''}. 순위 관측과 별도 시점의 검색광고 API 저장값입니다.</p>`:''}
${siblings.length?`<nav><h2>다른 관측</h2>${siblings.map(k=>`<a href="/rank/${encodeURIComponent(k)}">${esc(k)}</a>`).join(' · ')}</nav>`:''}</div>${footer}</body></html>`;
}

export function sitemapObservationDate(value: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})?$/.exec(value);
  if (!m) return null;
  const [,y,mo,d,h,mi,se,,zone] = m;
  const days = new Date(Date.UTC(Number(y), Number(mo), 0)).getUTCDate();
  if (+mo < 1 || +mo > 12 || +d < 1 || +d > days || +h > 23 || +mi > 59 || +se > 59) return null;
  if (zone && zone !== 'Z' && (+zone.slice(1,3)>23 || +zone.slice(4)>59)) return null;
  const date = new Date(value.replace(' ','T') + (zone ? '' : 'Z'));
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}
