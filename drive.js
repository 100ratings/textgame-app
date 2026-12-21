'use strict';
const DRIVE_API='https://textgame-backup.omentalistademian.workers.dev';
const DRIVE_KEY='textgame.drive.v1', PAIR_KEY='textgame.drive.pair.v1';
let driveState=null, pair=null, pairingTimer=null, backupTimer=null, busy=false, pending=false;
let driveMessage='', conflict=null, syncTimer=null;
function readDrive(){
  try{driveState=JSON.parse(localStorage.getItem(DRIVE_KEY)||'null');pair=JSON.parse(localStorage.getItem(PAIR_KEY)||'null');}catch{driveState=null;pair=null;}
}
function writeDrive(next){localStorage.setItem(DRIVE_KEY,JSON.stringify(next));driveState=next;}
function refreshDriveUI(){
  const connected=!!driveState?.session;
  $('tg-drive-connect').hidden=connected;
  $('tg-drive-now').hidden=!connected;
  $('tg-drive-restore').hidden=!connected;
  $('tg-drive-disconnect').hidden=!connected;
  $('tg-drive-resolve').hidden=!connected||!conflict;
  $('tg-sync-status').hidden=!connected;
  $('tg-sync-status').textContent=driveMessage;
  $('tg-drive-info').textContent=driveMessage||(connected?(driveState.ready?(driveState.lastDate?'Último backup confirmado: '+new Date(driveState.lastDate).toLocaleString('pt-BR'):'Conectado • aguardando backup'):'Conta conectada • sincronização pendente'):(pair?'Aguardando autorização no Google…':'Não conectado'));
}
const sayDrive=s=>{driveMessage=s;refreshDriveUI();};
const encode64=a=>btoa(String.fromCharCode(...a)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
async function hashDrive(s){return encode64(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))));}
async function requestDrive(path,method='GET',body=null,auth=true){
  const headers={};if(body!==null)headers['Content-Type']='application/json';
  if(auth&&driveState?.session)headers.Authorization='Bearer '+driveState.session;
  const response=await fetch(DRIVE_API+path,{method,headers,body:body===null?null:JSON.stringify(body),cache:'no-store'});
  const data=await response.json();
  if(!response.ok){const e=Error(data.error||'Falha de conexão');e.status=response.status;e.payload=data;if(response.status===401&&auth)sayDrive('Google Drive precisa ser reconectado. Seu repertório continua salvo neste aparelho.');throw e;}
  return data;
}
$('tg-drive-connect').onclick=async()=>{
  try{
    if(!doc)return alert('Aguarde o carregamento do repertório');
    const verifier=encode64(crypto.getRandomValues(new Uint8Array(32)));
    const result=await requestDrive('/start','POST',{challenge:await hashDrive(verifier)},false);
    pair={verifier,exp:Date.now()+900000};
    localStorage.setItem(PAIR_KEY,JSON.stringify(pair));
    const url=new URL(result.url);if(url.origin!=='https://accounts.google.com')throw Error('Endereço inválido');
    $('tg-drive-link').href=url.href;$('tg-drive-link').hidden=false;
    sayDrive('Toque em Autorizar no Google, depois volte ao TextGame');
    startPairing();
  }catch(e){sayDrive('Não foi possível iniciar a conexão: '+e.message);}
};
function startPairing(){if(pairingTimer)clearInterval(pairingTimer);if(pair){pairingTimer=setInterval(checkPair,5000);checkPair();}}
async function checkPair(){
  if(!pair||document.visibilityState==='hidden')return;
  if(Date.now()>pair.exp){pair=null;localStorage.removeItem(PAIR_KEY);clearInterval(pairingTimer);$('tg-drive-link').hidden=true;sayDrive('Autorização expirou. Conecte novamente.');return;}
  try{
    const {session}=await requestDrive('/pair','POST',{verifier:pair.verifier},false);
    if(!session)return;
    writeDrive({session,ready:false,lastHash:null,lastDate:null});
    pair=null;localStorage.removeItem(PAIR_KEY);clearInterval(pairingTimer);$('tg-drive-link').hidden=true;
    sayDrive('Conectado. Sincronizando…');
    scheduleBackup(0);
  }catch(e){sayDrive('Aguardando a conexão com o Google. Se necessário, volte e tente novamente.');}
}

