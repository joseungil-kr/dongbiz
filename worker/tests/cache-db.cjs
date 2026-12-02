const { DatabaseSync } = require('node:sqlite');
// Real SQLite for the D1 cache/counter SQL. No remote binding.
function cacheDB() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(require('node:fs').readFileSync(require('node:path').join(__dirname,'../schema.sql'),'utf8'));
  sqlite.exec('CREATE TABLE IF NOT EXISTS edge_cache(cache_key TEXT PRIMARY KEY,value TEXT NOT NULL,expires_at INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS edge_counters(counter_key TEXT PRIMARY KEY,count INTEGER NOT NULL,expires_at INTEGER NOT NULL);');
  const db = { prepare(sql) {
    let args=[];
    return { bind(...a){args=a;return this;}, async first(){return sqlite.prepare(sql).get(...args)||null;}, async all(){return {results:sqlite.prepare(sql).all(...args)};}, async run(){return {success:true,meta:sqlite.prepare(sql).run(...args)};} };
  }, async batch(stmts){return Promise.all(stmts.map(s=>s.run()));},
  async put(key,value){sqlite.prepare('INSERT OR REPLACE INTO edge_cache VALUES(?,?,?)').run(key,value,Math.floor(Date.now()/1000)+86400);},
  values: {
    entries(){return new Map([...sqlite.prepare('SELECT cache_key AS k,value AS v FROM edge_cache').all(),...sqlite.prepare('SELECT counter_key AS k,CAST(count AS TEXT) AS v FROM edge_counters').all()].map(r=>[r.k,r.v])).entries();},
    keys(){return [...this.entries()].map(r=>r[0])[Symbol.iterator]();},
    has(key){return [...this.keys()].includes(key);},
    delete(key){return sqlite.prepare('DELETE FROM edge_cache WHERE cache_key=?').run(key).changes>0;},
  }};
  return db;
}
module.exports={cacheDB};
