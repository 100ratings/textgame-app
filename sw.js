const CACHE='textgame-app-v2.1.1';
const scope=new URL(self.registration.scope);
const assets=['index.html','app.js?v=2.1.1','drive.js?v=2.1.1','data.txt','manifest.json','apple-touch-icon.png','favicon-32x32.png','favicon-16x16.png','android-chrome-192x192.png','android-chrome-512x512.png'];
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(async c=>{
  await c.addAll(assets.slice(0,4).map(x=>new Request(new URL(x,scope),{cache:'reload'})));
  await Promise.allSettled(assets.slice(4).map(x=>c.add(new URL(x,scope))));
})));
self.addEventListener('message',e=>{if(e.data?.type==='SKIP_WAITING')self.skipWaiting();});
self.addEventListener('activate',e=>e.waitUntil((async()=>{for(const key of await caches.keys())if(key.startsWith('textgame-app-')&&key!==CACHE)await caches.delete(key);await self.clients.claim();})()));
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  if(e.request.method!=='GET'||u.origin!==scope.origin||!u.pathname.startsWith(scope.pathname)||u.pathname.endsWith('/version.json'))return;
  const nav=e.request.mode==='navigate';
  const canonical=nav?new URL('index.html',scope):new URL(u.pathname,scope);
  if(!nav&&/\/(app|drive)\.js$/.test(u.pathname))canonical.search=u.search;
  e.respondWith((async()=>{
    const c=await caches.open(CACHE);
    try{const r=await fetch(e.request,{cache:'no-store'});if(r.ok){await c.put(canonical,r.clone());return r;}throw Error('network');}catch{const saved=await c.match(canonical);return saved||new Response('Offline',{status:503});}
  })());
});
