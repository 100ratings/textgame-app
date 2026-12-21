const ORIGIN='https://100ratings.github.io', APP=ORIGIN+'/textgame-app/', CALLBACK='https://textgame-backup.omentalistademian.workers.dev/callback';
const SCOPE='https://www.googleapis.com/auth/drive.appdata', D='https://www.googleapis.com/drive/v3/files', TOKEN='https://oauth2.googleapis.com/token';
const enc=new TextEncoder(),dec=new TextDecoder();
const b64=a=>btoa(String.fromCharCode(...a)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const unb64=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
const rand=()=>b64(crypto.getRandomValues(new Uint8Array(32)));
const digest=async s=>b64(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(s))));
async function key(env){return crypto.subtle.importKey('raw',unb64(env.SEAL_KEY),'AES-GCM',false,['encrypt','decrypt']);}
async function seal(value,env){const iv=crypto.getRandomValues(new Uint8Array(12));const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv},await key(env),enc.encode(JSON.stringify(value)));return b64(iv)+'.'+b64(new Uint8Array(encrypted));}
async function open(value,env){const [iv,c]=value.split('.');return JSON.parse(dec.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:unb64(iv)},await key(env),unb64(c))));}
const headers={'Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Vary':'Origin'};
function json(x,status=200){return Response.json(x,{status,headers});}
function page(s){return new Response('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><meta charset="utf-8"><title>TextGame</title><body style="font:18px system-ui;padding:32px;max-width:600px;margin:auto"><h1>TextGame</h1><p>'+s+'</p><a href="'+APP+'">Abrir TextGame no navegador</a><p>Se estiver usando o app instalado, volte para ele pela tela inicial.</p>',{headers:{'Content-Type':'text/html;charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",'Referrer-Policy':'no-referrer'}});}
async function token(env,params){const r=await fetch(TOKEN,{method:'POST',body:new URLSearchParams({client_id:env.GOOGLE_CLIENT_ID,client_secret:env.GOOGLE_CLIENT_SECRET,...params})});const t=await r.json();if(!r.ok)throw Error('Google authorization failed');return t;}
async function authorized(req,env){try{const bearer=req.headers.get('Authorization')||'';if(!bearer.startsWith('Bearer '))return null;const s=await open(bearer.slice(7),env);if(s.kind!=='session'||typeof s.refresh!=='string')return null;const t=await token(env,{grant_type:'refresh_token',refresh_token:s.refresh});return t.access_token;}catch{return null;}}
async function drive(url,access,init={}){const r=await fetch(url,{...init,headers:{...init.headers,Authorization:'Bearer '+access}});if(!r.ok)throw Error('Google Drive returned '+r.status);return r;}
function valid(d){return d?.schema===1&&typeof d.text==='string'&&d.text.trim()&&typeof d.original==='string'&&d.original.trim()&&Array.isArray(d.history)&&d.history.length<=5&&d.history.every(x=>typeof x.text==='string'&&x.text.trim());}

async function readHead(env){return await env.SYNC_DB.prepare('SELECT id,hash,created_at FROM sync_head WHERE singleton=1').first();}
async function currentHead(env,access){
  const current=await readHead(env);if(current)return current;
  const q=new URLSearchParams({spaces:'appDataFolder',q:"name contains 'textgame-backup-v1-' and trashed = false",fields:'files(id,createdTime)',orderBy:'createdTime desc',pageSize:'1'});
  const list=await (await drive(D+'?'+q,access)).json();
  const latest=list.files?.[0];if(!latest)return null;
  const d=await (await drive(D+'/'+encodeURIComponent(latest.id)+'?alt=media',access)).json();
  if(!valid(d))throw Error('Backup anterior inválido, sincronização pausada');
  await env.SYNC_DB.prepare('INSERT OR IGNORE INTO sync_head(singleton,id,hash,created_at) VALUES (1,?,?,?)').bind(latest.id,await digest(d.text),latest.createdTime).run();
  return await readHead(env);
}
async function createSnapshot(access,raw){
  const name='textgame-backup-v1-'+new Date().toISOString()+'-'+crypto.randomUUID()+'.json',boundary='tg-'+rand();
  const meta={name,parents:['appDataFolder'],mimeType:'application/json'};
  const body='--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+JSON.stringify(meta)+'\r\n--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+raw+'\r\n--'+boundary+'--\r\n';
  return await (await drive('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,createdTime,name',access,{method:'POST',headers:{'Content-Type':'multipart/related; boundary='+boundary},body})).json();
}

export default {async fetch(req,env){
  const u=new URL(req.url),p=u.pathname;
  if(p==='/health')return json({ok:true,service:'textgame-backup',sync:2});
  if(p==='/callback'){
    try{
      const state=await open(u.searchParams.get('state')||'',env);
      if(state.kind!=='oauth'||Date.now()>state.exp)throw Error();
      if(!u.searchParams.get('code'))return page('Autorização cancelada. Volte ao app e tente novamente.');
      const t=await token(env,{grant_type:'authorization_code',code:u.searchParams.get('code'),redirect_uri:CALLBACK,code_verifier:state.pkce});
      if(!t.refresh_token||!t.scope?.split(' ').includes(SCOPE))throw Error();
      const session=await seal({kind:'session',refresh:t.refresh_token},env);
      await env.PAIR.put('pair:'+state.challenge,session,{expirationTtl:900});
      return page('Conta conectada! Volte ao TextGame para concluir a conexão.');
    }catch{return page('Não foi possível conectar ao Google. Volte ao app e tente novamente.');}
  }
  if(req.headers.get('Origin')!==ORIGIN)return json({error:'Origem inválida'},403);
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
  try{
    if(p==='/start'&&req.method==='POST'){
      const {challenge}=await req.json();if(typeof challenge!=='string'||!/^[-_A-Za-z0-9]{43}$/.test(challenge))return json({error:'Invalid challenge'},400);
      const pkce=rand(),state=await seal({kind:'oauth',challenge,pkce,exp:Date.now()+900000},env);
      const url=new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.search=new URLSearchParams({client_id:env.GOOGLE_CLIENT_ID,redirect_uri:CALLBACK,response_type:'code',scope:SCOPE,access_type:'offline',prompt:'consent',state,code_challenge:await digest(pkce),code_challenge_method:'S256'});
      return json({url:url.href});
    }
    if(p==='/pair'&&req.method==='POST'){
      const {verifier}=await req.json();if(typeof verifier!=='string'||!/^[-_A-Za-z0-9]{43}$/.test(verifier))return json({error:'Invalid verifier'},400);
      const k='pair:'+await digest(verifier),session=await env.PAIR.get(k);
      return json({session:session||null});
    }
    const access=await authorized(req,env);if(!access)return json({error:'Reconecte sua conta Google'},401);

    if(p==='/sync'&&req.method==='GET')return json({head:await currentHead(env,access)});
    if(p==='/sync'&&req.method==='POST'){
      const raw=await req.text();if(enc.encode(raw).byteLength>4000000)return json({error:'Backup muito grande'},413);
      let payload;try{payload=JSON.parse(raw);}catch{return json({error:'Backup inválido'},400);}
      const d=payload.document,base=payload.base;
      if(!valid(d)||(base!==null&&(typeof base!=='string'||!/^[-_A-Za-z0-9]+$/.test(base))))return json({error:'Backup inválido'},400);
      const hash=await digest(d.text),old=await currentHead(env,access);
      if(old?.hash===hash)return json({head:old});
      if((old?.id||null)!==base)return json({error:'Versão remota mudou',head:old},409);
      const created=await createSnapshot(access,JSON.stringify(d));
      if(!created.id)throw Error('Drive não confirmou o backup');
      const date=created.createdTime||new Date().toISOString();
      let changed;
      if(old){
        changed=await env.SYNC_DB.prepare('UPDATE sync_head SET id=?,hash=?,created_at=? WHERE singleton=1 AND id=?').bind(created.id,hash,date,base).run();
      }else{
        changed=await env.SYNC_DB.prepare('INSERT OR IGNORE INTO sync_head(singleton,id,hash,created_at) VALUES (1,?,?,?)').bind(created.id,hash,date).run();
      }
      if(changed.meta.changes!==1)return json({error:'Outra alteração chegou primeiro. Sua cópia foi preservada.',head:await readHead(env),savedId:created.id},409);
      return json({head:{id:created.id,hash,created_at:date}});
    }
    if(p==='/backups'&&req.method==='GET'){
      const q=new URLSearchParams({spaces:'appDataFolder',q:"name contains 'textgame-backup-v1-' and trashed = false",fields:'nextPageToken,files(id,name,createdTime,size)',orderBy:'createdTime desc',pageSize:'100'});
      const page=u.searchParams.get('page');if(page)q.set('pageToken',page);
      const r=await drive(D+'?'+q,access);return json(await r.json());
    }
    if(p==='/backups'&&req.method==='POST'){
      const raw=await req.text();if(enc.encode(raw).byteLength>4000000)return json({error:'Backup muito grande'},413);
      let d;try{d=JSON.parse(raw);}catch{return json({error:'Backup inválido'},400);}
      if(!valid(d))return json({error:'Backup inválido'},400);
      const name='textgame-backup-v1-'+new Date().toISOString()+'-'+crypto.randomUUID()+'.json',boundary='tg-'+rand();
      const meta={name,parents:['appDataFolder'],mimeType:'application/json'};
      const body='--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+JSON.stringify(meta)+'\r\n--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+raw+'\r\n--'+boundary+'--\r\n';
      const r=await drive('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,createdTime,name',access,{method:'POST',headers:{'Content-Type':'multipart/related; boundary='+boundary},body});
      return json(await r.json());
    }
    if(p==='/restore'&&req.method==='GET'){
      const id=u.searchParams.get('id');if(!id||!/^[-_A-Za-z0-9]+$/.test(id))return json({error:'ID inválido'},400);
      const m=await drive(D+'/'+encodeURIComponent(id)+'?fields=name,spaces',access);const info=await m.json();if(!info.name?.startsWith('textgame-backup-v1-')||!info.spaces?.includes('appDataFolder'))return json({error:'Cópia inválida'},403);
      const r=await drive(D+'/'+encodeURIComponent(id)+'?alt=media',access);const d=await r.json();if(!valid(d))return json({error:'Cópia inválida'},400);return json(d);
    }
    return json({error:'Not found'},404);
  }catch(e){return json({error:e.message.startsWith('Google Drive returned')?e.message:'Não foi possível concluir a operação'},502);}
}};
