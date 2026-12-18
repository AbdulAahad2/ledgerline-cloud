'use strict';
// SQLite for the desktop edition: the same small interface as the PostgreSQL adapter — prepare(sql).get/all/run, exec, tx — and the
// pg-style query(sql, params) the company-data code uses, so one Store works on both. Files live beside the app's data.
const { DatabaseSync } = require('node:sqlite'), { AsyncLocalStorage } = require('node:async_hooks');
const norm = v => v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v;
const fromPg = sql => sql.replace(/\$(\d+)/g, '?');       // company-data queries are written with $1, $2 …
class SqliteDb {
  constructor(file){
    this.d = new DatabaseSync(file); this.d.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
    this.als = new AsyncLocalStorage(); this.lock = Promise.resolve();
  }
  prepare(sql){ const st = () => this.d.prepare(sql);
    return { get:async (...a) => st().get(...a.map(norm)) || undefined, all:async (...a) => st().all(...a.map(norm)), run:async (...a) => ({ changes:Number(st().run(...a.map(norm)).changes) }) }; }
  async exec(sql){ this.d.exec(sql); }
  async query(sql, params){
    const s = this.d.prepare(fromPg(sql)), p = (params || []).map(norm);
    if(/^\s*(select|with|pragma)\b/i.test(sql)) return { rows:s.all(...p), rowCount:0 };
    return { rows:[], rowCount:Number(s.run(...p).changes) };
  }
  async tx(fn){                                   // one transaction at a time on this file; a sign-up happens completely or not at all
    if(this.als.getStore()) return fn();
    const prev = this.lock; let release; this.lock = new Promise(r => { release = r; }); await prev;
    try{ return await this.als.run(true, async()=>{ this.d.exec('BEGIN IMMEDIATE'); try{ const r = await fn(); this.d.exec('COMMIT'); return r; } catch(e){ try{ this.d.exec('ROLLBACK'); }catch(_){} throw e; } }); }
    finally{ release(); }
  }
  async end(){ try{ this.d.close(); }catch(e){} }
}
module.exports = { SqliteDb };
