const assert = require('node:assert/strict');
const {load} = require('./collection.cjs');
const ids = ['2075236944', '2022256889'];
(async () => {
  let checks = 0;
  const direct = load('src/scraper.ts', async () => { throw new Error('Direct URL must not fetch'); });
  for (const id of ids) {
    for (const url of [id, 'https://m.place.naver.com/restaurant/'+id, 'https://m.place.naver.com/cafe/'+id+'/home?x=1#info', 'https://m.place.naver.com/hospital/'+id+'?utm_source=test&fbclid=123', 'https://m.place.naver.com/other-category/'+id, 'http://m.place.naver.com/place/'+id, 'https://place.naver.com/place/'+id, 'https://map.naver.com/place/'+id, 'https://map.naver.com/p/entry/place/'+id, 'https://map.naver.com/p/search/9999999/place/'+id+'?c=15#info', 'https://map.naver.com/v5/entry/place/'+id, 'https://MAP.NAVER.COM/p/place/'+id]) {
      assert.equal(await direct.resolvePlaceId(url), id); checks++;
    }
  }
  for (const url of ['https://evil.test/place/2075236944','https://m.place.naver.com.evil.test/restaurant/2075236944','https://evil.test/naver.me/x','https://naver.me.evil.test/x','https://m.place.naver.com@evil.test/place/2075236944','ftp://m.place.naver.com/place/2075236944','https://m.place.naver.com:444/place/2075236944','https://user:pass@m.place.naver.com/place/2075236944','https://map.naver.com/p/search/2075236944','https://map.naver.com/p/directions/2075236944/-/-/car','https://map.naver.com/p/search/place/2075236944','https://map.naver.com/p/entry/place/2075236944bad','https://m.place.naver.com/search/2075236944','https://m.place.naver.com/restaurant/123?place/2075236944','javascript:place/2075236944','//m.place.naver.com/place/2075236944']) {
    await assert.rejects(direct.resolvePlaceId(url), e => e.stage === 'resolve-url'); checks++;
  }
  for (const location of ['https://m.place.naver.com/restaurant/2075236944?x=1#home','https://map.naver.com/p/entry/place/2075236944']) {
    let calls=0;
    const s=load('src/scraper.ts',async (url, init)=>{calls++;assert.equal(new URL(url).hostname,'naver.me');assert.equal(init.redirect,'manual');return new Response(null,{status:302,headers:{location}});});
    assert.equal(await s.resolvePlaceId('naver.me/test'),'2075236944');assert.equal(calls,1);checks++;
  }
  for(const location of ['https://evil.test/place/2075236944','https://map.naver.com.evil.test/place/2075236944','https://naver.me/again','/place/2075236944','javascript:place/2075236944']) {
    let calls=0;const s=load('src/scraper.ts',async()=>{calls++;return new Response(null,{status:302,headers:{location}});});
    await assert.rejects(s.resolvePlaceId('https://naver.me/test'),e=>e.stage==='resolve-redirect');assert.equal(calls,1);checks++;
  }
  for(const id of ids){
    const calls=[];const s=load('src/scraper.ts',async url=>{calls.push(url);return new Response('window.__APOLLO_STATE__ = '+JSON.stringify({['PlaceDetailBase:'+id]:{name:'Fixture Store'},ROOT_QUERY:{}})+';');});
    const result=await s.scrapeFullPlaceMetrics('https://m.place.naver.com/restaurant/'+id);
    assert.equal(result.placeId,id);assert.deepEqual(calls,['https://m.place.naver.com/place/'+id+'/home']);checks++;
  }
  const c=load('src/collection.ts',async()=>{throw new Error('No network');});
  const messages=new Set();for(const stage of ['resolve-url','resolve-redirect','resolve','detail','feed']){const e=c.collectionFailure('PARSE_CHANGED',stage);assert.equal(e.stage,stage);messages.add(e.message);checks++;}assert.equal(messages.size,5);
  console.log(checks+' URL regression checks passed; no external requests.');
})().catch(e=>{console.error(e);process.exitCode=1;});