function chooseSync(localHash,initial,base,remote){
  if(!remote)return base?'conflict':'push';
  if(localHash===remote.hash)return 'equal';
  if(base&&localHash===base)return 'pull';
  if(base&&remote.hash===base)return 'push';
  if(!base&&initial)return 'pull';
  return 'conflict';
}
function scheduleBackup(delay=1500){
  if(!driveState?.session)return;
  pending=true;clearTimeout(backupTimer);
  backupTimer=setTimeout(()=>syncNow(false),delay);
}
function editorOpen(){return !!($('tg-editor').open||$('tg-item-menu')?.open||$('tg-move-dialog')?.open||dragState);}
function sameLocal(snapshot){return doc===snapshot&&localStorage.getItem(KEY)===baseText&&!editorOpen();}
function markSynced(head){
  conflict=null;pending=false;
  if(driveState.syncBaseId!==head.id||driveState.syncBaseHash!==head.hash||!driveState.ready)writeDrive({...driveState,ready:true,syncBaseHash:head.hash,syncBaseId:head.id,lastHash:head.hash,lastDate:head.created_at});
  sayDrive('Sincronizado • '+new Date(head.created_at).toLocaleString('pt-BR'));
}
function conflictFound(head){
  conflict=head||{missing:true};pending=true;
  sayDrive('Conflito de versões: suas alterações estão salvas. Abra Ajustes para escolher qual versão manter.');
}
async function pushSnapshot(snapshot,head,session){
  const result=await requestDrive('/sync','POST',{base:head?.id||null,document:snapshot});
  if(driveState?.session!==session)return;
  if(!result.head?.id)throw Error('O Google não confirmou o backup');
  markSynced(result.head);
  if(doc!==snapshot)scheduleBackup();
}
async function downloadHead(head){
  const incoming=await requestDrive('/restore?id='+encodeURIComponent(head.id));
  if(!valid(incoming)||await hashDrive(incoming.text)!==head.hash)throw Error('Não foi possível validar o conteúdo da nuvem');
  return incoming;
}
async function pullSnapshot(snapshot,head,session,backupLocal=false){
  const incoming=await downloadHead(head);
  if(!sameLocal(snapshot)||driveState?.session!==session){pending=true;return;}
  if(backupLocal){
    const saved=await requestDrive('/backups','POST',snapshot);
    if(!saved.id)throw Error('Não foi possível proteger a versão local');
    if(!sameLocal(snapshot)||driveState?.session!==session){pending=true;return;}
  }
  if(!commit(incoming.text))throw Error('Não foi possível salvar neste aparelho');
  markSynced(head);
}
async function syncNow(manual=false){
  if(!driveState?.session||busy||!doc||editorOpen()||(!manual&&document.visibilityState==='hidden'))return;
  if(localStorage.getItem(KEY)!==baseText){sayDrive('Repertório alterado em outra aba. Reabra esta página para sincronizar.');return;}
  if(!navigator.onLine){sayDrive('Sem internet • alterações salvas neste aparelho');return;}
  busy=true;
  const snapshot=doc,session=driveState.session;
  try{
    const localHash=await hashDrive(snapshot.text);
    const {head}=await requestDrive('/sync');
    if(driveState?.session!==session||!sameLocal(snapshot)){pending=true;return;}
    const initial=snapshot.text===snapshot.original&&snapshot.history.length===0;
    const migrationBase=driveState.lastHash===head?.hash?driveState.lastHash:null;
    const decision=chooseSync(localHash,initial,driveState.syncBaseHash||migrationBase,head);
    if(decision==='equal'){markSynced(head);return;}
    if(decision==='conflict'){conflictFound(head);return;}
    if(decision==='push'){
      sayDrive('Sincronizando alterações…');
      await pushSnapshot(snapshot,head,session);
    }else{
      sayDrive('Recebendo alterações da nuvem…');
      await pullSnapshot(snapshot,head,session);
    }
  }catch(e){
    if(e.status===409){conflictFound(e.payload?.head);return;}
    pending=true;sayDrive('Sincronização pendente: '+e.message+'. Seu repertório continua salvo neste aparelho.');
  }finally{busy=false;if(doc!==snapshot&&driveState?.session)scheduleBackup();}
}
$('tg-drive-now').onclick=()=>syncNow(true);
$('tg-drive-resolve').onclick=async()=>{
  if(!conflict||!doc||busy||editorOpen())return;
  const pick=prompt('Há alterações diferentes neste aparelho e na nuvem. Nenhuma será apagada.\n\n1 = usar o repertório deste aparelho em todos os aparelhos\n2 = usar o repertório da nuvem neste aparelho\n\nAs duas versões permanecem disponíveis nos backups.','');
  if(pick===null||!['1','2'].includes(pick.trim()))return;
  const localChoice=pick.trim()==='1';
  if(!confirm(localChoice?'Publicar a versão deste aparelho? A versão da nuvem continua guardada.':'Receber a versão da nuvem? Sua versão atual será guardada no Drive e no histórico local.'))return;
  if(localStorage.getItem(KEY)!==baseText)return alert('O repertório mudou em outra aba. Reabra a página.');
  busy=true;const snapshot=doc,session=driveState.session,observed=conflict;
  try{
    const {head}=await requestDrive('/sync');
    if((head?.id||null)!==(observed.id||null)){conflictFound(head);return;}
    if(!sameLocal(snapshot)||driveState?.session!==session)return;
    if(localChoice)await pushSnapshot(snapshot,head,session);
    else if(head)await pullSnapshot(snapshot,head,session,true);
    else throw Error('Nenhuma versão na nuvem para recuperar');
  }catch(e){if(e.status===409)conflictFound(e.payload?.head);else sayDrive('Não foi possível concluir: '+e.message+'. Nada foi apagado.');}finally{busy=false;}
};
$('tg-drive-restore').onclick=async()=>{
  if(!doc||!driveState?.session||busy)return;
  busy=true;
  try{
    sayDrive('Buscando backups…');
    let page=null,files=[];
    do{const data=await requestDrive('/backups'+(page?'?page='+encodeURIComponent(page):''));files.push(...(data.files||[]));page=data.nextPageToken;}while(page&&files.length<500);
    if(!files.length){sayDrive('Nenhum backup encontrado.');return;}
    const choices=files.slice(0,20).map((f,i)=>(i+1)+'. '+new Date(f.createdTime).toLocaleString('pt-BR')+' ('+Math.round(Number(f.size)/1024)+' KB)').join('\n');
    const pick=prompt('Escolha uma cópia do Google Drive (mais recentes):\n'+choices,'1');
    if(pick===null){sayDrive('Recuperação cancelada');return;}
    const ix=Number(pick)-1;if(!Number.isInteger(ix)||ix<0||ix>=Math.min(20,files.length))return sayDrive('Seleção inválida');
    const incoming=await requestDrive('/restore?id='+encodeURIComponent(files[ix].id));
    if(!valid(incoming))throw Error('Backup inválido');
    if(!confirm('Recuperar a versão com '+incoming.text.split('\n').length+' linhas? O repertório deste aparelho será preservado no histórico.'))return sayDrive('Recuperação cancelada');
    // The current document and all restored revisions are preserved in their respective sources.
    // Only the current text changes, after the explicit confirmation.
    if(!commit(incoming.text))return sayDrive('Recuperação não concluída; dados locais preservados');
    sayDrive('Repertório recuperado. Sincronização pendente');
    scheduleBackup();
    $('tg-config').close();
  }catch(e){sayDrive('Não foi possível recuperar: '+e.message+'. O repertório local foi mantido.');}finally{busy=false;}
};

$('tg-drive-disconnect').onclick=()=>{
  if(!confirm('Desconectar deste aparelho? As cópias no Google Drive e o repertório local serão mantidos.'))return;
  driveState=null;pair=null;conflict=null;localStorage.removeItem(DRIVE_KEY);localStorage.removeItem(PAIR_KEY);clearInterval(pairingTimer);clearTimeout(backupTimer);sayDrive('Não conectado');
};
window.addEventListener('online',()=>{if(driveState?.session)scheduleBackup(0);if(pair)checkPair();});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'){if(pair)checkPair();if(driveState?.session)scheduleBackup(0);}});
window.addEventListener('storage',e=>{if(e.key===DRIVE_KEY){readDrive();refreshDriveUI();}});
window.addEventListener('load',()=>{
  readDrive();refreshDriveUI();if(pair)startPairing();
  if(driveState?.session)scheduleBackup();
  syncTimer=setInterval(()=>{if(driveState?.session&&document.visibilityState==='visible')syncNow(false);},15000);
});
