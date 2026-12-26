import test from 'node:test'
import assert from 'node:assert/strict'
import {serve} from '../lib/backend.mjs'
import {sqliteStore,supabaseStore} from '../lib/storage.mjs'
import {spawn} from 'node:child_process'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
const code='test-owner-code-123456789',origin='https://example.test'
const auth=(nick,password='test-password-123',code='')=>({nick,password,code})
function mockSupabase(){
 const map=new Map()
 return async (url,opt)=>{
  const p=new URL(url).searchParams,k=p.get('key')?.slice(3),version=p.get('version')?.slice(3),method=opt.method
  assert.equal(opt.headers.apikey,'sb_secret_test')
  assert.equal(opt.headers.Authorization,undefined)
  const row=map.get(k)
  if(method==='GET')return Response.json(row?[structuredClone(row)]:[])
  if(method==='DELETE'){map.delete(k);return new Response(null,{status:204})}
  const b=JSON.parse(opt.body)
  if(method==='PATCH'){if(!row||row.version!==version)return Response.json([]);const v={...row,...b};map.set(k,v);return Response.json([v])}
  if(method==='POST'){if(opt.headers.Prefer.includes('ignore-duplicates')&&map.has(b.key))return Response.json([]);map.set(b.key,b);return Response.json([b])}
  throw Error('Unexpected '+method)
 }
}
async function exercise(store){
 let ip=0
 const call=async(path,data,cookie='',foreign=false)=>{
   const r=await serve(new Request(origin+'/api/'+path,{method:data===undefined?'GET':'POST',headers:{Origin:foreign?'https://foreign.test':origin,Cookie:cookie,'Content-Type':'application/json'},body:data===undefined?undefined:JSON.stringify(data)}),{store,ownerCode:code,ip:'test-'+ip})
   return {status:r.status,cookie:r.headers.get('set-cookie')?.split(';')[0],data:await r.json()}
 }
 assert.equal((await call('state')).data.me,-1)
 let o=await call('register',auth('Mika','owner-pass-123',code));assert.equal(o.status,200);assert.ok(o.cookie);ip++
 let [u,v]=await Promise.all([call('register',auth('TestAlpha')),call('register',auth('TestBeta'))]);assert.equal(u.status,200);assert.equal(v.status,200);ip++
 let us=(await call('state',undefined,u.cookie)).data,vs=(await call('state',undefined,v.cookie)).data,ui=us.me,vi=vs.me
 assert.equal(us.db.u[ui].r,8);assert.equal(us.db.u[0].r,0);assert.equal(us.db.u[ui].hash,undefined);assert.notEqual(ui,vi)
 assert.equal((await call('register',auth('Mika','bad-password',code))).status,400)
 assert.equal((await call('register',auth('testalpha'))).status,400)
 assert.equal((await call('login',auth('TestAlpha','wrong-pass'))).status,401)
 assert.equal((await call('login',auth('TestAlpha'))).status,200)
 assert.equal((await call('action',{type:'moderate',id:0,k:0,t:-1},u.cookie)).status,403)
 assert.equal((await call('action',{type:'ticket',topic:1,text:'problem'},u.cookie,true)).status,403)
 let t=await call('action',{type:'ticket',topic:1,text:'problem'},u.cookie);assert.equal(t.status,200);let ti=t.data.value
 assert.equal((await call('state',undefined,v.cookie)).data.db.t[ti],null)
 assert.equal((await call('action',{type:'message',ticket:true,id:ti,text:'private'},v.cookie)).status,403)
 assert.equal((await call('action',{type:'message',ticket:true,id:ti,text:'answer'},o.cookie)).status,200)
 assert.equal((await call('state',undefined,u.cookie)).data.db.t[ti].m.length,2)
 assert.equal((await call('action',{type:'message',ticket:false,id:vi,text:'DM'},u.cookie)).status,200)
 assert.equal(Object.values((await call('state',undefined,v.cookie)).data.db.dm)[0][0][1],'DM')
 assert.equal(Object.keys((await call('state',undefined,o.cookie)).data.db.dm).length,0)
 assert.equal((await call('action',{type:'moderate',id:ui,k:5,role:4,t:-1},o.cookie)).status,200)
 assert.equal((await call('state',undefined,u.cookie)).data.db.u[ui].r,4)
 assert.equal((await call('action',{type:'moderate',id:vi,k:0,t:-1},u.cookie)).status,403)
 assert.equal((await call('action',{type:'moderate',id:vi,k:1,t:-1},u.cookie)).status,200)
 assert.equal((await call('action',{type:'message',ticket:false,id:ui,text:'blocked'},v.cookie)).status,403)
 assert.equal((await call('action',{type:'moderate',id:vi,k:8,t:-1},o.cookie)).status,200)
 assert.equal((await call('action',{type:'message',ticket:false,id:ui,text:'back'},v.cookie)).status,200)
 assert.equal((await call('action',{type:'order',item:0,term:0,nick:'TestBeta',free:true},v.cookie)).status,403)
 assert.equal((await call('action',{type:'order',item:0,term:0,nick:'TestBeta',free:false},v.cookie)).status,403)
 assert.equal((await call('action',{type:'order',item:0,term:0,nick:'Mika',free:false},o.cookie)).status,403)
 assert.equal((await call('state',undefined,v.cookie)).data.db.u[vi].vip,undefined)
 assert.equal((await call('action',{type:'order',item:0,term:0,nick:'TestBeta',free:true},o.cookie)).status,200)
 assert.equal((await call('state',undefined,v.cookie)).data.db.u[vi].vip,'VIP')
 assert.equal((await call('action',{type:'moderate',id:ui,k:2,t:ti},o.cookie)).status,200)
 assert.equal((await call('action',{type:'message',ticket:true,id:ti,text:'closed'},u.cookie)).status,403)
 assert.equal((await call('action',{type:'moderate',id:vi,k:0,t:-1},o.cookie)).status,200)
 assert.equal((await call('action',{type:'order',item:4,term:0,nick:'TestBeta',free:false},v.cookie)).status,403)
 assert.equal((await call('state',undefined,v.cookie)).data.db.u[vi].ban,true)
 assert.equal((await call('action',{type:'message',ticket:false,id:ui,text:'banned'},v.cookie)).status,403)
 assert.equal((await call('action',{type:'moderate',id:vi,k:7,t:-1},o.cookie)).status,200)
 // Project team members share founder privileges; the founder and equal-ranked peers stay protected.
 assert.equal((await call('action',{type:'moderate',id:vi,k:5,role:9,t:-1},o.cookie)).status,200)
 assert.equal((await call('state',undefined,v.cookie)).data.db.u[vi].r,9)
 assert.ok((await call('state',undefined,v.cookie)).data.db.t[ti])
 assert.equal((await call('action',{type:'moderate',id:ui,k:0,t:-1},v.cookie)).status,200)
 assert.equal((await call('action',{type:'moderate',id:ui,k:7,t:-1},v.cookie)).status,200)
 assert.equal((await call('action',{type:'moderate',id:ui,k:1,t:-1},v.cookie)).status,200)
 assert.equal((await call('action',{type:'moderate',id:ui,k:8,t:-1},v.cookie)).status,200)
 assert.equal((await call('action',{type:'order',item:1,term:0,nick:'TestAlpha',free:true},v.cookie)).status,200)
 assert.equal((await call('state',undefined,u.cookie)).data.db.u[ui].vip,'Premium')
 assert.equal((await call('action',{type:'moderate',id:ui,k:4,role:1,t:-1},v.cookie)).status,200)
 assert.equal((await call('action',{type:'moderate',id:vi,k:4,role:7,t:-1},u.cookie)).status,403)
 assert.equal((await call('action',{type:'moderate',id:7,k:4,role:9,t:-1},u.cookie)).status,403)
 assert.equal((await call('action',{type:'moderate',id:ui,k:3,t:-1},v.cookie)).status,200)
 assert.equal((await call('action',{type:'moderate',id:ui,k:5,role:9,t:-1},v.cookie)).status,200)
 for (const k of [0,1,3,4,5]) assert.equal((await call('action',{type:'moderate',id:0,k,role:7,t:-1},v.cookie)).status,403)
 assert.equal((await call('action',{type:'moderate',id:ui,k:3,t:-1},v.cookie)).status,403)
 assert.equal((await call('action',{type:'moderate',id:vi,k:3,t:-1},o.cookie)).status,200)
 assert.equal((await call('state',undefined,v.cookie)).data.db.u[vi].r,8)
 assert.equal((await call('action',{type:'order',item:0,term:0,nick:'TestBeta',free:true},v.cookie)).status,403)
 assert.equal((await call('action',{type:'moderate',id:ui,k:4,role:4,t:-1},o.cookie)).status,200)
 assert.equal((await call('state',undefined,u.cookie)).data.db.u[ui].r,4)
 assert.equal((await call('state',undefined,o.cookie)).data.db.u[0].r,0)
 assert.equal((await call('logout',{},u.cookie)).status,200)
 assert.equal((await call('state',undefined,u.cookie)).data.me,-1)
}
test('SQLite: регистрация, вход, владелец, роли, донат, тикеты, личные сообщения, мут, бан, выход',async()=>{let store=await sqliteStore(':memory:');try{await exercise(store)}finally{store.close()}})
test('Supabase REST adapter: те же проверки на имитаторе PostgREST',async()=>{await exercise(supabaseStore('https://example.supabase.co','sb_secret_test',mockSupabase()))})
test('HTTP: главная страница, статические файлы и API',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'grim-test-')),port=19377,clientOrigin='http://localhost:'+port
 const child=spawn(process.execPath,['server.mjs'],{env:{...process.env,PORT:String(port),HOST:'127.0.0.1',PUBLIC_URL:clientOrigin,DATA_DIR:dir,NODE_ENV:'test',OWNER_SETUP_CODE:code,RENDER:'false',RENDER_EXTERNAL_URL:'',SUPABASE_URL:'',SUPABASE_SERVICE_ROLE_KEY:''},stdio:['ignore','pipe','pipe']})
 try{
  let up=false;for(let i=0;i<60;i++){try{let r=await fetch(clientOrigin+'/health');if(r.ok){up=true;break}}catch{}await new Promise(r=>setTimeout(r,100))}
  assert.ok(up,'HTTP server started')
  let page=await fetch(clientOrigin);assert.match(await page.text(),/GrimMine Network/);assert.equal(page.status,200)
  let art=await fetch(clientOrigin+'/adventure.webp');assert.equal(art.headers.get('content-type'),'image/webp')
  let state=await fetch(clientOrigin+'/api/state');assert.equal((await state.json()).me,-1)
  const reg=await fetch(clientOrigin+'/api/register',{method:'POST',headers:{Origin:clientOrigin,'Content-Type':'application/json'},body:JSON.stringify(auth('Mika','owner-pass-123',code))});assert.equal(reg.status,200);assert.ok(reg.headers.get('set-cookie'))
 }finally{child.kill();await new Promise(r=>child.once('exit',r));await rm(dir,{recursive:true,force:true})}
})
