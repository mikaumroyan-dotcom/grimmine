const seed=()=>({u:'Mika NightFox Ember Frost Neo AlexSky IronWolf Aqua PixelMax EnderKit Steve77'.split(' ').map((n,i)=>({n,r:Math.min(i,8),ban:i===10,mute:i===9})),dm:{},t:['Купил VIP, но префикс не появился. Можете проверить?','На спавне сломали мою постройку. Есть скриншоты.','Прошу пересмотреть бан за использование X-Ray.'].map((s,i)=>({a:i+8,h:i,m:[[i+8,s,Date.now()-600000*(i+1)]]}))})
const enc=new TextEncoder(),hex=b=>Array.from(new Uint8Array(b),c=>c.toString(16).padStart(2,'0')).join(''),random=()=>hex(crypto.getRandomValues(new Uint8Array(32))),sha=async s=>hex(await crypto.subtle.digest('SHA-256',enc.encode(s))),pw=async(p,s)=>hex(await crypto.subtle.deriveBits({name:'PBKDF2',salt:enc.encode(s),iterations:600000,hash:'SHA-256'},await crypto.subtle.importKey('raw',enc.encode(p),'PBKDF2',false,['deriveBits']),256))
const json=(o,s=200,headers={})=>new Response(JSON.stringify(o),{status:s,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',...headers}})
const bad=(s,code=400)=>{throw Object.assign(new Error(s),{status:code})}
const token=r=>r.headers.get('cookie')?.match(/(?:^|;\s*)grim_session=([a-f0-9]{64})(?:;|$)/)?.[1]
const sid=async(r,e)=>{const t=token(r);if(!t)return -1;const k='session/'+await sha(t),a=await e.store.get(k,{type:'json',consistency:'strong'});if(!a)return -1;if(a.expires<=Date.now()){await e.store.delete(k);return -1}return a.uid}
const cookie=(v,age)=>'grim_session='+v+'; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age='+age
async function session(e,uid){let t=random();await e.store.setJSON('session/'+await sha(t),{uid,expires:Date.now()+604800000});return cookie(t,604800)}
async function read(e){let a=await e.store.getWithMetadata('state',{type:'json',consistency:'strong'});if(!a){await e.store.setJSON('state',{rev:0,state:seed()},{onlyIfNew:true});a=await e.store.getWithMetadata('state',{type:'json',consistency:'strong'})}return {...a.data,etag:a.etag}}
async function update(e,fn){for(let tries=0;tries<8;tries++){let {rev,state,etag}=await read(e),value=await fn(state);let result=await e.store.setJSON('state',{rev:rev+1,state},{onlyIfMatch:etag});if(result.modified)return {rev:rev+1,state,value}}bad('Повторите действие',409)}
// Roles 0 (founder) and 9 (project team) share owner permissions. The founder is protected from peer moderation.
const rank=(s,i)=>s.u[i]?.r===9?0:(s.u[i]?.r??8),staff=(s,i)=>i>=0&&rank(s,i)<6&&!s.u[i].ban,limits=[1,5,2,1,1,0,0,0,0]
function can(s,me,i,k){return staff(s,me)&&rank(s,me)<=limits[k]&&(k===2||k>=6||rank(s,i)>rank(s,me)||(s.u[me].r===0&&s.u[i].r===9))&&(k!==5||rank(s,i)===8)&&(![3,4].includes(k)||rank(s,i)<8)}
function visible(s,me,rev){return {me,rev,db:{u:s.u.map(({hash,salt,...u})=>({...u,registered:!!hash})),dm:Object.fromEntries(Object.entries(s.dm).filter(([k])=>me>=0&&k.split(':').includes(String(me)))),t:s.t.map(t=>me>=0&&(t.a===me||staff(s,me))?t:null)}}}
const int=(x,min,max)=>Number.isInteger(x)&&x>=min&&x<=max
const msg=s=>typeof s==='string'&&s.trim().length>0&&s.length<=2000
async function throttle(r,e){let k='rate/'+await sha(e.ip||'unknown'),now=Date.now();for(let i=0;i<8;i++){let a=await e.store.getWithMetadata(k,{type:'json',consistency:'strong'});let data=!a||a.data.until<now?{hits:1,until:now+600000}:{hits:a.data.hits+1,until:a.data.until};if(data.hits>12)bad('Слишком много попыток. Повторите через 10 минут.',429);let saved=await e.store.setJSON(k,data,a?{onlyIfMatch:a.etag}:{onlyIfNew:true});if(saved.modified)return}bad('Повторите через минуту',429)}
async function handler(r,e){
 let path=new URL(r.url).pathname;
 if(!path.startsWith('/api/'))return new Response('Not Found',{status:404})
 if(path==='/api/state'&&r.method==='GET'){let me=await sid(r,e),{state,rev}=await read(e);return json(visible(state,me,rev))}
 if(r.method!=='POST'||r.headers.get('Origin')!==new URL(r.url).origin)bad('Запрос отклонён',403)
 let raw=await r.text();if(raw.length>6000)bad('Слишком большой запрос',413);let b;try{b=JSON.parse(raw)}catch{bad('Неверный запрос')}
 if(!b||typeof b!=='object'||Array.isArray(b))bad('Неверный запрос')
 if(path==='/api/logout'){let t=token(r);if(t)await e.store.delete('session/'+await sha(t));return json({ok:true},200,{'Set-Cookie':cookie('',0)})}
 if(path==='/api/login'||path==='/api/register'){
  await throttle(r,e)
  if(typeof b.nick!=='string'||!/^\w{3,16}$/.test(b.nick)||typeof b.password!=='string'||b.password.length<8||b.password.length>128)bad('Ник: 3–16 латинских букв, цифр или _. Пароль: 8–128 символов.')
  let name=b.nick.toLowerCase(); 
  if(path==='/api/login'){
   let {state}=await read(e),i=state.u.findIndex(u=>u.n.toLowerCase()===name),u=state.u[i],h=await pw(b.password,u?.salt||'invalid-salt');if(!u?.hash||h!==u.hash)bad('Неверный ник или пароль',401);return json({ok:true},200,{'Set-Cookie':await session(e,i)})
  }
  let salt=random(),hash=await pw(b.password,salt),ownerCode=typeof b.code==='string'&&b.code.length<=128&&e.ownerCode&&e.ownerCode.length>=16&&await sha(b.code.trim())===await sha(e.ownerCode)
  let {value:i}=await update(e,s=>{let i=s.u.findIndex(u=>u.n.toLowerCase()===name);if(ownerCode){if(s.u[0].hash)bad('Владелец уже зарегистрирован');if(i!==0&&i!==-1)bad('Ник занят');s.u[0]={...s.u[0],n:b.nick,hash,salt};return 0}if(b.code)bad('Неверный код владельца');if(i!==-1)bad('Ник уже занят');s.u.push({n:b.nick,r:8,hash,salt});return s.u.length-1})
  return json({ok:true},200,{'Set-Cookie':await session(e,i)})
 }
 let me=await sid(r,e);if(me<0)bad('Войдите в аккаунт',401)
 if(path!=='/api/action')bad('Не найдено',404)
 let {state,rev,value}=await update(e,s=>{
  let u=s.u[me];if(!u?.hash)bad('Войдите в аккаунт',401)
  if(b.type==='ticket'){
   if(!int(b.topic,0,3)||!msg(b.text))bad('Введите описание');s.t.push({a:me,h:b.topic,m:[[me,b.text.trim(),Date.now()]]});return s.t.length-1
  }
  if(b.type==='message'){
   if(u.ban||u.mute)bad('Отправка сообщений отключена',403);if(!msg(b.text))bad('Введите сообщение')
   if(b.ticket===true){if(!int(b.id,0,s.t.length-1))bad('Нет доступа',403);let t=s.t[b.id];if(!t||t.done||!(t.a===me||staff(s,me)))bad('Нет доступа',403);t.m.push([me,b.text.trim(),Date.now()])}
   else{if(!int(b.id,0,s.u.length-1))bad('Игрок не найден');let key=[me,b.id].sort().join(':');(s.dm[key]??=[]).push([me,b.text.trim(),Date.now()])}return
  }
  if(b.type==='moderate'){
   let {id:i,k,t,role}=b;if(!int(i,0,s.u.length-1)||!int(k,0,8)||!can(s,me,i,k))bad('Недостаточно прав',403);let target=s.u[i]
   if(k===2){if(!s.t[t]||s.t[t].a!==i)bad('Заявка не найдена');s.t[t].done=true}
   if(k===3)target.r=8
   if(k===4||k===5){if(!(int(role,rank(s,me)+1,7)||(role===9&&rank(s,me)===0)))bad('Недостаточно прав',403);target.r=role}
   if([0,1,7,8].includes(k))target[k===0||k===7?'ban':'mute']=k<2
   return
  }
  if(b.type==='order'){
   if(typeof b.free!=='boolean')bad('Неверный заказ');
   if(!b.free)bad('Покупки временно недоступны',403);
   let {item,term,nick,free}=b;if(!int(item,0,5)||!int(term,0,2)||typeof nick!=='string')bad('Неверный заказ')
   if(rank(s,me)!==0||u.ban)bad('Недостаточно прав',403);let target=s.u.find(x=>x.n.toLowerCase()===nick.toLowerCase())
   if(!target)bad('Игрок не найден');
   if(item>=4){let k=item===4?'ban':'mute';if(!target[k])bad('Активного наказания нет');target[k]=false}else{target.vip=['VIP','Premium','Legend','Grim Lord'][item];target.end=term===2?0:Date.now()+[30,90][term]*86400000}return
  }
  bad('Неизвестное действие')
 });return json({...visible(state,me,rev),value})
}
export async function serve(r,e){try{return await handler(r,e)}catch(err){if(!err.status)console.error(err.message);return json({error:err.status?err.message:'Ошибка сервера. Повторите позже.'},err.status||500)}}
