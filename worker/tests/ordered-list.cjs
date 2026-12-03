const assert=require('node:assert/strict');
const {load}=require('./collection.cjs');
const query='Test restaurant';
const key=(extra={})=>'placeList('+JSON.stringify({input:{query,start:1,display:50,...extra}})+')';
const row=id=>({__typename:'RestaurantSummary',id,name:'Store '+id,visitorReviewCount:12});
function fixture(){return {B:row('2'),A:row('1'),AD:{...row('9'),__typename:'RestaurantAdSummary'},OPEN:row('8'),
ROOT_QUERY:{[key({filterOpening:'true'})]:{businesses:{items:[{__ref:'OPEN'}]}},[key()]:{__ref:'RESULT'}},
RESULT:{businesses:{__ref:'BUSINESSES'},adBusinesses:{items:[{__ref:'AD'}]}},BUSINESSES:{items:[{__ref:'A'},{__ref:'B'}]}};}
const parse=load('src/scraper.ts',()=>{throw Error('Unexpected network')}).parsePlaceListState;
let count=0;
function check(name,fn){fn();count++;console.log('PASS '+name);}
check('entity key order is irrelevant; dereference result, businesses and items',()=>{let s=fixture();let r=parse(s,query);assert.deepEqual(Array.from(r.businesses,x=>[x.placeId,x.rank]),[['1',1],['2',2]]);let reversed=Object.fromEntries(Object.entries(s).reverse());assert.deepEqual(Array.from(parse(reversed,query).businesses,x=>x.placeId),['1','2']);});
check('ads separated and opening excluded',()=>{let r=parse(fixture(),query);assert.equal(r.adBusinesses[0].placeId,'9');assert.equal(r.adBusinesses[0].rank,0);assert.equal(r.businesses.length,2);});
check('inline ad does not consume rank',()=>{let s=fixture();s.BUSINESSES.items.splice(1,0,{__ref:'AD'});assert.deepEqual(Array.from(parse(s,query).businesses,x=>x.rank),[1,2]);});
check('wrong query, page or sort cannot supply rank',()=>{for(const extra of [{query:'Other'},{start:51},{sortingOrder:'saved'}]){let s=fixture();s.ROOT_QUERY={[key(extra)]:s.RESULT};assert.throws(()=>parse(s,query),e=>e.code==='PARSE_CHANGED');}});
check('requested nondefault sort selected',()=>{let s=fixture();s.ROOT_QUERY[key({sortingOrder:'saved'})]={businesses:{items:[s.B,s.A]}};assert.equal(parse(s,query,'saved').businesses[0].placeId,'2');});
check('ambiguous matching list rejected',()=>{let s=fixture();s.ROOT_QUERY[key({display:20})]=s.RESULT;assert.throws(()=>parse(s,query),e=>e.stage==='list-ambiguous');});
check('missing order never falls back to object keys',()=>{let s=fixture();delete s.BUSINESSES.items;assert.throws(()=>parse(s,query),e=>e.code==='PARSE_CHANGED');});
check('missing reference or invalid item rejects entire list',()=>{for(const change of [s=>delete s.A,s=>s.A={id:'1'},s=>s.A={__ref:'A'}]){let s=fixture();change(s);assert.throws(()=>parse(s,query),e=>e.code==='PARSE_CHANGED');}});
check('duplicate organic identity rejected',()=>{let s=fixture();s.BUSINESSES.items.push({__ref:'A'});assert.throws(()=>parse(s,query),e=>e.stage==='list-duplicate');});
check('explicit empty list remains empty',()=>{let s=fixture();s.BUSINESSES.items=[];assert.equal(parse(s,query).businesses.length,0);});
(async()=>{let calls=[];let html='window.__APOLLO_STATE__ = '+JSON.stringify(fixture())+';';const scraper=load('src/scraper.ts',async url=>{calls.push(url);return new Response(html)});let r=await scraper.getPlaceList(query,{limit:1});assert.deepEqual(Array.from(r,x=>[x.placeId,x.rank]),[['1',1]]);assert.equal(calls.length,1);assert.equal(new URL(calls[0]).hostname,'pcmap.place.naver.com');console.log('PASS getPlaceList normal HTML entry point and limit');console.log((count+1)+' ordered-list tests passed; synthetic fixtures, zero external requests');})().catch(e=>{console.error(e);process.exitCode=1});
