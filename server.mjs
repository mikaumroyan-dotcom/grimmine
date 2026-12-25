import {createServer} from 'node:http'
import {readFileSync,mkdirSync,existsSync,writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {dirname,resolve} from 'node:path'
import {randomBytes} from 'node:crypto'
import {serve} from './lib/backend.mjs'
import {supabaseStore,sqliteStore} from './lib/storage.mjs'
const root=dirname(fileURLToPath(import.meta.url))
const production=process.env.RENDER==='true'||process.env.NODE_ENV==='production'||!!process.env.RENDER_EXTERNAL_URL
const port=Number(process.env.PORT||8080)
const host=process.env.HOST||(production?'0.0.0.0':'127.0.0.1')
const publicUrl=new URL(process.env.PUBLIC_URL||process.env.RENDER_EXTERNAL_URL||'http://localhost:'+port)
const urlLocal=publicUrl.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(publicUrl.hostname)
if(production&&publicUrl.protocol!=='https:')throw Error('PUBLIC_URL должен быть HTTPS')
if(!production&&!urlLocal&&publicUrl.protocol!=='https:')throw Error('Для публичного сайта укажите HTTPS')
if(!Number.isInteger(port)||port<1||port>65535)throw Error('Неверный PORT')
if(publicUrl.pathname!=='/'||publicUrl.search||publicUrl.hash||publicUrl.username||publicUrl.password)throw Error('Некорректный PUBLIC_URL')
const supabaseUrl=process.env.SUPABASE_URL,secret=process.env.SUPABASE_SERVICE_ROLE_KEY
let store,ownerCode=process.env.OWNER_SETUP_CODE||''
if(supabaseUrl||secret||production){
  if(!supabaseUrl||!secret)throw Error('Укажите SUPABASE_URL и SUPABASE_SERVICE_ROLE_KEY')
  store=supabaseStore(supabaseUrl,secret)
  if(ownerCode&&ownerCode.length<16)throw Error('OWNER_SETUP_CODE должен содержать минимум 16 символов')
  if(!ownerCode&&!((await store.get('state'))?.state?.u[0]?.hash))throw Error('Укажите OWNER_SETUP_CODE для первой регистрации владельца')
  await store.get('state') // fail fast if schema/key is wrong
}else{
  const dir=resolve(process.env.DATA_DIR||resolve(root,'data'));mkdirSync(dir,{recursive:true,mode:0o700});store=await sqliteStore(resolve(dir,'grim.sqlite'))
  const f=resolve(dir,'owner-code.txt'),claimed=(await store.get('state'))?.state?.u[0]?.hash
  if(!ownerCode&&!claimed){if(!existsSync(f))writeFileSync(f,randomBytes(24).toString('base64url'),{mode:0o600});ownerCode=readFileSync(f,'utf8').trim();console.log('Одноразовый код владельца: '+ownerCode)}
}
const html=readFileSync(resolve(root,'public/index.html')),art=readFileSync(resolve(root,'public/adventure.webp'))
const security={'X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin','X-Frame-Options':'DENY'}
if(!urlLocal)security['Strict-Transport-Security']='max-age=31536000'
const server=createServer(async(req,res)=>{
 try{
  if(!req.url?.startsWith('/')||req.url.startsWith('//')){res.writeHead(400);return res.end()}
  const u=new URL(req.url,publicUrl)
  if(req.method==='GET'||req.method==='HEAD'){
    let file=u.pathname==='/'?html:u.pathname==='/adventure.webp'?art:null
    if(file){res.writeHead(200,{...security,'Content-Type':u.pathname==='/'?'text/html; charset=utf-8':'image/webp','Cache-Control':u.pathname==='/'?'no-cache':'public,max-age=86400'});return res.end(req.method==='HEAD'?undefined:file)}
    if(u.pathname==='/health'){await store.get('state');res.writeHead(200,{'Content-Type':'text/plain'});return res.end('OK')}
  }
  if(!u.pathname.startsWith('/api/')){res.writeHead(404);return res.end('Not found')}
  if(!['GET','POST'].includes(req.method)){res.writeHead(405);return res.end()}
  const chunks=[];let bytes=0;for await(const chunk of req){bytes+=chunk.length;if(bytes>8192){res.writeHead(413,{'Connection':'close'});return res.end('Request too large')}chunks.push(chunk)}
  const headers=new Headers();for(const [k,v] of Object.entries(req.headers))if(v!==undefined)headers.set(k,Array.isArray(v)?v.join(', '):v)
  const remote=req.socket.remoteAddress||'unknown'
  const forwarded=(production||process.env.TRUST_LOCAL_PROXY==='1')?String(req.headers['x-forwarded-for']||'').split(',').at(-1).trim():''
  const request=new Request(u,{method:req.method,headers,body:req.method==='POST'?Buffer.concat(chunks):undefined})
  const response=await serve(request,{store,ownerCode,ip:forwarded||remote})
  const resultHeaders={...security,...Object.fromEntries(response.headers.entries())}
  if(urlLocal&&resultHeaders['set-cookie'])resultHeaders['set-cookie']=resultHeaders['set-cookie'].replace(/; Secure(?=;)/,'')
  res.writeHead(response.status,resultHeaders);res.end(Buffer.from(await response.arrayBuffer()))
 }catch(err){console.error('Server:',err.message);if(!res.headersSent)res.writeHead(503,{'Content-Type':'application/json'});res.end(JSON.stringify({error:'Сервис временно недоступен. Проверьте базу данных.'}))}
})
server.listen(port,host,()=>console.log('GrimMine Network: '+publicUrl.origin))
