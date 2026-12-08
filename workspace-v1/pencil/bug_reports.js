/* Ported from SPOD_PROM / SPOD-Web / app/core. */
/* AI bug-report collection: portable browser storage or the workspace server bridge. */
(function(root){
'use strict';
const localKey='routes.workspace-v1.bug-reports';
const params=new URLSearchParams(location.search),demo=params.get('mode')==='demo'||params.get('demo')==='1'||/^#demo(?:-|$)/.test(location.hash);
const server=!demo&&root.NavigatorStore?.active?root.NavigatorStore:null;
const $=id=>document.getElementById(id),MAX_REPORTS=30,MAX_FILE=20*1024*1024;
const host=document.createElement('div');host.dataset.bugUi='true';host.innerHTML=`
<dialog id="bug-editor" class="bug-dialog" aria-labelledby="bug-title">
<form id="bug-form"><header><h2 id="bug-title">Замечание для ИИ</h2><div class="bug-buttons"><button type="button" id="bug-minimize">Свернуть</button><button type="button" id="bug-cancel" aria-label="Закрыть замечание">Закрыть ×</button></div></header>
<p id="bug-context" class="bug-muted"></p><p id="bug-capture-note" role="status"></p>
<div class="bug-buttons"><button type="button" id="bug-add-shot">Добавить скриншот</button><button type="button" id="bug-recapture">Повторить захват</button><button type="button" id="bug-attach">Загрузить скриншот…</button><button type="button" id="bug-paste">Вставить из буфера</button></div>
<div id="bug-shots" class="bug-shots" role="group" aria-label="Скриншоты замечания"></div>
<input id="bug-file" type="file" accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp" hidden>
<div class="bug-workspace"><section class="bug-image-panel" aria-label="Снимок и отметки">
<div id="bug-annotation-tools" class="bug-buttons" role="group" aria-label="Инструменты разметки" hidden><button type="button" id="bug-select" aria-pressed="true">Прямоугольник</button><button type="button" id="bug-arrow" aria-pressed="false">Стрелка</button><button type="button" id="bug-pin" aria-pressed="false">Номер</button><button type="button" id="bug-centered">Добавить в центре</button><button type="button" id="bug-undo" disabled>Убрать последнюю</button></div>
<p id="bug-draw-help" class="bug-muted" hidden>Проведите по снимку, чтобы добавить область. Каждая отметка получает номер и своё поле справа.</p>
<div id="bug-image-area" hidden><canvas id="bug-preview" tabindex="0" role="img" aria-label="Скриншот: рисуйте выбранным инструментом; для клавиатуры — Добавить в центре" hidden></canvas></div>
<div id="bug-paste-zone" class="bug-paste-zone" tabindex="0" role="group" aria-label="Вставка скриншота">Скопируйте скриншот и нажмите здесь Ctrl+V / ⌘V. Можно вставить и во время ввода комментария.</div>
</section><section class="bug-comment-panel" aria-label="Комментарии к снимку"><h3>Комментарии к отметкам <span id="bug-annotation-count">0</span></h3><p id="bug-mark-hint" class="bug-muted">Добавьте отметки на снимок или напишите общий комментарий.</p><div id="bug-annotation-comments"></div>
<label id="bug-comment-label" for="bug-comment">Что не так или что нужно изменить?</label><textarea id="bug-comment" rows="3" required maxlength="6000"></textarea></section></div>
<details><summary>Ожидаемый результат и контекст</summary><label for="bug-expected">Как должно работать (необязательно)</label><textarea id="bug-expected" rows="2" maxlength="4000"></textarea><pre id="bug-context-preview"></pre></details>
<p id="bug-error" role="alert"></p><p class="bug-muted">Проверьте видимые данные на снимке. В пакет попадут снимки, комментарии и технический контекст.</p>
<footer><button type="submit" id="bug-save" class="cp-primary">Добавить замечание</button></footer></form></dialog>
<dialog id="bug-replace" class="bug-dialog" aria-labelledby="bug-replace-title"><h2 id="bug-replace-title">Заменить снимок?</h2><p>Отметки на выбранном снимке будут удалены. Остальные снимки и общий комментарий сохранятся.</p><div class="bug-buttons"><button type="button" id="bug-replace-cancel">Отмена</button><button type="button" id="bug-replace-ok">Заменить снимок</button></div></dialog>
<dialog id="bug-list" class="bug-dialog" aria-labelledby="bug-list-title"><header><h2 id="bug-list-title">Замечания для ИИ</h2><button id="bug-list-close" type="button">Закрыть ×</button></header><p id="bug-storage" role="status"></p><p class="bug-muted">Добавленные замечания сохраняются в этом браузере. В конце скачайте один ZIP и передайте его ИИ целиком.</p><div id="bug-items"></div><p id="bug-list-error" role="alert"></p><footer class="bug-buttons"><button id="bug-download" class="cp-primary" type="button">Скачать пакет для ИИ</button><button id="bug-clear" type="button">Очистить…</button><button id="bug-stop" type="button" hidden>Остановить захват вкладки</button></footer></dialog>
<dialog id="bug-confirm" class="bug-dialog" aria-labelledby="bug-confirm-title"><h2 id="bug-confirm-title">Удалить все замечания?</h2><p>Сначала скачайте пакет, если он ещё нужен. Данные приложения останутся на месте.</p><div class="bug-buttons"><button id="bug-clear-cancel" type="button">Отмена</button><button id="bug-clear-confirm" type="button">Удалить замечания</button></div></dialog>
<div id="bug-status" class="bug-status" role="status" hidden></div>`;
document.body.append(host);
const toolbar=document.createElement('div');
toolbar.id='bug-float';
toolbar.dataset.bugUi='true';
toolbar.setAttribute('popover','manual');
toolbar.setAttribute('role','group');
toolbar.setAttribute('aria-label','Замечания и захват экрана');
toolbar.innerHTML=`
<button id="bug-grip" type="button" aria-label="Переместить панель замечаний" title="Перетащите панель или используйте стрелки"><span aria-hidden="true">⠿</span></button>
<button id="bug-pencil" type="button" aria-keyshortcuts="Alt+Shift+B" aria-label="Добавить замечание для ИИ" title="Карандаш: добавить замечание (Alt+Shift+B)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5 4 4M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15z"/></svg></button>
<button id="bug-shot" type="button" aria-label="Снять и добавить скриншот" title="Снять и добавить скриншот" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h4l2-3h6l2 3h4v13H3z"/><circle cx="12" cy="13" r="3.5"/></svg></button>
<button id="bug-open" type="button" aria-label="Открыть замечания для ИИ" title="Замечания и выгрузка пакета"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h7l2-3h9v16H3zM3 7V4h7l2 3"/></svg><span id="bug-count">0</span></button>
<button id="bug-float-stop" type="button" aria-label="Остановить захват" title="Остановить захват" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2"/></svg></button>`;
host.append(toolbar);
const modalStack=[];
let captureHidden=false,position=null,drag=null,layerQueued=false,raiseLayer=false;
function placeToolbar(){
 if(!position)return;
 const {offsetWidth,offsetHeight}=toolbar;
 if(!offsetWidth||!offsetHeight)return;
 toolbar.style.left=Math.max(6,Math.min(innerWidth-offsetWidth-6,position.x))+'px';
 toolbar.style.top=Math.max(6,Math.min(innerHeight-offsetHeight-6,position.y))+'px';
 toolbar.style.right=toolbar.style.bottom='auto';
}
function syncLayer(){
 const target=modalStack.filter(el=>el.isConnected&&el.matches(':modal')).at(-1)||
  [...document.querySelectorAll('dialog:modal')].at(-1)||host;
 if(toolbar.parentElement!==target){
  if(toolbar.matches(':popover-open'))toolbar.hidePopover();
  target.append(toolbar);
 }
 if(captureHidden||raiseLayer){
  if(toolbar.matches(':popover-open'))toolbar.hidePopover();
 }
 raiseLayer=false;
 if(!captureHidden&&!toolbar.matches(':popover-open'))toolbar.showPopover();
 placeToolbar();
}
function scheduleLayer(){
 if(layerQueued)return;
 layerQueued=true;queueMicrotask(()=>{layerQueued=false;syncLayer();});
}
document.addEventListener('beforetoggle',event=>{
 if(!(event.target instanceof HTMLDialogElement))return;
 const index=modalStack.indexOf(event.target);
 if(index>=0)modalStack.splice(index,1);
 if(event.newState==='open')modalStack.push(event.target);
 scheduleLayer();
},true);
document.addEventListener('toggle',event=>{
 if(event.target===toolbar||event.newState!=='open'||!event.target.matches?.(':popover-open'))return;
 raiseLayer=true;scheduleLayer();
},true);
new MutationObserver(records=>{
 if(records.some(r=>r.target instanceof HTMLDialogElement||
  [...r.removedNodes].some(node=>node===toolbar.parentElement||node.contains?.(toolbar))))scheduleLayer();
}).observe(document.body,{attributes:true,attributeFilter:['open'],childList:true,subtree:true});
const grip=$('bug-grip');
grip.addEventListener('pointerdown',event=>{
 if(event.button!==0||drag)return;
 const rect=toolbar.getBoundingClientRect();
 drag={id:event.pointerId,x:event.clientX-rect.x,y:event.clientY-rect.y};
 grip.setPointerCapture(event.pointerId);
});
grip.addEventListener('pointermove',event=>{
 if(drag?.id!==event.pointerId)return;
 position={x:event.clientX-drag.x,y:event.clientY-drag.y};
 placeToolbar();
});
for(const event of ['pointerup','pointercancel','lostpointercapture'])grip.addEventListener(event,()=>{drag=null;});
grip.addEventListener('keydown',event=>{
 const delta={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[event.key];
 if(!delta)return;
 event.preventDefault();
 const rect=toolbar.getBoundingClientRect();
 position={x:rect.x+delta[0]*16,y:rect.y+delta[1]*16};
 placeToolbar();
});
root.addEventListener('resize',placeToolbar);
syncLayer();
let reports=[],draft=null,activeShot=0,awaitingShot=false,storageOk=false,serverUnreadable=false,loaded=false,persistQueue=Promise.resolve(),stream=null,video=null,busy=false,imageBusy=false,imageRevision=0,statusTimer=null,previewRevision=0,replaceDecision=null;
const now=()=>new Date().toISOString(),id=()=>crypto.randomUUID?crypto.randomUUID():Date.now()+'-'+Math.random().toString(36).slice(2);
function notify(text){$('bug-status').textContent=text;$('bug-status').hidden=false;clearTimeout(statusTimer);statusTimer=setTimeout(()=>$('bug-status').hidden=true,6000);}
function storageLabel(){
 if(demo)return 'Демо · замечания только до обновления.';
 if(server)return serverUnreadable?'Не удалось прочитать замечания на локальном сервере.':!storageOk?'Замечания только в памяти. Скачайте ZIP до закрытия вкладки.':server.label('reports');
 return storageOk?'Черновики сохранены в браузере.':'Хранилище недоступно или заполнено: замечания только в памяти. Скачайте ZIP до закрытия вкладки.';
}
function update(){ $('bug-count').textContent=String(reports.length);$('bug-open').setAttribute('aria-label','Замечания для ИИ: '+reports.length);$('bug-storage').textContent=storageLabel();$('bug-download').disabled=!reports.length||busy;$('bug-clear').disabled=!reports.length||busy;$('bug-stop').hidden=$('bug-float-stop').hidden=!stream;$('bug-shot').hidden=!awaitingShot;toolbar.toggleAttribute('data-draft',!!draft);$('bug-pencil').setAttribute('aria-label',draft?'Вернуться к замечанию':'Добавить замечание для ИИ');placeToolbar();document.querySelectorAll('#bug-items button').forEach(button=>button.disabled=busy||(!!draft&&button.hasAttribute('data-bug-edit'))); }
function dataURL(blob){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob);});}
const shotOf=()=>draft?.screenshots[activeShot];
function decodeStoredShot(shot){
 const encoded=shot.image?.png;
 if(!encoded?.startsWith('data:image/png;base64,'))throw Error('Invalid image');
 const bytes=Uint8Array.from(atob(encoded.slice(encoded.indexOf(',')+1)),c=>c.charCodeAt(0));
 const {png,...image}=shot.image;
 return {...shot,annotations:root.SpodBugAnnotations.items(shot),image:{...image,blob:new Blob([bytes],{type:'image/png'})}};
}
function deserialize(raw){
 if(!Array.isArray(raw))throw Error('Invalid drafts');
 return raw.map(report=>{
  const {image,region,annotations,captureSource,captureNote,screenshotAt,attachedAt,...meta}=report;
  const legacy={id:report.id,context:report.context,image,region,annotations,captureSource,captureNote,screenshotAt,attachedAt,comment:report.comment};
  return {...meta,screenshots:(report.screenshots||[legacy]).map(decodeStoredShot)};
 });
}

