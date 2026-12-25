import { randomUUID } from 'node:crypto'
export function supabaseStore(url,key,fetcher=fetch){
  const base=new URL(url)
  if(base.protocol!=='https:'||base.pathname!=='/'||base.search||base.hash)throw Error('SUPABASE_URL должен быть HTTPS URL проекта')
  if(typeof key!=='string'||!(key.startsWith('sb_secret_')||key.split('.').length===3))throw Error('SUPABASE_SERVICE_ROLE_KEY: нужен secret или legacy service_role key')
  const endpoint=new URL('/rest/v1/grim_kv',base)
  const headers={apikey:key,'Content-Type':'application/json',Accept:'application/json'}
  if(!key.startsWith('sb_secret_')) headers.Authorization='Bearer '+key
  async function call(method,params,body,prefer){
    const dest=new URL(endpoint);dest.search=new URLSearchParams(params).toString()
    const r=await fetcher(dest,{method,headers:{...headers,...(prefer?{Prefer:prefer}:{})},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(12000)})
    if(!r.ok){console.error('Supabase HTTP '+r.status);throw Error('Ошибка подключения к базе данных: '+r.status)}
    return r.status===204?null:await r.json()
  }
  async function getWithMetadata(k){const rows=await call('GET',{key:'eq.'+k,select:'data,version',limit:'1'});return rows.length?{data:rows[0].data,etag:rows[0].version}:null}
  return {
    getWithMetadata,
    async get(k){return (await getWithMetadata(k))?.data??null},
    async setJSON(k,data,opts={}){
      const version=randomUUID()
      const rows=opts.onlyIfMatch
        ? await call('PATCH',{key:'eq.'+k,version:'eq.'+opts.onlyIfMatch},{data,version},'return=representation')
        : await call('POST',{on_conflict:'key'},{key:k,data,version},'return=representation,resolution='+(opts.onlyIfNew?'ignore-duplicates':'merge-duplicates'))
      return {modified:rows.length===1}
    },
    async delete(k){await call('DELETE',{key:'eq.'+k},undefined,'return=minimal')}
  }
}
export async function sqliteStore(filename){
  const {DatabaseSync}=await import('node:sqlite')
  const db=new DatabaseSync(filename)
  db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS grim_kv (key TEXT PRIMARY KEY, data TEXT NOT NULL, version TEXT NOT NULL)')
  async function getWithMetadata(k){const v=db.prepare('SELECT data,version FROM grim_kv WHERE key=?').get(k);return v?{data:JSON.parse(v.data),etag:v.version}:null}
  return {getWithMetadata,async get(k){return (await getWithMetadata(k))?.data??null},async setJSON(k,data,opts={}){
    const raw=JSON.stringify(data),version=randomUUID();let r
    if(opts.onlyIfMatch)r=db.prepare('UPDATE grim_kv SET data=?,version=? WHERE key=? AND version=?').run(raw,version,k,opts.onlyIfMatch)
    else if(opts.onlyIfNew)r=db.prepare('INSERT OR IGNORE INTO grim_kv VALUES(?,?,?)').run(k,raw,version)
    else r=db.prepare('INSERT INTO grim_kv VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data,version=excluded.version').run(k,raw,version)
    return {modified:r.changes===1}
  },async delete(k){db.prepare('DELETE FROM grim_kv WHERE key=?').run(k)},close(){db.close()}}
}
