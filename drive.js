'use strict';
const DRIVE_API='https://textgame-backup.omentalistademian.workers.dev';
const DRIVE_KEY='textgame.drive.v1', PAIR_KEY='textgame.drive.pair.v1';
let driveState=null, pair=null, pairingTimer=null, backupTimer=null, busy=false, pending=false;
let driveMessage='';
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
  $('tg-drive-info').textContent=driveMessage||(connected?(driveState.ready?(driveState.lastDate?'Último backup confirmado: '+new Date(driveState.lastDate).toLocaleString('pt-BR'):'Conectado • aguardando backup'):'Conta conectada • escolha recuperar do Drive ou enviar o repertório deste aparelho'):(pair?'Aguardando autorização no Google…':'Não conectado'));
}
const sayDrive=s=>{driveMessage=s;refreshDriveUI();};
const encode64=a=>btoa(String.fromCharCode(...a)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
async function hashDrive(s){return encode64(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))));}
async function requestDrive(path,method='GET',body=null,auth=true){
  const headers={};if(body!==null)headers['Content-Type']='application/json';
  if(auth&&driveState?.session)headers.Authorization='Bearer '+driveState.session;
  const response=await fetch(DRIVE_API+path,{method,headers,body:body===null?null:JSON.stringify(body),cache:'no-store'});
  const data=await response.json();
  if(!response.ok){if(response.status===401&&auth)sayDrive('Google Drive precisa ser reconectado. Seu repertório continua salvo neste aparelho.');throw Error(data.error||'Falha de conexão');}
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
    sayDrive('Conectado. Verificando se existem backups…');
    try{
      const list=await requestDrive('/backups');
      if(list.files?.length){sayDrive('Há backups neste Google Drive. Recupere uma versão ou escolha Backup agora para criar outra cópia, sem sobrescrever as existentes.');}
      else{writeDrive({...driveState,ready:true});scheduleBackup(0);}
    }catch(e){sayDrive('Conectado, mas não foi possível verificar os backups. Use Recuperar do Drive ou Backup agora.');}
  }catch(e){sayDrive('Aguardando a conexão com o Google. Se necessário, volte e tente novamente.');}
}
function scheduleBackup(delay=2000){
  if(!driveState?.ready||!doc)return;
  pending=true;clearTimeout(backupTimer);
  backupTimer=setTimeout(()=>backupNow(false),delay);
}
async function backupNow(manual){
  if(!driveState?.session||!doc||busy)return;
  if(!driveState.ready&&!manual)return;
  if(manual&&!driveState.ready&&!confirm('Criar uma nova cópia do repertório deste aparelho? Nenhuma cópia anterior do Google Drive será apagada.'))return;
  busy=true;pending=false;const current=doc,session=driveState.session;
  try{
    const hash=await hashDrive(current.text);
    if(driveState.lastHash===hash&&!manual){return;}
    sayDrive('Enviando backup…');
    const result=await requestDrive('/backups','POST',current);
    if(!result.id)throw Error('O Google não confirmou o arquivo');
    if(driveState?.session===session){writeDrive({...driveState,ready:true,lastHash:hash,lastDate:result.createdTime||new Date().toISOString()});sayDrive('Backup confirmado: '+new Date(driveState.lastDate).toLocaleString('pt-BR'));}
  }catch(e){pending=true;sayDrive('Backup pendente: '+e.message+'. O conteúdo continua salvo neste aparelho.');}
  finally{busy=false;if(doc!==current&&driveState?.ready)scheduleBackup();}
}
$('tg-drive-now').onclick=()=>backupNow(true);
$('tg-drive-restore').onclick=async()=>{
  if(!doc||!driveState?.session||busy)return;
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
    writeDrive({...driveState,ready:true,lastHash:await hashDrive(doc.text),lastDate:files[ix].createdTime});
    sayDrive('Repertório recuperado do Google Drive');
    $('tg-config').close();
  }catch(e){sayDrive('Não foi possível recuperar: '+e.message+'. O repertório local foi mantido.');}
};
$('tg-drive-disconnect').onclick=()=>{
  if(!confirm('Desconectar deste aparelho? As cópias no Google Drive e o repertório local serão mantidos.'))return;
  driveState=null;pair=null;localStorage.removeItem(DRIVE_KEY);localStorage.removeItem(PAIR_KEY);clearInterval(pairingTimer);clearTimeout(backupTimer);sayDrive('Não conectado');
};
window.addEventListener('online',()=>{if(driveState?.ready)scheduleBackup(0);if(pair)checkPair();});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'){if(pair)checkPair();if(driveState?.ready&&pending)scheduleBackup();}});
window.addEventListener('load',()=>{readDrive();refreshDriveUI();if(pair)startPairing();if(driveState?.ready)scheduleBackup();});