function readLegacy(){const raw=JSON.parse(localStorage.getItem(localKey));if(raw!==null)deserialize(raw);return raw;}
if(server)root.NavigatorReadLegacyReports=()=>{try{return readLegacy();}catch{return null;}};
function openStorage(){
 try{reports=deserialize(server?server.get('reports')??[]:demo?[]:readLegacy()??[]);storageOk=true;}
 catch{storageOk=false;serverUnreadable=!!server;}
 loaded=true;update();
}
function persist(){if(demo)return Promise.resolve();const copy=reports.slice();persistQueue=persistQueue.then(async()=>{try{const serial=await Promise.all(copy.map(async report=>({...report,screenshots:await Promise.all(report.screenshots.map(async shot=>{
 const {blob,...image}=shot.image;
 return {...shot,image:{...image,png:await dataURL(blob)}};
}))})));if(server)storageOk=!serverUnreadable&&server.save('reports',serial);else{localStorage.setItem(localKey,JSON.stringify(serial));storageOk=true;}}catch(_){storageOk=false;}update();});return persistQueue;}
if(server)document.addEventListener(server.event,()=>{if(loaded)$('bug-storage').textContent=storageLabel();});

function stopCapture(){if(stream)stream.getTracks().forEach(t=>t.stop());stream=null;if(video){video.srcObject=null;video=null;}update();}
root.addEventListener('pagehide',stopCapture);
function canvasBlob(canvas){return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('Не удалось создать PNG.')),'image/png'));}
async function decode(blob){const image=new Image(),src=URL.createObjectURL(blob);try{image.src=src;await image.decode();return image;}finally{URL.revokeObjectURL(src);}}
async function normalize(blob){if(!['image/png','image/jpeg','image/webp'].includes(blob?.type))throw Error('Поддерживаются PNG, JPEG и WebP.');if(blob.size>MAX_FILE)throw Error('Размер изображения должен быть не больше 20 МБ.');const image=await decode(blob);if(!image.naturalWidth||image.naturalWidth*image.naturalHeight>32000000)throw Error('Слишком большое изображение: максимум 32 млн пикселей.');const scale=Math.min(1,2560/Math.max(image.naturalWidth,image.naturalHeight)),canvas=document.createElement('canvas');canvas.width=Math.round(image.naturalWidth*scale);canvas.height=Math.round(image.naturalHeight*scale);canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);return{blob:await canvasBlob(canvas),width:canvas.width,height:canvas.height,original:{width:image.naturalWidth,height:image.naturalHeight}};}
async function capture(){
if(!navigator.mediaDevices?.getDisplayMedia)throw Error('Автоматический захват недоступен. Загрузите скриншот или вставьте его из буфера.');
if(!stream||stream.getVideoTracks()[0]?.readyState!=='live'){
stream=await navigator.mediaDevices.getDisplayMedia({video:{displaySurface:'browser'},audio:false,preferCurrentTab:true,selfBrowserSurface:'include'});
const track=stream.getVideoTracks()[0];if(!track){stopCapture();throw Error('Источник не передал изображение. Вставьте скриншот вручную.');}
track.addEventListener('ended',stopCapture,{once:true});video=document.createElement('video');video.muted=true;video.playsInline=true;video.srcObject=stream;await video.play();}
update();
// Wait for a fresh captured frame; never paint collector dialogs into the screenshot.
await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Не удалось получить кадр. Повторите захват или вставьте скриншот вручную.')),4000);const done=()=>{clearTimeout(timer);resolve();};if(video.requestVideoFrameCallback)video.requestVideoFrameCallback(done);else setTimeout(done,180);});
if(!video?.videoWidth)throw Error('Кадр недоступен. Вставьте скриншот вручную.');
const canvas=document.createElement('canvas');canvas.width=video.videoWidth;canvas.height=video.videoHeight;canvas.getContext('2d').drawImage(video,0,0);return normalize(await canvasBlob(canvas));
}
async function annotated(report){const image=await decode(report.image.blob),canvas=document.createElement('canvas');canvas.width=report.image.width;canvas.height=report.image.height;const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0,canvas.width,canvas.height);root.SpodBugAnnotations.paint(ctx,root.SpodBugAnnotations.items(report));return canvasBlob(canvas);}
const types={rectangle:'Область',arrow:'Стрелка',pin:'Метка'};
const allMarks=report=>report.screenshots.flatMap(shot=>shot.annotations).sort((a,b)=>a.number-b.number);
const nextNumber=()=>allMarks(draft).length+1;
const annotationUI=root.SpodBugAnnotations.mount($('bug-preview'),{
 nextNumber,
 onAdd(shape,focus=false){
  const shot=shotOf();
  if(!shot?.image||imageBusy)return;
  const annotation={...shape,id:id(),number:nextNumber(),comment:''};
  shot.annotations.push(annotation);
  renderComments();annotationUI.select(annotation.id);
  if(focus)document.querySelector('[data-annotation-comment="'+annotation.id+'"]')?.focus();
 },
 onSelect(selected){
  document.querySelectorAll('.bug-annotation-card').forEach(card=>card.classList.toggle('is-active',card.dataset.annotationId===selected));
 }
});
function syncAnnotations(){
 const shot=shotOf(),marks=allMarks(draft);
 marks.forEach((a,i)=>a.number=i+1);
 for(const item of draft.screenshots){
  const first=item.annotations.find(a=>a.type==='rectangle');
  item.region=first?{x:first.x,y:first.y,width:first.width,height:first.height}:null;
 }
 annotationUI.setAnnotations(shot.annotations);
 $('bug-comment').required=!marks.length;
 $('bug-comment-label').textContent=marks.length?'Общий комментарий (необязательно)':'Что не так или что нужно изменить?';
 $('bug-annotation-count').textContent=String(shot.annotations.length);
 $('bug-undo').disabled=!shot.annotations.length;
 $('bug-mark-hint').textContent=shot.annotations.length?'Заполните комментарий к каждой отметке на выбранном снимке.':'Добавьте отметки на снимок или напишите общий комментарий.';
}
function renderComments(){
 syncAnnotations();
 const shot=shotOf(),target=$('bug-annotation-comments');
 target.replaceChildren();
 for(const a of shot.annotations){
  const card=document.createElement('article'),row=document.createElement('div'),label=document.createElement('label');
  card.className='bug-annotation-card';card.dataset.annotationId=a.id;row.className='bug-annotation-heading';
  label.htmlFor='bug-note-'+a.id;label.textContent=a.number+' · '+(types[a.type]||'Отметка');
  const remove=document.createElement('button');
  remove.type='button';remove.textContent='Удалить';remove.setAttribute('aria-label','Удалить отметку '+a.number);
  remove.onclick=()=>{shot.annotations=shot.annotations.filter(item=>item.id!==a.id);renderComments();};
  const field=document.createElement('textarea');
  field.id=label.htmlFor;field.rows=2;field.maxLength=6000;field.required=true;field.dataset.annotationComment=a.id;field.value=a.comment||'';
  field.oninput=()=>{a.comment=field.value;};
  field.onfocus=()=>annotationUI.select(a.id);
  field.addEventListener('invalid',()=>$('bug-error').textContent='Добавьте комментарий к отметке '+a.number+'.');
  row.append(label,remove);card.append(row,field);target.append(card);
 }
}
function setTool(tool){
 annotationUI.setTool(tool);
 for(const [id,value] of [['bug-select','rectangle'],['bug-arrow','arrow'],['bug-pin','pin']])$(id).setAttribute('aria-pressed',String(value===tool));
 $('bug-draw-help').textContent=tool==='pin'?'Нажмите на снимок, чтобы поставить номер.':tool==='arrow'?'Проведите стрелку от номера к проблемному месту.':'Проведите по снимку, чтобы добавить область.';
}
function releasePreview(){
 ++previewRevision;annotationUI.clear();
 for(const id of ['bug-preview','bug-image-area','bug-annotation-tools','bug-draw-help'])$(id).hidden=true;
}
async function preview(){
 const shot=shotOf(),revision=++previewRevision;
 if(!shot?.image){releasePreview();return;}
 $('bug-preview').hidden=true;
 await annotationUI.setImage(shot.image.blob);
 if(shotOf()!==shot||revision!==previewRevision)return;
 annotationUI.setAnnotations(shot.annotations);
 for(const id of ['bug-preview','bug-image-area','bug-annotation-tools','bug-draw-help'])$(id).hidden=false;
}
function contextTitle(context){
 const page=context.page;
 return [page.breadcrumb||page.title||page.route,context.window?.title].filter(Boolean).join(' · ');
}
function renderShots(){
 const target=$('bug-shots');
 target.replaceChildren();
 draft.screenshots.forEach((shot,index)=>{
  const button=document.createElement('button');
  button.type='button';button.dataset.bugShot=String(index);button.title=contextTitle(shot.context);
  button.textContent='Снимок '+(index+1)+(shot.image?'':' · добавить файл');
  button.setAttribute('aria-pressed',String(index===activeShot));
  button.onclick=()=>{if(imageBusy||busy)return;rememberText();activeShot=index;renderShot(false);target.querySelector('[aria-pressed=true]')?.focus();};
  target.append(button);
 });
 if(draft.screenshots.length>1){
  const remove=document.createElement('button');
  remove.type='button';remove.textContent='Убрать выбранный снимок';remove.onclick=removeShot;
  target.append(remove);
 }
}
function renderShot(focus=true){
 const shot=shotOf();
 renderShots();renderComments();
 $('bug-context').textContent=contextTitle(shot.context)+' · '+new Date(shot.context.capturedAt).toLocaleString('ru-RU');
 $('bug-context-preview').textContent=JSON.stringify(shot.context,null,2);
 $('bug-capture-note').textContent=shot.captureNote||'Загрузите или вставьте скриншот.';
 $('bug-error').textContent='';
 preview().then(()=>{
  if(!focus||shotOf()!==shot||!$('bug-editor').open)return;
  $(shot.image?'bug-preview':'bug-paste-zone').focus({preventScroll:true});
 }).catch(error=>$('bug-error').textContent=error.message);
}
function editor(){
 if(!draft)return;
 awaitingShot=false;
 $('bug-title').textContent=draft.editing?'Изменить замечание':'Замечание для ИИ';
 $('bug-save').textContent=draft.editing?'Сохранить изменения':'Добавить замечание';
 $('bug-comment').value=draft.comment||'';$('bug-expected').value=draft.expected||'';
 if(!$('bug-editor').open)$('bug-editor').showModal();
 setTool('rectangle');renderShot();update();
}
function rememberText(){
 if(!draft||!$('bug-editor').open)return;
 draft.comment=$('bug-comment').value;draft.expected=$('bug-expected').value;
}
let reportOpener=null;
function minimize(add=false){
 if(!draft||busy||imageBusy)return;
 rememberText();awaitingShot=add;
 $('bug-editor').close();
 if($('bug-list').open)$('bug-list').close();
 syncLayer();update();
 $(add?'bug-shot':'bug-pencil').focus({preventScroll:true});
}
function discard(){
 ++imageRevision;draft=null;activeShot=0;awaitingShot=false;releasePreview();
 $('bug-editor').close();syncLayer();update();
 if(reportOpener?.isConnected&&!reportOpener.matches('iframe'))reportOpener.focus({preventScroll:true});
 reportOpener=null;
}
function captureError(error){
 if(error.name==='NotAllowedError')return 'Захват отменён или запрещён. Загрузите скриншот или вставьте его через Ctrl+V / ⌘V.';
 if(error.name==='InvalidStateError')return 'Окно сайта не получило фокус для захвата. Нажмите «Повторить захват» или вставьте скриншот через Ctrl+V / ⌘V.';
 return error.message||'Не удалось получить снимок. Загрузите его файлом или вставьте из буфера.';
}
function blankShot(context){return {id:id(),context,image:null,annotations:[],region:null,captureSource:'manual'};}
async function start(){
 if(!loaded){notify('Подождите, восстанавливаются замечания.');return;}
 if(busy||imageBusy)return;
 if(draft){if(!$('bug-editor').open){$('bug-list').close();editor();}else minimize();return;}
 if(reports.length>=MAX_REPORTS){notify('В пакете уже 30 замечаний. Скачайте пакет и очистите список.');return;}
 reportOpener=document.activeElement;
 $('bug-list').close();
 const context=root.ReliefBugContext.snapshot();
 activeShot=0;draft={id:id(),createdAt:now(),context,comment:'',expected:'',screenshots:[blankShot(context)]};
 await takeShot();
}
async function takeShot({append=false,replace=false}={}){
 if(!draft||busy||imageBusy)return;
 rememberText();
 if(replace&&!await confirmReplacement())return;
 const context=append||replace?root.ReliefBugContext.snapshot():shotOf().context;
 if(append){
  const next=blankShot(context);
  if(shotOf().image){draft.screenshots.push(next);activeShot=draft.screenshots.length-1;}
  else draft.screenshots[activeShot]=next;
 }
 const shot=shotOf();
 busy=true;awaitingShot=false;captureHidden=true;
 $('bug-editor').close();$('bug-list').close();syncLayer();update();
 try{
  const image=await capture();
  Object.assign(shot,{image,context,annotations:[],region:null,captureSource:stream?.getVideoTracks()[0]?.getSettings?.().displaySurface||'display',screenshotAt:now(),attachedAt:null,
   captureNote:'Снимок готов. Добавьте области, стрелки или номера и заполните комментарии к ним.'});
 }catch(error){shot.captureNote=captureError(error);}
 finally{busy=false;captureHidden=false;editor();syncLayer();}
}
function confirmReplacement(remove=false){
 if(!(remove?shotOf().image:shotOf().annotations.length))return Promise.resolve(true);
 $('bug-replace-title').textContent=remove?'Убрать выбранный снимок?':'Заменить снимок?';
 $('bug-replace-ok').textContent=remove?'Убрать снимок':'Заменить снимок';
 return new Promise(resolve=>{replaceDecision=resolve;$('bug-replace').showModal();});
}
function resolveReplacement(value){
 $('bug-replace').close();const resolve=replaceDecision;replaceDecision=null;resolve?.(value);
}
async function removeShot(){
 if(busy||imageBusy||!await confirmReplacement(true))return;
 rememberText();
 draft.screenshots.splice(activeShot,1);activeShot=Math.min(activeShot,draft.screenshots.length-1);renderShot();
}
$('bug-replace-ok').onclick=()=>resolveReplacement(true);
$('bug-replace-cancel').onclick=()=>resolveReplacement(false);
$('bug-replace').addEventListener('cancel',e=>{e.preventDefault();resolveReplacement(false);});
$('bug-recapture').onclick=()=>takeShot({replace:true});
$('bug-add-shot').onclick=()=>minimize(true);
$('bug-minimize').onclick=()=>minimize();
$('bug-shot').onclick=()=>takeShot({append:true});
$('bug-select').onclick=()=>setTool('rectangle');
$('bug-arrow').onclick=()=>setTool('arrow');
$('bug-pin').onclick=()=>setTool('pin');
$('bug-centered').onclick=()=>annotationUI.addCentered();
$('bug-undo').onclick=()=>{if(shotOf()?.annotations.length){shotOf().annotations.pop();renderComments();}};
async function attach(blob,source){
 if(!draft||imageBusy||busy)return;
 rememberText();const current=draft,shot=shotOf(),revision=++imageRevision;imageBusy=true;$('bug-save').disabled=true;$('bug-error').textContent='';
 try{
  const image=await normalize(blob);
  if(draft!==current||revision!==imageRevision||!await confirmReplacement()||draft!==current)return;
  Object.assign(shot,{image,region:null,annotations:[],captureSource:source,attachedAt:now(),screenshotAt:null,captureNote:'Скриншот добавлен. Разметьте его и заполните комментарии.'});
  renderShot(false);
 }catch(error){if(draft===current)$('bug-error').textContent=error.message;}
 finally{imageBusy=false;$('bug-save').disabled=false;}
}
$('bug-attach').onclick=()=>$('bug-file').click();
$('bug-file').onchange=e=>{if(e.target.files[0])attach(e.target.files[0],'file');e.target.value='';};
$('bug-editor').addEventListener('paste',e=>{
 const image=[...(e.clipboardData?.items||[])].find(item=>item.kind==='file'&&item.type.startsWith('image/'));
 if(image){e.preventDefault();attach(image.getAsFile(),'clipboard');}
});
$('bug-paste').onclick=async()=>{
 try{
  if(!navigator.clipboard?.read)throw Error();
  const items=await navigator.clipboard.read();
  for(const item of items){
   const type=item.types.find(t=>['image/png','image/jpeg','image/webp'].includes(t));
   if(type){await attach(await item.getType(type),'clipboard');return;}
  }
  $('bug-error').textContent='В буфере нет изображения. Скопируйте скриншот и нажмите Ctrl+V / ⌘V.';
 }catch(_){
  $('bug-error').textContent='Нажмите на область вставки и используйте Ctrl+V / ⌘V. Разрешение на чтение буфера не требуется.';
  $('bug-paste-zone').focus();
 }
};
$('bug-cancel').onclick=()=>{if(!busy)discard();};
$('bug-editor').addEventListener('cancel',e=>{if(e.target===$('bug-editor')){e.preventDefault();if(!busy)discard();}});
$('bug-form').onsubmit=async e=>{
 e.preventDefault();
 if(imageBusy||busy||!draft)return;
 rememberText();
 const shots=draft.screenshots.filter(shot=>shot.image);
 if(!shots.length){
  $('bug-error').textContent='Приложите скриншот: загрузите файл или вставьте изображение через Ctrl+V / ⌘V.';$('bug-paste-zone').focus();return;
 }
 const invalid=draft.screenshots.findIndex(shot=>shot.annotations.some(a=>!a.comment.trim()));
 if(invalid>=0){
  activeShot=invalid;renderShot(false);
  $('bug-error').textContent='Заполните комментарии ко всем отметкам.';
  const mark=shotOf().annotations.find(a=>!a.comment.trim());
  $('bug-note-'+mark.id).focus();return;
 }
 if(!allMarks(draft).length&&!draft.comment.trim()){$('bug-comment').focus();return;}
 busy=true;$('bug-save').disabled=true;
 try{
  if(!draft.editing)draft.context.historyAtSave=root.ReliefBugContext.snapshot().history;
  const saved={...draft,annotationSchemaVersion:2,screenshots:shots.map(shot=>({...shot,annotations:shot.annotations.map(a=>({...a,comment:a.comment.trim()}))})),
   comment:draft.comment.trim(),updatedAt:now()};
  delete saved.editing;
  const index=reports.findIndex(r=>r.id===saved.id);
  if(index>=0)reports[index]=saved;else reports.push(saved);
  await persist();discard();
  if($('bug-list').open){list();$('bug-list-close').focus();}
  notify(demo?'Замечание добавлено в деморежиме.':server&&storageOk?storageLabel():storageOk?'Замечание добавлено. Скачать пакет можно через кнопку с папкой.':'Замечание в памяти. Скачайте пакет до закрытия вкладки.');
 }finally{busy=false;$('bug-save').disabled=false;update();}
};
function list(){
 const target=$('bug-items');target.replaceChildren();
 reports.forEach((report,index)=>{
  const card=document.createElement('article');card.className='bug-card';
  const title=document.createElement('h3');title.textContent=(index+1)+'. '+(report.context.page.title||report.context.page.route);
  const comment=document.createElement('p');comment.textContent=[report.comment,...allMarks(report).map(a=>a.number+'. '+a.comment)].filter(Boolean).join('\n');
  const meta=document.createElement('small');meta.textContent=new Date(report.createdAt).toLocaleString('ru-RU')+' · Снимков: '+report.screenshots.length;
  const buttons=document.createElement('div');buttons.className='bug-buttons';
  const edit=document.createElement('button');edit.type='button';edit.dataset.bugEdit='';edit.textContent='Просмотреть / изменить';
  edit.onclick=()=>{
   if(draft)return;
   activeShot=0;draft={...report,context:{...report.context},screenshots:report.screenshots.map(shot=>({...shot,annotations:shot.annotations.map(a=>({...a}))})),editing:true};
   editor();
  };
  const remove=document.createElement('button');remove.type='button';remove.textContent='Удалить';
  remove.onclick=async()=>{reports=reports.filter(r=>r.id!==report.id);await persist();list();};
  buttons.append(edit,remove);card.append(title,comment,meta,buttons);target.append(card);
 });
 if(!reports.length)target.textContent='Пока нет замечаний. Нажмите плавающий карандаш.';
 update();
}
function openList(){
 if(!loaded){notify('Восстанавливаются замечания…');return;}
 if(busy||imageBusy)return;
 if($('bug-list').open&&!$('bug-editor').open){$('bug-list').close();return;}
 if($('bug-editor').open){rememberText();$('bug-editor').close();}
 $('bug-list-error').textContent='';list();
 if(!$('bug-list').open)$('bug-list').showModal();
}
root.addEventListener('relief-bug-report-request',start);
root.addEventListener('keydown',event=>{
 if(event.altKey&&event.shiftKey&&event.code==='KeyB'&&!event.ctrlKey&&!event.metaKey){
  event.preventDefault();event.stopImmediatePropagation();start();
 }
},true);
$('bug-pencil').onclick=start;
$('bug-open').onclick=openList;
$('bug-list-close').onclick=()=>$('bug-list').close();
$('bug-stop').onclick=$('bug-float-stop').onclick=stopCapture;
$('bug-clear').onclick=()=>$('bug-confirm').showModal();
$('bug-clear-cancel').onclick=()=>$('bug-confirm').close();
$('bug-clear-confirm').onclick=async()=>{reports=[];await persist();$('bug-confirm').close();list();};
function json(value){return JSON.stringify(value,null,2)+'\n';}
async function exportFiles(){
 const files=[],index=[];
 for(const [i,report] of reports.entries()){
  const folder='reports/'+String(i+1).padStart(3,'0')+'/';
  const screenshots=[],sections=[];
  for(const [j,shot] of report.screenshots.entries()){
   const name=j?'screenshot-'+(j+1)+'.png':'screenshot.png';
   const {id,context,captureSource,screenshotAt,attachedAt,region,annotations,image}=shot;
   screenshots.push({id,screenshot:name,context,captureSource,screenshotAt,attachedAt,region,annotations,image:{width:image.width,height:image.height,original:image.original}});
   files.push({name:folder+name,data:await annotated(shot)});
   sections.push('## Снимок '+(j+1)+'\n\nСтраница: '+contextTitle(context)+'\n\nМаршрут: '+context.page.route+'\n\nВремя фиксации: '+context.capturedAt+'\n\n![Скриншот '+(j+1)+'](./'+name+')\n\n'+annotations.map(a=>'### Отметка '+a.number+' · '+(types[a.type]||a.type)+'\n\n'+a.comment).join('\n\n'));
  }
  const {screenshots:_,...reportMeta}=report;
  const [first]=screenshots;
  const meta={...first,...reportMeta,annotationSchemaVersion:2,selectionUnits:'pixels in each normalized screenshot',screenshots};
  index.push({id:report.id,createdAt:report.createdAt,page:report.context.page,report:folder+'report.md',screenshot:folder+first.screenshot,screenshots:screenshots.map(shot=>folder+shot.screenshot)});
  files.push({name:folder+'metadata.json',data:json(meta)},{name:folder+'report.md',data:'# Замечание '+(i+1)+'\n\n'+(report.comment||'См. комментарии к пронумерованным отметкам.')+'\n\n'+sections.join('\n\n')+'\n\n## Ожидаемый результат\n'+(report.expected||'Не указан отдельно; см. комментарий.')+'\n\nКонтекст и действия до каждого снимка: [metadata.json](./metadata.json).\n'});
 }
 files.unshift({name:'README.md',data:'# Рельеф — пакет замечаний для ИИ\n\nНачните с session.json. Откройте report.md и metadata.json каждого замечания, затем размеченные PNG. В массиве screenshots у каждого снимка свои контекст, координаты и комментарии. Номера отметок сквозные в пределах замечания.\n\nЖурнал context.history.events содержит до 100 действий без содержимого полей, карточек и URL. truncated означает, что начало обрезано. captureSource и attachedAt различают захват и ручное прикрепление. Перед передачей проверьте данные, видимые на снимках.\n'},{name:'session.json',data:json({schemaVersion:2,exportedAt:now(),count:reports.length,reports:index})});
 return files;
}
$('bug-download').onclick=async()=>{
 if(busy||!reports.length)return;
 busy=true;update();$('bug-download').textContent='Собирается пакет…';
 try{
  const blob=await root.SpodBugZip.zip(await exportFiles()),url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download='Relief-bug-reports-'+new Date().toISOString().replace(/[:.]/g,'-')+'.zip';a.hidden=true;
  $('bug-list').append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
  notify('Скачивание пакета начато. Замечания сохранены до отдельной очистки.');
 }catch(error){$('bug-list-error').textContent='Не удалось собрать пакет: '+error.message;}
 finally{busy=false;$('bug-download').textContent='Скачать пакет для ИИ';update();}
};
openStorage();
})(globalThis);
