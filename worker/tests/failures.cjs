const assert = require('node:assert/strict');
const {load} = require('./collection.cjs');
const credentials = {NAVER_AD_CUSTOMER_ID:'fixture',NAVER_AD_ACCESS_LICENSE:'fixture',NAVER_AD_SECRET_KEY:'fixture'};
const request=()=>new Request('https://local/api/keyword-volume?q=fixture');
const ctx={waitUntil(){}};
(async()=>{
 let count=0;
 for(const status of [403,429]){
  let calls=0;
  const app=load('src/index.ts',async()=>{calls++;return new Response('blocked',{status});}).default;
  for(let n=0;n<2;n++){
   const res=await app.fetch(new Request('https://local/api/place?query=1234567'),{},ctx);
   const data=await res.json();assert.equal(res.status,503);assert.equal(data.upstreamStatus,status);
   assert.equal(data.code,status===403?'BLOCKED':'RATE_LIMITED');assert.equal(data.stage,'detail');
  }
  assert.equal(calls,1);count++;
 }
 const cases=[
  ['SEARCH_AD_UNAVAILABLE',{},async()=>{throw Error('must not fetch');}],
  ['SEARCH_AD_HTTP_403',credentials,async()=>new Response('',{status:403})],
  ['SEARCH_AD_HTTP_429',credentials,async()=>new Response('',{status:429})],
  ['SEARCH_AD_INVALID_RESPONSE',credentials,async()=>new Response('not JSON')],
  ['SEARCH_AD_INVALID_RESPONSE',credentials,async()=>Response.json({keywordList:[{relKeyword:'fixture',monthlyPcQcCnt:null,monthlyMobileQcCnt:4}]})],
  ['SEARCH_AD_NETWORK',credentials,async()=>{throw Error('offline');}],
  ['SEARCH_AD_TIMEOUT',credentials,async(_,init)=>new Promise((_,reject)=>init.signal.addEventListener('abort',()=>reject(Error('aborted'))))],
 ];
 for(const [code,env,fetch] of cases){
  const app=load('src/index.ts',fetch,code==='SEARCH_AD_TIMEOUT').default;
  const res=await app.fetch(request(),env,ctx);const data=await res.json();
  assert.equal(res.status,503);assert.equal(data.code,code);assert.equal(data.stage,'keyword-volume');
  if(code.startsWith('SEARCH_AD_HTTP_'))assert.equal(data.upstreamStatus,Number(code.slice(-3)));
  assert.equal(data.volume,undefined);count++;
 }
 const absent=load('src/index.ts',async()=>new Response('window.__APOLLO_STATE__ = '+JSON.stringify({ROOT_QUERY:{'placeDetail({"input":{"id":"1234567"}})':null}})+';')).default;
 const missing=await absent.fetch(new Request('https://local/api/place?query=1234567'),{},ctx);
 assert.equal(missing.status,404);assert.equal((await missing.json()).code,'NOT_FOUND');count++;
 const empty=load('src/index.ts',async()=>Response.json({keywordList:[]})).default;
 assert.equal((await empty.fetch(request(),credentials,ctx)).status,404);count++;
 console.log(`${count} failure-contract checks passed; synthetic responses, no network.`);
})().catch(e=>{console.error(e);process.exitCode=1;});
