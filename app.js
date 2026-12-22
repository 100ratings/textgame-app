'use strict';
const VERSION='2.2.1', KEY='textgame.document.v1';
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
  decorateEditing();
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
let menuAction=null, moveAction=null, dragState=null, hold=null, suppressUntil=0;
const prefixes={message:'',speech:'* ',note:'> ',sub:'+ ',category:'# ',scenario:'## ',separator:'---'};
const kinds={message:'Mensagem',speech:'Fala dela',note:'Aviso / opção',sub:'Subtópico',category:'Categoria',scenario:'Cenário',separator:'Separador'};
function lineInfo(raw){
  const s=String(raw??'').trim();
  if(!s)return {kind:'blank',body:'',prefix:''};
  if(s.startsWith('# '))return {kind:'category',body:s.slice(2),prefix:'# '};
  if(s.startsWith('## '))return {kind:'scenario',body:s.slice(3),prefix:'## '};
  if(s.startsWith('### '))return {kind:'sub',body:s.slice(4),prefix:'### '};
  if(s.startsWith('+ '))return {kind:'sub',body:s.slice(2),prefix:'+ '};
  if(s.startsWith('> '))return {kind:'note',body:s.slice(2),prefix:'> '};
  if(s.startsWith('* '))return {kind:'speech',body:s.slice(2),prefix:'* '};
  if(s.startsWith('---'))return {kind:'separator',body:s.slice(3).trim(),prefix:'---'};
  return {kind:'message',body:s,prefix:''};
}
function getLines(text=doc.text){
  const lines=text.split('\n'), trailing=text.endsWith('\n');
  if(trailing)lines.pop();
  return {lines,trailing};
}
function joinLines(lines,trailing){return lines.join('\n')+(trailing?'\n':'');}
function isHead(kind){return kind==='category'||kind==='scenario';}
function itemRange(lines,index){
  const kind=lineInfo(lines[index]).kind;
  let end=index+1;
  if(isHead(kind)){
    while(end<lines.length){
      const k=lineInfo(lines[end]).kind;
      if(k==='category'||(kind==='scenario'&&k==='scenario'))break;
      end++;
    }
  }
  return {start:index,end,kind};
}
function parentOf(lines,index){
  let category=-1,scenario=-1;
  for(let i=0;i<index;i++){
    const k=lineInfo(lines[i]).kind;
    if(k==='category'){category=i;scenario=-1;}
    if(k==='scenario')scenario=i;
  }
  return {category,scenario};
}
function directInsert(lines,index){
  const range=itemRange(lines,index);
  if(range.kind==='category'){
    for(let i=index+1;i<range.end;i++)if(lineInfo(lines[i]).kind==='scenario')return i;
  }
  return range.end;
}
function insertionFor(lines,source,target,side){
  if(source===target||target<0||target>=lines.length)return null;
  const src=itemRange(lines,source),dst=itemRange(lines,target);
  if(target>=src.start&&target<src.end)return null;
  if(src.kind==='category'){
    if(dst.kind!=='category')return null;
    return side==='after'?dst.end:dst.start;
  }
  if(src.kind==='scenario'){
    if(dst.kind==='category')return dst.end;
    if(dst.kind==='scenario')return side==='after'?dst.end:dst.start;
    return null;
  }
  if(isHead(dst.kind))return directInsert(lines,target);
  return side==='after'?dst.end:dst.start;
}
function moveBlock(lines,index,at){
  const {start,end}=itemRange(lines,index);
  if(!Number.isInteger(at)||at<0||at>lines.length||at>=start&&at<=end)return null;
  const copy=lines.slice(),block=copy.splice(start,end-start);
  const newIndex=at>end?at-block.length:at;
  copy.splice(newIndex,0,...block);
  return {lines:copy,index:newIndex};
}
function safeAction(a){if(!a||a.base!==baseText||localStorage.getItem(KEY)!==baseText){alert('O repertório mudou. Reabra o app antes de continuar.');return false;}return true;}
function commitMove(a,at){
  if(!safeAction(a))return false;
  const {lines,trailing}=getLines(),result=moveBlock(lines,a.index,at);
  if(!result)return false;
  return commit(joinLines(result.lines,trailing),result.index);
}
function optionTypes(selected,locked){
  const select=$('tg-type');
  for(const opt of select.options){
    opt.hidden=locked?opt.value!==selected:isHead(opt.value);
    opt.disabled=opt.hidden;
  }
  select.value=selected;
  select.disabled=locked;
}
function updateEditorType(){
  const type=$('tg-type').value;
  $('tg-text').hidden=type==='separator';
  $('tg-text').placeholder=type==='category'?'Nome da categoria':type==='scenario'?'Nome do cenário':'Digite o texto';
}
function enterEdit(mode,index,kind='message'){
  if(!doc)return;
  const {lines}=getLines();
  const current=mode==='line'?lineInfo(lines[index]):null;
  if(current)kind=current.kind;
  action={mode,index,kind,base:baseText,raw:current?lines[index]:null,initial:current?.body??''};
  const all=mode==='all';
  $('tg-editor-title').textContent=all?'Editar repertório completo':(mode==='line'?'Editar ':'Adicionar ')+kinds[kind].toLowerCase();
  $('tg-type-label').hidden=all;$('tg-type').hidden=all;
  optionTypes(kind,isHead(kind));
  $('tg-text').value=all?doc.text:(current?.body??'');
  $('tg-text').style.minHeight=all?'45dvh':isHead(kind)?'65px':'130px';
  $('tg-editor-hint').textContent=all?'Texto completo, incluindo os marcadores. A versão anterior ficará guardada.':isHead(kind)?'Digite apenas o nome, os marcadores são inseridos automaticamente.':'Escolha o tipo e escreva o conteúdo, sem precisar digitar marcadores.';
  if(all)$('tg-text').hidden=false;else updateEditorType();
  $('tg-editor').showModal();
}
$('tg-type').onchange=updateEditorType;
function visualLines(kind,body,old){
  if(kind==='separator')return [old&&lineInfo(old).kind==='separator'?old:'---'];
  if(!body.trim())throw Error('Digite um texto');
  if(isHead(kind)&&body.includes('\n'))throw Error('O nome deve ocupar uma única linha');
  const info=old!=null?lineInfo(old):null;
  if(info&&info.kind===kind&&info.body===body)return [old];
  const marker=info?.kind===kind?info.prefix:prefixes[kind];
  const result=body.split('\n').map(s=>{
    if(!s.trim())return '';
    if(kind==='message'&&lineInfo(s).kind!=='message')throw Error('O início deste texto é um marcador reservado. Escolha o tipo correspondente.');
    return marker+s.trim();
  });
  return result;
}
$('tg-save').onclick=()=>{
  if(!safeAction(action))return;
  const value=$('tg-text').value;
  if(action.mode==='all'){if(value!==doc.text&&!confirm('Salvar a edição completa? A versão anterior ficará guardada.'))return;if(commit(value))$('tg-editor').close();return;}
  const {lines,trailing}=getLines();
  try{
    const result=visualLines($('tg-type').value,value,action.raw);
    lines.splice(action.index,action.mode==='line'?1:0,...result);
    if(commit(joinLines(lines,trailing),action.index))$('tg-editor').close();
  }catch(e){alert(e.message);}
};
$('tg-cancel').onclick=()=>{
  const unchanged=action?.mode==='all'?$('tg-text').value===doc.text:$('tg-text').value===action?.initial&&$('tg-type').value===action?.kind;
  if(!unchanged&&$('tg-text').value&&!confirm('Fechar sem salvar esta edição?'))return;
  $('tg-editor').close();
};
$('tg-editor').addEventListener('cancel',e=>{e.preventDefault();$('tg-cancel').click();});
function createButton(label,fn){
  const button=document.createElement('button');button.className='tg-btn secondary';button.type='button';button.textContent=label;
  button.addEventListener('click',e=>{e.stopPropagation();fn();});
  return button;
}
function decorateEditing(){
  document.querySelectorAll('#app .tg-grip,#app .tg-edit-tools').forEach(x=>x.remove());
  $('tg-undo').disabled=!doc?.history.length;
  if(!editing||!doc)return;
  const {lines}=getLines();
  document.querySelectorAll('#app [data-line]').forEach(el=>{
    const index=Number(el.dataset.line),kind=lineInfo(lines[index]).kind;
    if(kind==='blank')return;
    const grip=document.createElement('button');grip.type='button';grip.className='tg-grip';grip.setAttribute('aria-label','Arrastar '+kinds[kind]);grip.title='Arrastar para reorganizar';grip.addEventListener('pointerdown',startDrag);grip.addEventListener('click',e=>{e.stopPropagation();e.preventDefault();if(Date.now()>suppressUntil)openMove({index,base:baseText});});el.append(grip);
    if(isHead(kind)){
      const bar=document.createElement('div');bar.className='tg-edit-tools';
      bar.append(createButton('+ Mensagem',()=>enterEdit('add',directInsert(getLines().lines,index))));
      if(kind==='category')bar.append(createButton('+ Cenário',()=>enterEdit('add',itemRange(getLines().lines,index).end,'scenario')));
      bar.append(createButton('Opções',()=>openMenu(index)));
      el.nextElementSibling?.prepend(bar);
    }
  });
}
$('tg-edit').onclick=()=>{
  editing=!editing;document.body.classList.toggle('tg-editing',editing);
  $('tg-mode').hidden=!editing;$('tg-edit').textContent=editing?'Concluir':'Editar';
  decorateEditing();$('tg-undo').disabled=!doc?.history.length;
};
$('tg-add').onclick=()=>enterEdit('add',getLines().lines.length,'category');
$('tg-undo').onclick=()=>{
  if(!doc?.history.length)return;
  if(confirm('Desfazer a última alteração? A versão atual continuará disponível no histórico.')){commit(doc.history[0].text);$('tg-undo').disabled=!doc.history.length;}
};
function openMenu(index){
  if(!doc)return;
  const {lines}=getLines(),info=lineInfo(lines[index]);
  if(info.kind==='blank')return;
  menuAction={index,base:baseText,kind:info.kind};
  $('tg-item-title').textContent=kinds[info.kind];
  $('tg-item-edit').textContent=isHead(info.kind)?'Renomear':'Editar';
  $('tg-item-add').textContent=isHead(info.kind)?'Adicionar mensagem':'Adicionar depois';
  $('tg-item-scenario').hidden=info.kind!=='category';
  $('tg-item-menu').showModal();
}
function menuUse(fn){if(!safeAction(menuAction))return;$('tg-item-menu').close();fn(menuAction);}
$('tg-item-edit').onclick=()=>menuUse(a=>enterEdit('line',a.index));
$('tg-item-add').onclick=()=>menuUse(a=>{const {lines}=getLines();enterEdit('add',isHead(a.kind)?directInsert(lines,a.index):a.index+1);});
$('tg-item-scenario').onclick=()=>menuUse(a=>enterEdit('add',itemRange(getLines().lines,a.index).end,'scenario'));
$('tg-item-duplicate').onclick=()=>menuUse(a=>{
  const {lines,trailing}=getLines(),r=itemRange(lines,a.index);
  if(isHead(r.kind)&&!confirm('Duplicar este grupo com todos os seus itens?'))return;
  lines.splice(r.end,0,...lines.slice(r.start,r.end));commit(joinLines(lines,trailing),r.end);
});
$('tg-item-delete').onclick=()=>menuUse(a=>{
  const {lines,trailing}=getLines(),r=itemRange(lines,a.index);
  const msg=isHead(r.kind)?'Excluir este grupo e todos os '+(r.end-r.start-1)+' registros/linhas internos? A versão anterior continuará guardada.':'Excluir este item? A versão anterior continuará guardada.';
  if(!confirm(msg))return;lines.splice(r.start,r.end-r.start);commit(joinLines(lines,trailing),Math.max(0,r.start-1));
});
$('tg-item-move').onclick=()=>menuUse(openMove);
$('tg-item-cancel').onclick=()=>$('tg-item-menu').close();
function samePeer(lines,index,i){
  const k=lineInfo(lines[index]).kind,other=lineInfo(lines[i]).kind;
  if(other==='blank')return false;
  if(k==='category')return other==='category';
  const p=parentOf(lines,index),q=parentOf(lines,i);
  if(k==='scenario')return other==='scenario'&&p.category===q.category;
  return !isHead(other)&&p.category===q.category&&p.scenario===q.scenario;
}
function adjacentTarget(lines,index,dir){
  const r=itemRange(lines,index);
  for(let i=dir<0?index-1:r.end;i>=0&&i<lines.length;i+=dir){
    if(!samePeer(lines,index,i))continue;
    const at=insertionFor(lines,index,i,dir<0?'before':'after');
    if(at!=null&&moveBlock(lines,index,at))return at;
  }
  return null;
}
function openMove(a){
  if(!safeAction(a))return;
  moveAction={...a};
  const {lines}=getLines(),r=itemRange(lines,a.index),select=$('tg-move-target');
  select.replaceChildren();$('tg-move-caption').textContent='Escolha uma posição ou outro grupo.';
  const add=(label,at)=>{if(at==null||!moveBlock(lines,a.index,at))return;const opt=new Option(label,String(at));select.add(opt);};
  lines.forEach((line,i)=>{
    const info=lineInfo(line);
    if(!isHead(info.kind)||i>=r.start&&i<r.end)return;
    const title=info.body+(info.kind==='scenario'?' · '+lineInfo(lines[parentOf(lines,i).category]).body:'');
    if(r.kind==='category'&&info.kind==='category'){
      add('Antes de '+title,i);add('Depois de '+title,itemRange(lines,i).end);
    }else if(r.kind==='scenario'){
      if(info.kind==='category')add('Dentro de '+title,itemRange(lines,i).end);
      else{add('Antes de '+title,i);add('Depois de '+title,itemRange(lines,i).end);}
    }else add('Dentro de '+title,directInsert(lines,i));
  });
  $('tg-move-up').disabled=adjacentTarget(lines,a.index,-1)==null;
  $('tg-move-down').disabled=adjacentTarget(lines,a.index,1)==null;
  $('tg-move-save').disabled=!select.options.length;
  $('tg-move-dialog').showModal();
}
function moveFromDialog(at){
  if(at==null||!safeAction(moveAction))return;
  if(commitMove(moveAction,at))$('tg-move-dialog').close();
}
$('tg-move-up').onclick=()=>moveFromDialog(adjacentTarget(getLines().lines,moveAction.index,-1));
$('tg-move-down').onclick=()=>moveFromDialog(adjacentTarget(getLines().lines,moveAction.index,1));
$('tg-move-save').onclick=()=>{if($('tg-move-target').value!=='')moveFromDialog(Number($('tg-move-target').value));};
$('tg-move-cancel').onclick=()=>$('tg-move-dialog').close();
const listApp=$('app');
listApp.addEventListener('click',event=>{
  if(Date.now()<suppressUntil){event.preventDefault();event.stopImmediatePropagation();return;}
  if(!editing||!doc||event.target.closest('button'))return;
  const el=event.target.closest('[data-line]');
  if(!el||el.matches('.sessao-header,.cenario-header'))return;
  event.stopImmediatePropagation();event.preventDefault();openMenu(Number(el.dataset.line));
},true);
function cancelHold(){if(hold){clearTimeout(hold.timer);hold=null;}}
listApp.addEventListener('pointerdown',e=>{
  if(!doc||e.button!==0||e.target.closest('button'))return;
  const el=e.target.closest('[data-line]');if(!el)return;
  cancelHold();const index=Number(el.dataset.line);
  hold={x:e.clientX,y:e.clientY,timer:setTimeout(()=>{
    hold=null;suppressUntil=Date.now()+1000;openMenu(index);
  },550)};
});
document.addEventListener('pointermove',e=>{if(hold&&Math.hypot(e.clientX-hold.x,e.clientY-hold.y)>10)cancelHold();});
document.addEventListener('pointerup',cancelHold);
document.addEventListener('pointercancel',cancelHold);
window.addEventListener('scroll',cancelHold,{passive:true});
listApp.addEventListener('contextmenu',e=>{
  if(e.target.closest('button'))return;
  const el=e.target.closest('[data-line]');if(!el||!doc)return;
  e.preventDefault();cancelHold();
  if(!$('tg-item-menu').open){suppressUntil=Date.now()+800;openMenu(Number(el.dataset.line));}
});
function dragPreview(d){
  if(d.preview)return;
  const preview=document.createElement('div');
  preview.className='tg-drag-preview';
  preview.setAttribute('aria-hidden','true');
  const info=lineInfo(d.lines[d.index]);
  preview.textContent=info.body||kinds[info.kind];
  const marker=document.createElement('div');
  marker.className='tg-drag-marker';
  marker.setAttribute('aria-hidden','true');
  marker.hidden=true;
  document.body.append(preview,marker);
  d.preview=preview;d.marker=marker;
}
function positionPreview(d){
  dragPreview(d);
  const w=d.preview.offsetWidth,h=d.preview.offsetHeight;
  d.preview.style.left=Math.max(8,Math.min(innerWidth-w-8,d.x-w+24))+'px';
  d.preview.style.top=Math.max(8,Math.min(innerHeight-h-8,d.y-h-18))+'px';
}
function showDropMarker(d,target,side,inside){
  const rect=target.getBoundingClientRect();
  let y=side==='before'?rect.top:rect.bottom;
  if(!inside&&side==='after'&&isHead(lineInfo(d.lines[Number(target.dataset.line)]).kind)){
    y=target.parentElement.getBoundingClientRect().bottom;
  }
  if(inside)y=rect.bottom;
  d.marker.textContent=inside?'Inserir nesta '+(lineInfo(d.lines[Number(target.dataset.line)]).kind==='category'?'categoria':'seção'):'Soltar aqui';
  d.marker.style.left=Math.max(4,rect.left)+'px';
  d.marker.style.width=Math.max(0,Math.min(rect.right,innerWidth-4)-Math.max(4,rect.left))+'px';
  d.marker.style.top=Math.max(14,Math.min(innerHeight-14,y))+'px';
  d.marker.hidden=false;
}
function clearDrop(){
  if(dragState?.marker)dragState.marker.hidden=true;
  if(!dragState?.target)return;
  dragState.target.classList.remove('tg-drop-before','tg-drop-after','tg-drop-inside');dragState.target=null;dragState.at=null;
}
function dragOver(x,y){
  if(!dragState)return;
  positionPreview(dragState);
  clearDrop();
  const target=document.elementFromPoint(x,y)?.closest('#app [data-line]');if(!target||target===dragState.el)return;
  const index=Number(target.dataset.line),{lines}=dragState;
  const rect=target.getBoundingClientRect(),side=y<rect.top+rect.height/2?'before':'after';
  const at=insertionFor(lines,dragState.index,index,side);
  if(at==null||!moveBlock(lines,dragState.index,at))return;
  const sourceKind=lineInfo(lines[dragState.index]).kind,targetKind=lineInfo(lines[index]).kind;
  const inside=isHead(targetKind)&&(sourceKind!=='category'&&(sourceKind!=='scenario'||targetKind==='category'));
  target.classList.add(inside?'tg-drop-inside':'tg-drop-'+side);dragState.target=target;dragState.at=at;
  showDropMarker(dragState,target,side,inside);
}
function scrollDrag(){
  if(!dragState)return;
  const edge=75,y=dragState.y;
  let dy=0;if(y<edge)dy=-Math.min(18,Math.ceil((edge-y)/4));else if(y>innerHeight-edge)dy=Math.min(18,Math.ceil((y-(innerHeight-edge))/4));
  if(dy&&dragState.moved){window.scrollBy(0,dy);dragOver(dragState.x,dragState.y);}
  dragState.frame=requestAnimationFrame(scrollDrag);
}
function startDrag(e){
  if(!editing||!doc||e.button!==0)return;
  e.stopPropagation();e.preventDefault();cancelHold();
  const grip=e.currentTarget,el=grip.closest('[data-line]'),index=Number(el.dataset.line);
  dragState={index,base:baseText,el,grip,x:e.clientX,y:e.clientY,startX:e.clientX,startY:e.clientY,pointerId:e.pointerId,lines:getLines().lines,at:null,moved:false};
  try{grip.setPointerCapture(e.pointerId);}catch{}
  el.classList.add('tg-drag-source');dragState.frame=requestAnimationFrame(scrollDrag);
}
document.addEventListener('pointermove',e=>{
  if(!dragState||e.pointerId!==dragState.pointerId)return;
  e.preventDefault();dragState.x=e.clientX;dragState.y=e.clientY;
  if(Math.hypot(e.clientX-dragState.startX,e.clientY-dragState.startY)>7)dragState.moved=true;
  if(dragState.moved)dragOver(e.clientX,e.clientY);
},{passive:false});
function endDrag(e,cancel=false){
  if(!dragState||e.pointerId!==dragState.pointerId)return;
  const d=dragState,at=d.at,moved=d.moved;clearDrop();cancelAnimationFrame(d.frame);d.el.classList.remove('tg-drag-source');d.preview?.remove();d.marker?.remove();dragState=null;
  if(moved){suppressUntil=Date.now()+450;if(!cancel&&at!=null){const result=moveBlock(d.lines,d.index,at);if(result&&commitMove(d,at)){const el=document.querySelector('#app [data-line="'+result.index+'"]');if(el){el.classList.add('tg-drop-confirmed');setTimeout(()=>el.classList.remove('tg-drop-confirmed'),900);}}}}
  else if(!cancel){suppressUntil=Date.now()+450;openMove(d);}
}
document.addEventListener('pointerup',e=>endDrag(e));
document.addEventListener('pointercancel',e=>endDrag(e,true));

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
