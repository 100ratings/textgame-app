'use strict';
const VERSION='2.1.0', KEY='textgame.document.v1';
const $=id=>document.getElementById(id);
let doc=null, editing=false, action=null, baseText=null, registration=null;
const status=msg=>{$('tg-status').textContent=msg;};
function valid(d){return d&&d.schema===1&&typeof d.text==='string'&&d.text.trim()&&typeof d.original==='string'&&d.original.trim()&&Array.isArray(d.history)&&d.history.every(x=>typeof x.text==='string'&&x.text.trim());}
function persist(next, expected){
  try{
    const saved=localStorage.getItem(KEY);
    if(expected!==undefined && saved!==expected) throw Error('O repertório mudou em outra janela. Feche esta edição e reabra o app');
    const encoded=JSON.stringify(next);
    localStorage.setItem(KEY,encoded);
    if(localStorage.getItem(KEY)!==encoded) throw Error('Não foi possível verificar a gravação');
    doc=next;
    baseText=encoded;
    return true;
  }catch(e){alert('Não foi possível salvar. Nenhum texto da edição foi descartado. '+e.message);return false;}
}
function render(focusIndex){
  const active=[...document.querySelectorAll('.sessao-content.active,.cenario-content.active')].map(x=>x.previousElementSibling.textContent.replace(/[▲▼]$/,'').trim());
  $('raw-data').textContent=doc.text;
  processar();
  document.querySelectorAll('.sessao-header,.cenario-header').forEach(el=>{if(active.includes(el.textContent.replace(/[▲▼]$/,'').trim()))t(el);});
  if($('searchInput').value.trim())busca();
  if(focusIndex!==undefined){const el=document.querySelector('[data-line="'+focusIndex+'"]');if(el){expandirPais(el);el.scrollIntoView({block:'center'});}}
  $('tg-edit').disabled=false;
  status('Salvo neste aparelho');
}
async function init(){
  try{
    const existing=localStorage.getItem(KEY);
    if(existing!==null){const parsed=JSON.parse(existing);if(!valid(parsed))throw Error('Cópia local inválida. Não será sobrescrita');doc=parsed;baseText=existing;render();return;}
    const res=await fetch('data.txt',{cache:'no-store'}); if(!res.ok)throw Error('Original indisponível');
    const original=await res.text();
    if(original.length<100000||!/^# /m.test(original)||/<html[\s>]/i.test(original))throw Error('Arquivo original incompleto; nenhuma alteração realizada');
    const next={schema:1,original,text:original,history:[],updatedAt:new Date().toISOString()};
    if(persist(next,null))render();
    else{ $('raw-data').textContent=original;processar();status('Apenas leitura: armazenamento indisponível'); }
  }catch(e){status('Não foi possível carregar: '+e.message+'. Seus dados não foram alterados.');}
}
function commit(text,focusIndex){
  if(!doc||typeof text!=='string'||!text.trim()){alert('Não é permitido salvar um repertório vazio');return false;}
  if(text===doc.text)return true;
  const next={...doc,text,updatedAt:new Date().toISOString(),history:[{text:doc.text,date:doc.updatedAt},...doc.history].slice(0,5)};
  if(!persist(next,baseText))return false;
  render(focusIndex);
  if(typeof scheduleBackup==='function')scheduleBackup();
  return true;
}
function enterEdit(mode,index){
  if(!doc)return;
  action={mode,index,base:baseText};
  const line=mode==='line';
  $('tg-editor-title').textContent=line?'Editar item':mode==='all'?'Editar repertório completo':'Adicionar mensagem';
  $('tg-text').value=line?doc.text.split('\n')[index]:mode==='all'?doc.text:'';
  $('tg-editor-hint').textContent=mode==='all'?'Todos os marcadores e espaços são preservados. Antes de salvar, a versão anterior fica guardada.':line?'Salve para substituir esta linha. Você também pode adicionar uma mensagem depois ou excluir.':'Digite a nova mensagem. Use os marcadores para criar títulos, avisos ou subtópicos.';
  $('tg-text').style.minHeight=mode==='all'?'45dvh':'130px';
  $('tg-insert').hidden=!line;$('tg-delete').hidden=!line;
  $('tg-editor').showModal();
}
$('tg-edit').onclick=()=>{editing=!editing;document.body.classList.toggle('tg-editing',editing);$('tg-mode').hidden=!editing;$('tg-edit').textContent=editing?'Concluir':'Editar';};
$('app').addEventListener('click',event=>{
  if(!editing||!doc)return;
  const el=event.target.closest('[data-line]');if(!el||el.matches('.sessao-header,.cenario-header'))return;
  event.stopPropagation();event.preventDefault();enterEdit('line',Number(el.dataset.line));
},true);
$('tg-add').onclick=()=>enterEdit('add',doc.text.split('\n').length-1);
$('tg-cancel').onclick=()=>{if($('tg-text').value&& !confirm('Fechar sem salvar esta edição?'))return;$('tg-editor').close();};
$('tg-editor').addEventListener('cancel',e=>{e.preventDefault();$('tg-cancel').click();});
$('tg-save').onclick=()=>{
  if(!action||action.base!==baseText)return alert('O repertório mudou. Reabra o editor');
  let value=$('tg-text').value;
  if(!value.trim())return alert('Digite um texto');
  if(action.mode==='all'){if(value!==doc.text&&!confirm('Salvar a edição completa? A versão anterior ficará guardada.'))return;if(commit(value))$('tg-editor').close();return;}
  const lines=doc.text.split('\n');
  if(action.mode==='line')lines.splice(action.index,1,value);
  else lines.splice(action.index+1,0,value);
  if(commit(lines.join('\n'),action.index))$('tg-editor').close();
};
$('tg-insert').onclick=()=>{$('tg-editor').close();enterEdit('add',action.index);};
$('tg-delete').onclick=()=>{
  if(!action||action.base!==baseText)return;
  if(!confirm('Excluir somente esta linha? A versão anterior ficará guardada.'))return;
  const lines=doc.text.split('\n');lines.splice(action.index,1);
  if(commit(lines.join('\n'),Math.max(0,action.index-1)))$('tg-editor').close();
};
function download(text,name){
  const url=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
function showConfig(){
  $('tg-info').textContent=doc?'Repertório salvo em '+new Date(doc.updatedAt).toLocaleString('pt-BR')+' • '+doc.text.split('\n').length+' linhas • '+doc.history.length+' versões anteriores.':'Repertório ainda não carregado';
  for(const id of ['tg-export','tg-original','tg-import','tg-history','tg-all'])$(id).disabled=!doc;
  $('tg-history').disabled=!doc||!doc.history.length;
  $('tg-config').showModal();
  if(typeof refreshDriveUI==='function')refreshDriveUI();
}
$('tg-settings').onclick=showConfig;
$('tg-close').onclick=()=>$('tg-config').close();
$('tg-export').onclick=()=>download(doc.text,'TextGame-repertorio-'+new Date().toISOString().slice(0,10)+'.txt');
$('tg-original').onclick=()=>download(doc.original,'TextGame-original.txt');
$('tg-import').onclick=()=>$('tg-file').click();
$('tg-file').onchange=async()=>{
  const f=$('tg-file').files[0];$('tg-file').value='';if(!f)return;
  try{const incoming=await f.text();if(!incoming.trim()||incoming.includes('\u0000'))throw Error('Arquivo vazio ou inválido');if(confirm('Importar '+f.name+' ('+incoming.split('\n').length+' linhas)? O repertório atual será preservado no histórico.')){if(commit(incoming))$('tg-config').close();}}catch(e){alert(e.message);}
};
$('tg-history').onclick=()=>{
  const choices=doc.history.map((x,i)=>(i+1)+'. '+new Date(x.date).toLocaleString('pt-BR')+' ('+x.text.split('\n').length+' linhas)').join('\n');
  const pick=prompt('Escolha a versão para recuperar:\n'+choices,'1');if(pick===null)return;
  const index=Number(pick)-1;if(!Number.isInteger(index)||!doc.history[index])return alert('Versão inválida');
  if(confirm('Recuperar esta versão? O repertório atual também ficará no histórico.')){if(commit(doc.history[index].text))$('tg-config').close();}
};
$('tg-all').onclick=()=>{$('tg-config').close();enterEdit('all');};
async function checkVersion(manual=false){
  try{
    const res=await fetch('version.json?t='+Date.now(),{cache:'no-store'});if(!res.ok)throw Error();
    const v=await res.json();if(typeof v.version!=='string')throw Error();
    const newer=v.version!==VERSION;
    $('tg-version').textContent='Versão '+VERSION+(newer?' • disponível: '+v.version:' • atualizada');
    $('tg-update').hidden=!newer;
    if(newer&&!manual&&doc)status('Salvo neste aparelho • atualização em Ajustes');
  }catch(e){if(manual)$('tg-version').textContent='Versão '+VERSION+' • não foi possível verificar';}
}
$('tg-check').onclick=()=>checkVersion(true);
$('tg-update').onclick=async()=>{
  if(!confirm('Atualizar o aplicativo? Seu repertório salvo não será apagado.'))return;
  if(registration){await registration.update().catch(()=>{});if(registration.waiting){registration.waiting.postMessage({type:'SKIP_WAITING'});await new Promise(r=>setTimeout(r,800));}}
  location.reload();
};
window.addEventListener('storage',e=>{if(e.key===KEY&&e.newValue!==baseText)status('O repertório mudou em outra janela. Reabra o app antes de editar.');});
(async()=>{await init();if('serviceWorker' in navigator){try{registration=await navigator.serviceWorker.register('sw.js',{updateViaCache:'none'});}catch(e){console.warn(e);}}checkVersion();})();
