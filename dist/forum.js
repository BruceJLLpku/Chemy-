/* Public discussion reads use RLS. Every mutation is validated by forum_action. */
(function(){
 'use strict';
 const $=id=>document.getElementById(id),safe=escapeHtml;
 const state={client:null,user:null,profile:null,people:new Map(),ready:false,error:'',thread:null,replies:[],page:0,topic:'all',unresolved:false,team:false,mode:'new_thread',edit:null,replyTo:null,generation:0};
 const expanded=new Set();
 let startup,io,refreshTimer,mathPromise;
 const threadDialog=document.createElement('dialog');threadDialog.id='forum-thread-dialog';threadDialog.className='forum-dialog';threadDialog.setAttribute('aria-label','题目讨论');
 threadDialog.innerHTML='<header><h2>题目讨论</h2><button type="button" data-forum-close aria-label="关闭讨论">×</button></header><p id="forum-thread-status" role="status" aria-live="polite"></p><div id="forum-thread-content"></div>';
 document.body.append(threadDialog);
 const editor=document.createElement('dialog');editor.id='forum-editor';editor.className='forum-dialog';editor.setAttribute('aria-labelledby','forum-editor-heading');
 editor.innerHTML=`<header><h2 id="forum-editor-heading">发起讨论</h2><button type="button" data-forum-close aria-label="关闭编辑">×</button></header><p id="forum-editor-status" role="status" aria-live="polite"></p><form id="forum-compose"><p id="f-context"></p><label id="forum-kind-label">类型<select name="kind"><option value="question">提问</option><option value="chat">交流</option></select></label><div class="f-tools"><button type="button" data-format="0"><b>加粗</b></button><button type="button" data-format="1">行内公式</button><button type="button" data-format="2">独立公式</button><button type="button" data-format="3">引用</button><button type="button" data-format="4">列表</button></div><label class="f-text"><textarea aria-label="内容" name="body" rows="6" maxlength="12000" placeholder="描述你的思路、卡住的步骤，或想交流的内容。" ></textarea></label><div class="f-foot"><span id="f-draft"></span><span id="f-count"></span></div><p class="forum-help">图片最多 3 张，每张不超过 5 MB，支持 PNG、JPEG、WebP。</p><div id="forum-existing-images"></div><label>添加图片<input name="files" type="file" accept="image/png,image/jpeg,image/webp" multiple></label><div class="forum-actions"><button type="button" id="forum-preview">预览</button><button type="submit" class="f-primary" id="forum-publish">发布</button></div><section id="forum-preview-content" hidden></section></form>`;
 document.body.append(editor);
 const nameDialog=document.createElement('dialog');nameDialog.className='forum-dialog';nameDialog.id='forum-name-dialog';nameDialog.innerHTML='<header><h2>论坛昵称</h2><button type="button" data-forum-close aria-label="关闭昵称设置">×</button></header><p>讨论中只展示昵称，不公开邮箱。</p><p id="forum-name-status" role="status"></p><form id="forum-name-form"><label>昵称<input name="nickname" minlength="2" maxlength="30" required autocomplete="nickname"></label><button>保存昵称</button></form>';document.body.append(nameDialog);
 document.addEventListener('click',e=>{const close=e.target.closest('[data-forum-close]');if(close)close.closest('dialog').close();});
 const date=x=>new Date(x).toLocaleString('zh-CN');
 function explain(e){if(/fetch|network|timeout|load failed/i.test(e?.message||''))return '网络连接失败，请稍后重试。';const s=e?.message||'连接失败，请稍后重试。';return /PGRST|schema cache|does not exist|Could not find/i.test(s)?'讨论区正在开通，稍后刷新即可。':s;}
 async function init(){
  if(startup)return startup;
  startup=(async()=>{const {client,user}=await ChemyAccount.connection();state.client=client;state.user=user;await identity();const {error}=await client.from('forum_profiles').select('user_id').limit(1);if(error)throw error;state.ready=true;state.error='';return true;})().catch(e=>{state.ready=false;state.error=explain(e);startup=null;return false;});return startup;
 }
 async function identity(){
  const {client,user}=await ChemyAccount.connection();state.client=client;state.user=user;state.profile=null;
  if(user){const {data,error}=await client.from('forum_profiles').select('*').eq('user_id',user.id).maybeSingle();if(error)throw error;state.profile=data;if(data)state.people.set(user.id,data);}
  $('forum-admin-link').hidden=!state.profile?.is_admin;
 }
 async function people(ids){const missing=[...new Set(ids)].filter(id=>id&&!state.people.has(id));while(missing.length){const {data,error}=await state.client.from('forum_profiles').select('*').in('user_id',missing.splice(0,50));if(error)throw error;data.forEach(p=>state.people.set(p.user_id,p));}}
 function person(id){const p=state.people.get(id);return `${safe(p?.display_name||'用户')} ${p?.is_team?'<span class="forum-badge">Chemy 团队成员</span>':''}${p?.is_admin?'<span class="forum-badge admin">管理员</span>':''}`;}
 function md(text){return String(text||'').split(/(```[\s\S]*?```)/g).map(part=>{if(part.startsWith('```'))return '<pre><code>'+safe(part.slice(3,-3))+'</code></pre>';return safe(part).replace(/`([^`\n]+)`/g,'<code>$1</code>').replace(/\*\*([^*\n]+)\*\*/g,'<strong>$1</strong>').replace(/\*([^*\n]+)\*/g,'<em>$1</em>').split('\n').map(line=>/^[-*] /.test(line)?'<div class="forum-bullet">• '+line.slice(2)+'</div>':line.startsWith('&gt; ')?'<blockquote>'+line.slice(5)+'</blockquote>':line+'<br>').join('');}).join('');}
 function content(post){return '<div class="forum-body">'+(post.is_deleted?'这条发言已删除。':md(post.body))+'</div>'+(!post.is_deleted?(post.images||[]).map(path=>'<img class="forum-image" loading="lazy" alt="讨论附图" data-forum-image="'+safe(path)+'">').join(''):'');}
 async function decorate(root){
  if(!root?.isConnected)return;
  const imgs=[...root.querySelectorAll('[data-forum-image]')];if(imgs.length&&state.client){try{const paths=[...new Set(imgs.map(i=>i.dataset.forumImage))];const {data,error}=await state.client.storage.from('forum-images').createSignedUrls(paths,60);if(error)throw error;for(const item of data||[]){const url=item.signedUrl;if(url)imgs.filter(i=>i.dataset.forumImage===item.path).forEach(i=>i.src=url);}}catch{imgs.forEach(i=>i.alt='图片暂时无法加载，重新打开讨论可重试');}}
  if(![...root.querySelectorAll('.forum-body')].some(node=>/\$|\\\(|\\\[/.test(node.textContent)))return;
  try{if(!mathPromise){const link=document.createElement('link');link.rel='stylesheet';link.href='https://cdn.jsdelivr.net/npm/katex@0.19.1/dist/katex.min.css';document.head.append(link);mathPromise=import('https://cdn.jsdelivr.net/npm/katex@0.19.1/dist/contrib/auto-render.mjs');}const math=await mathPromise;if(root.isConnected)math.default(root,{delimiters:[{left:'$$',right:'$$',display:true},{left:'$',right:'$',display:false},{left:'\\(',right:'\\)',display:false},{left:'\\[',right:'\\]',display:true}],throwOnError:false,trust:false,maxExpand:1000});}catch{ /* Keep readable source formulas when the renderer is unavailable. */ }
 }
 function discussionSummary(body){const text=Array.from(String(body||'').replace(/\s+/g,' ').trim()).slice(0,140).join('');return Array.from(text).length>=2?text:text?text+'…':'图片讨论';}
 function card(t){return `<article class="forum-thread-card"><button type="button" class="forum-thread-main" data-open-thread="${safe(t.id)}"><span class="forum-kind">${t.kind==='question'?(t.accepted_reply?'已解决':'提问'):'交流'}</span><span>${safe(t.is_deleted?'原帖已删除':t.body.slice(0,180))}</span><small>${person(t.author_id)} · ${date(t.created_at)} · <span data-card-reply-count>${t.forum_replies?.[0]?.count||0} 条回复</span>${t.is_locked?' · 已关闭':''}</small></button><div class="forum-inline-replies" data-inline-thread="${safe(t.id)}" data-inline-count="${t.forum_replies?.[0]?.count||0}" data-inline-accepted="${safe(t.accepted_reply||'')}" data-inline-locked="${t.is_locked}"></div><div class="forum-actions"><button type="button" data-quick-reply="${safe(t.id)}" ${t.is_locked?'disabled':''}>回复</button><button type="button" data-open-thread="${safe(t.id)}">查看全部回复</button></div><p class="forum-card-status" role="status"></p></article>`;}
 async function loadCardReplies(container,offset=0){
  if(container.dataset.busy==='true')return;container.dataset.busy='true';const version=state.generation;
  try{const {data,error,count}=await state.client.from('forum_replies').select('*',{count:'exact'}).eq('thread_id',container.dataset.inlineThread).order('created_at').range(offset,offset+19);if(error)throw error;await people(data.map(r=>r.author_id));if(!container.isConnected||version!==state.generation)return;
   container.dataset.inlineCount=count;const countLabel=container.closest('.forum-thread-card')?.querySelector('[data-card-reply-count]');if(countLabel)countLabel.textContent=count+' 条回复';
   if(offset===0){container.replaceChildren();container.replyAuthors=new Map();}container.querySelector('[data-inline-more]')?.remove();container.querySelector('.inline-reply-error')?.remove();data.forEach(r=>container.replyAuthors.set(r.id,r.author_id));
   container.insertAdjacentHTML('beforeend',data.map(r=>`<article class="forum-inline-reply${r.id===container.dataset.inlineAccepted?' accepted':''}" data-inline-reply="${safe(r.id)}"><p class="forum-meta">${person(r.author_id)} · ${date(r.created_at)}${r.reply_to?' · 回复 '+person(container.replyAuthors.get(r.reply_to)):''}${r.is_hidden?' · 已隐藏':''}</p>${r.id===container.dataset.inlineAccepted?'<span class="forum-kind">已采纳</span>':''}${content(r)}${!r.is_deleted&&container.dataset.inlineLocked!=='true'?`<button type="button" data-quick-reply="${safe(container.dataset.inlineThread)}" data-parent-reply="${safe(r.id)}">回复</button>`:''}</article>`).join(''));
   const next=offset+data.length;if(next<count)container.insertAdjacentHTML('beforeend',`<button type="button" data-inline-more="${next}">加载更多回复（还有 ${count-next} 条）</button>`);decorate(container);
  }catch(e){if(container.isConnected)container.insertAdjacentHTML('beforeend','<p class="inline-reply-error">'+safe(explain(e))+'</p><button type="button" data-inline-more="'+offset+'">重试加载回复</button>');}
  finally{delete container.dataset.busy;}
 }
 function hydrateCardReplies(root){root.querySelectorAll('[data-inline-thread]').forEach(container=>{if(Number(container.dataset.inlineCount)>0)loadCardReplies(container);});}
 async function quickReply(button){const note=button.closest('.forum-thread-card')?.querySelector('.forum-card-status');button.disabled=true;try{if(!await init())throw Error(state.error);const {data,error}=await state.client.from('forum_threads').select('*').eq('id',button.dataset.quickReply).single();if(error)throw error;if(data.is_locked)throw Error('此讨论已关闭，暂停新增回复。');state.thread=data;state.replyTo=button.dataset.parentReply||null;state.quickReply=true;await compose('new_reply');}catch(e){if(note)note.textContent=explain(e);}finally{button.disabled=false;}}

 async function loadInline(node,all=false){
  if(node.dataset.forumBusy==='true')return;node.dataset.forumBusy='true';let version;
  const qid=node.dataset.discussion;
  try{
   node.innerHTML='<p class="forum-loading">正在读取本题讨论…</p>';
   if(!await init())throw Error(state.error);version=state.generation;
   const query=state.client.from('forum_threads').select('*,forum_replies!forum_replies_thread_id_fkey(count)',{count:'exact'}).eq('question_id',qid).order('last_activity',{ascending:false});const {data,error,count}=await query.limit(all?50:3);if(error)throw error;await people(data.map(t=>t.author_id));if(!node.isConnected||version!==state.generation)return;
   const label=node.closest('.discussion-toggle')?.querySelector('[data-discussion-label]');if(label)label.textContent=`讨论与提问（${count}）`;
   node.innerHTML=data.map(card).join('')+(data.length?'':'<p>还没有讨论。可以提出疑问，或分享你的解题思路。</p>')+'<div class="forum-actions"><button type="button" data-new-discussion="'+safe(qid)+'">发起提问 / 交流</button><button type="button" data-all-discussion="'+safe(qid)+'">查看全部讨论</button></div>';hydrateCardReplies(node);
  }catch(e){if(node.isConnected)node.innerHTML='<p>'+safe(explain(e))+'</p><button type="button" data-retry-discussion="'+safe(qid)+'">重试</button>';}
  finally{delete node.dataset.forumBusy;if(version!==undefined&&version!==state.generation&&node.isConnected&&node.closest('details')?.open)setTimeout(()=>loadInline(node),0);}
 }
 function mount(){if(!ready)return;document.querySelectorAll('[data-discussion]:not([data-forum-mounted])').forEach(node=>{node.dataset.forumMounted='true';const panel=node.closest('.discussion-toggle');if(panel){panel.open=expanded.has(node.dataset.discussion);if(panel.open)loadInline(node);}});}
 document.addEventListener('toggle',event=>{const panel=event.target;if(!panel.classList?.contains('discussion-toggle'))return;const node=panel.querySelector('[data-discussion]');if(panel.open){expanded.add(node.dataset.discussion);loadInline(node);}else expanded.delete(node.dataset.discussion);},true);
 async function call(action,payload){const {data,error}=await state.client.rpc('forum_action',{action,payload:{...payload,expected_user:state.user?.id}});if(error)throw error;return data;}
 async function mustPost(){if(!await init())throw Error(state.error);await identity();if(!state.user){$('account-launch').click();return false;}if(!state.profile){editName();return false;}return true;}
 async function editName(){if(!await init()){return;}if(!state.user){$('account-launch').click();return;}$('forum-name-status').textContent='';$('forum-name-form').elements.nickname.value=state.profile?.display_name||'';nameDialog.showModal();}
 $('forum-name-form').onsubmit=async e=>{e.preventDefault();const b=e.target.querySelector('button');b.disabled=true;try{await call('set_name',{name:e.target.elements.nickname.value});state.people.delete(state.user.id);await identity();nameDialog.close();}catch(e){$('forum-name-status').textContent=explain(e);}finally{b.disabled=false;}};
 let composeQuestion='',keptImages=[];
 const picker=document.createElement('dialog');
 picker.className='forum-dialog';picker.id='f-picker';picker.setAttribute('aria-label','选择讨论题目');
 document.body.append(picker);
 async function pickQuestion(){
  picker.innerHTML=`<header><h2>选择讨论题目</h2><button data-forum-close aria-label="关闭选题">×</button></header>
   <div class="f-pick-filter"><input type="search" aria-label="搜索题目" placeholder="输入题名、届次或专题题号" autofocus>
   <select aria-label="选择专题">${option('all','全部专题',state.topic)+topics.map(t=>option(t,t,state.topic)).join('')}</select></div>
   <p role="status" class="forum-help">正在读取可讨论题目…</p><div id="f-pick-list"></div>`;
  picker.showModal();
  const result=$('f-pick-list'),note=picker.querySelector('p'),input=picker.querySelector('input'),select=picker.querySelector('select');
  try{
   if(!await init())throw Error(state.error);
   const registry=await collect(()=>state.client.from('forum_questions').select('question_id',{count:'exact'}).order('question_id'));
   if(!result.isConnected||!picker.open)return;
   const ids=new Set(registry.map(q=>q.question_id));
   const items=questions.filter(q=>ids.has(q.id));
   let limit=20;
   function filter(){
    const terms=input.value.trim().split(/\s+/).map(matchKey);
    const found=items.filter(q=>(select.value==='all'||q.topic===select.value)&&terms.every(term=>/^\d+$/.test(term)?String(numbers[q.id])===term:matches([term],questionTitle(q)+' '+questionInfo(q)+' '+q.id)));
    note.textContent=`匹配 ${found.length} 题 · 仅列出已开放讨论的题目`;
    result.innerHTML=found.slice(0,limit).map(q=>`<div><button data-pick-board="${safe(q.id)}"><strong>${safe(questionTitle(q))}</strong><small>${safe(questionInfo(q))}</small></button><button data-go-question="${safe(q.id)}">看原题</button></div>`).join('')+(found.length>limit?'<button data-pick-more>显示更多题目</button>':'');
   }
   input.oninput=select.onchange=()=>{limit=20;filter();};
   result.onclick=e=>{
    const b=e.target.closest('button');
    if(!b)return;
    if(b.hasAttribute('data-pick-more')){limit+=20;filter();}
    if(b.dataset.pickBoard){picker.close();state.replyTo=null;compose('new_thread',null,b.dataset.pickBoard);}
   };
   filter();
  }catch(e){note.textContent=explain(e);result.innerHTML='<button>重新读取</button>';result.onclick=()=>{picker.close();pickQuestion();};}
 }
 let draftKey='',previewUrls=[],pendingCompose=null;
 const formBody=$('forum-compose').elements.body;
 function saveDraft(){
  if(!draftKey)return;
  const body=formBody.value;
  const ok=localSet(draftKey,body?{body,kind:$('forum-compose').elements.kind.value}:null);
  $('f-draft').textContent=ok?(body?'文字草稿已存本机':''):'本机无法保存草稿';
 }
 function updateCount(){
  $('f-count').textContent=formBody.value.length+' / 12000';
 }
 function clearPreview(){
  previewUrls.forEach(url=>URL.revokeObjectURL(url));previewUrls=[];
  $('forum-preview-content').hidden=true;$('forum-preview-content').replaceChildren();
  $('forum-preview').textContent='预览';
 }
 $('forum-compose').addEventListener('input',e=>{
  if(e.target.name!=='files'){saveDraft();updateCount();}
  clearPreview();
 });
 editor.addEventListener('close',()=>{clearPreview();draftKey='';});
 editor.addEventListener('keydown',e=>{
  if((e.ctrlKey||e.metaKey)&&e.key==='Enter'&&!e.isComposing&&!$('forum-publish').disabled){e.preventDefault();$('forum-compose').requestSubmit();}
 });
 editor.addEventListener('click',e=>{
  const b=e.target.closest('[data-format]');
  if(!b)return;
  const [left,right,sample]=[['**','**','重点'],['$','$','x^2'],['$$','$$','K_c'],['> ','','引用内容'],['- ','','步骤']][Number(b.dataset.format)];
  const {selectionStart:a,selectionEnd:z}=formBody,text=formBody.value.slice(a,z)||sample;
  const prefix=(left.includes(' ')&&a&&formBody.value[a-1]!=='\n'?'\n':'')+left;
  if(formBody.value.length+prefix.length+right.length+text.length-z+a>12000)return;
  formBody.setRangeText(prefix+text+right,a,z);formBody.focus();formBody.setSelectionRange(a+prefix.length,a+prefix.length+text.length);
  formBody.dispatchEvent(new Event('input',{bubbles:true}));
 });
 function resumeCompose(){
  const pending=pendingCompose;pendingCompose=null;
  if(!pending||!ChemyAccount.isSignedIn())return;
  if(pending.owner&&pending.owner!==state.user?.id)return;
  state.thread=pending.thread;state.replyTo=pending.parent;state.quickReply=pending.quick;
  compose(...pending.args);
 }
 $('account-dialog').addEventListener('close',resumeCompose);
 nameDialog.addEventListener('close',()=>{if(state.profile)resumeCompose();else pendingCompose=null;});
 async function compose(mode,item,questionId){
  try{
   if(mode==='new_thread'){state.quickReply=false;state.replyTo=null;}
   const pending={args:[mode,item,questionId],owner:state.user?.id,thread:state.thread,parent:state.replyTo,quick:state.quickReply};
   if(!await mustPost()){pendingCompose=pending;return;}
   state.mode=mode;state.edit=item||null;composeQuestion=questionId||state.thread?.question_id;
   if(mode==='new_thread'){
    const {data,error}=await state.client.from('forum_questions').select('question_id').eq('question_id',composeQuestion).maybeSingle();
    if(error)throw error;
    if(!data)throw Error('这道题暂未开放讨论，请先选择其他题目。');
   }
   keptImages=[...(item?.images||[])];
   const form=$('forum-compose'),q=byId.get(composeQuestion);
   form.reset();clearPreview();
   draftKey=mode.startsWith('new_')?['chemy','forum','draft',state.user.id,mode,mode==='new_thread'?composeQuestion:state.thread.id,state.replyTo||''].join(':'):'';
   const draft=draftKey?localGet(draftKey):null;
   form.elements.kind.value=item?.kind||draft?.kind||'question';
   formBody.value=item?.body||draft?.body||'';
   $('f-draft').textContent=draft?.body?'已恢复本机文字草稿':'';
   $('f-context').textContent=q?q.topic+' · 第 '+numbers[q.id]+' 题　'+questionTitle(q):composeQuestion;
   const parent=state.replies.find(r=>r.id===state.replyTo);
   $('forum-kind-label').hidden=mode!=='new_thread';
   $('forum-editor-heading').textContent=mode==='new_thread'?'发起讨论':mode==='new_reply'?(state.replyTo?'回复 '+(state.people.get(parent?.author_id)?.display_name||'这位用户'):'回复讨论'):'编辑发言';
   $('forum-publish').textContent=mode.startsWith('edit')?'保存修改':mode==='new_reply'?'发布回复':'发布讨论';
   $('forum-editor-status').textContent='';paintKept();updateCount();editor.showModal();formBody.focus();
  }catch(e){
   if(!threadDialog.open){$('forum-thread-content').replaceChildren();threadDialog.showModal();}
   $('forum-thread-status').textContent=explain(e);
  }
 }
 function paintKept(){$('forum-existing-images').innerHTML=keptImages.map((p,i)=>`<span>已有图片 ${i+1} <button type="button" data-remove-image="${i}">移除</button></span>`).join('');}
 editor.addEventListener('click',e=>{const b=e.target.closest('[data-remove-image]');if(b){keptImages.splice(Number(b.dataset.removeImage),1);paintKept();clearPreview();}});
 $('forum-preview').onclick=()=>{
  const root=$('forum-preview-content');
  if(!root.hidden){clearPreview();return;}
  root.hidden=false;root.innerHTML=content({body:formBody.value,images:keptImages});
  const files=[...$('forum-compose').elements.files.files];
  for(const file of files.slice(0,3)){
   if(!['image/png','image/webp','image/jpeg'].includes(file.type)||file.size>5242880)continue;
   const img=new Image();img.src=URL.createObjectURL(file);previewUrls.push(img.src);img.className='forum-image';img.alt='待发布图片';root.append(img);
  }
  $('forum-preview').textContent='收起预览';decorate(root);root.scrollIntoView({block:'nearest'});
 };
 $('forum-compose').onsubmit=async e=>{e.preventDefault();const form=e.target,b=$('forum-publish');b.disabled=true;editor.querySelector('[data-forum-close]').disabled=true;const uploaded=[];try{
  const owner=state.user?.id,files=[...form.elements.files.files];if(!formBody.value.trim()&&!files.length&&!keptImages.length)throw Error('请输入内容或添加图片。');if(files.length+keptImages.length>3)throw Error('每条发言最多 3 张图片。');
  for(const file of files){if(file.size>5*1024*1024||!['image/png','image/jpeg','image/webp'].includes(file.type))throw Error('图片需为 PNG、JPEG 或 WebP，且每张不超过 5 MB。');}
  for(const file of files){const ext={'image/png':'png','image/jpeg':'jpg','image/webp':'webp'}[file.type],path=owner+'/'+crypto.randomUUID()+'.'+ext;const {error}=await state.client.storage.from('forum-images').upload(path,file,{contentType:file.type,upsert:false});if(error)throw error;uploaded.push(path);}
  if(owner!==state.user?.id)throw Error('登录账户已变化，请重新打开编辑窗口。');
  const payload={body:form.elements.body.value,images:[...keptImages,...uploaded],title:discussionSummary(form.elements.body.value),kind:form.elements.kind.value,question_id:composeQuestion};
  if(state.mode==='new_reply'){payload.thread_id=state.thread.id;payload.reply_to=state.replyTo;}
  if(state.mode.startsWith('edit'))payload.id=state.edit.id;
  const data=await call(state.mode,payload);uploaded.length=0;if(draftKey)localSet(draftKey,null);draftKey='';editor.close();form.reset();if(state.mode==='new_thread')await openThread(data.id);else if(!state.quickReply)await openThread(state.thread.id,50,state.mode.endsWith('reply')?data.id:'');else{state.quickReply=false;document.querySelectorAll('#forum-thread-content [data-inline-thread]').forEach(container=>{if(container.dataset.inlineThread===state.thread.id)loadCardReplies(container);});document.querySelectorAll('[data-quick-reply]').forEach(button=>{if(button.dataset.quickReply===state.thread.id){const note=button.closest('.forum-thread-card')?.querySelector('.forum-card-status');if(note)note.textContent='回复已发布。';}});}changed(composeQuestion);
 }catch(e){$('forum-editor-status').textContent=explain(e);if(uploaded.length)await state.client.storage.from('forum-images').remove(uploaded);}finally{b.disabled=false;editor.querySelector('[data-forum-close]').disabled=false;}};
 editor.addEventListener('cancel',e=>{if($('forum-publish').disabled)e.preventDefault();});
 function ownControls(post,type){const admin=state.profile?.is_admin,own=post.author_id===state.user?.id;return '<div class="forum-actions">'+(own&&!post.is_deleted?`<button data-edit-${type}="${safe(post.id)}">编辑</button><button data-delete-${type}="${safe(post.id)}">删除</button>`:'')+(admin?`<button data-moderate="hide_${type}" data-id="${safe(post.id)}" data-enabled="${!post.is_hidden}">${post.is_hidden?'恢复显示':'隐藏'}</button>`:'')+'</div>';}
 let dialogVersion=0;
 threadDialog.addEventListener('close',()=>{dialogVersion++;});
 function meta(post,extra=''){
  return `<div class="f-byline">${avatar(post.author_id)}<div><strong>${person(post.author_id)}</strong>
   <small>${date(post.created_at)}${post.edited_at?' · 已编辑':''}${post.is_hidden?' · 仅管理员可见':''}</small></div>${extra}</div>`;
 }
 function replyCard(t,r,i,canAccept){
  const parent=state.replies.find(p=>p.id===r.reply_to);
  const accepted=t.accepted_reply===r.id;
  return `<article class="forum-post${accepted?' accepted':''}" id="reply-${safe(r.id)}">
    ${meta(r,`${r.author_id===t.author_id?'<span class="forum-badge">楼主</span>':''}${accepted?'<strong class="forum-kind">已采纳</strong>':''}<small class="f-floor">#${i+1}</small>`)}
    ${parent?`<button class="f-quote" data-jump="${safe(parent.id)}">回复 ${person(parent.author_id)}　${safe(parent.is_deleted?'回复已删除':parent.body.slice(0,100)||'图片')}</button>`:''}
    ${content(r)}
    <div class="forum-actions">${!t.is_locked&&!r.is_deleted?`<button data-reply-to="${safe(r.id)}">回复</button>`:''}
    ${canAccept&&!r.is_deleted&&!r.is_hidden&&!accepted?`<button data-accept="${safe(r.id)}">采纳回复</button>`:''}
    ${ownControls(r,'reply')}</div></article>`;
 }
 function jumpReply(id){
  const target=$('reply-'+id);
  if(target){target.scrollIntoView({block:'center'});target.animate?.([{background:'#ffefba'},{background:'transparent'}],{duration:1400});}
 }
 async function openThread(id,replyLimit=50,targetId=''){
  const version=++dialogVersion;
  state.quickReply=false;
  if(!threadDialog.open)threadDialog.showModal();
  const root=$('forum-thread-content'),status=$('forum-thread-status');
  const savedScroll=threadDialog.scrollTop;
  status.textContent='正在读取讨论…';root.replaceChildren();
  if(!await init()){status.textContent=state.error;return;}
  try{
   await identity();
   const {data:t,error}=await state.client.from('forum_threads').select('*').eq('id',id).single();
   if(error||!t)throw Error('无法打开这条讨论，可能已被隐藏或链接已失效。');
   const replies=[];let replyCount;
   do{
    const {data,error:re,count}=await state.client.from('forum_replies').select('*',{count:'exact'}).eq('thread_id',id).order('created_at').order('id').range(replies.length,replies.length+49);
    if(re)throw re;
    replies.push(...data);replyCount=count;
    if(!data.length||version!==dialogVersion)break;
   }while(replies.length<replyCount&&(replies.length<replyLimit||targetId&&!replies.some(r=>r.id===targetId)));
   await people([t.author_id,...replies.map(r=>r.author_id)]);
   if(version!==dialogVersion||!threadDialog.open)return;
   state.thread=t;state.replies=replies;state.replyTo=null;
   const q=byId.get(t.question_id),canAccept=t.kind==='question'&&!t.is_deleted&&(state.user?.id===t.author_id||state.profile?.is_admin);
   status.textContent=t.is_hidden?'此讨论已隐藏，仅管理员可见。':t.is_locked?'此讨论已关闭，暂停新增回复。':'';
   root.innerHTML=`<div class="f-thread-nav"><button data-all-discussion="${safe(t.question_id)}">${icon('back')}本题讨论</button><button data-share-thread="${safe(id)}">${icon('link')}复制链接</button></div>
    <button class="f-question-link" data-view-question="${safe(t.question_id)}">${icon('book')}${safe(q?q.topic+' · 第 '+numbers[q.id]+' 题　'+questionTitle(q):t.question_id)}</button>
    <article class="forum-post">${meta(t,`<span class="forum-kind">${t.kind==='question'?(t.accepted_reply?'已解决':'提问'):'交流'}</span>`)}
    ${content(t)}
    <div class="forum-actions">
    ${t.accepted_reply?`<button data-jump="${safe(t.accepted_reply)}">${icon('check')}查看采纳</button>`:''}
    ${ownControls(t,'thread')}
    ${state.profile?.is_admin?`<button data-moderate="lock_thread" data-id="${safe(t.id)}" data-enabled="${!t.is_locked}">${t.is_locked?'重新开放讨论':'关闭讨论'}</button>`:''}
    ${canAccept&&t.accepted_reply?'<button data-accept="">重新打开提问</button>':''}</div></article>
    <div class="f-reply-head"><h3>${replyCount} 条回复</h3><button class="f-primary" id="forum-reply-button" ${t.is_locked?'disabled':''}>${state.user?'回复讨论':'登录后回复'}</button></div>
    <div id="forum-replies">${replies.map((r,i)=>replyCard(t,r,i,canAccept)).join('')||'<p class="forum-help">还没有回复。</p>'}</div>
    ${replyCount>replies.length?'<button id="forum-more-replies">加载更多回复</button>':''}`;
   if($('forum-more-replies'))$('forum-more-replies').onclick=()=>openThread(id,replies.length+50);
   $('forum-reply-button').onclick=()=>{state.replyTo=null;compose('new_reply');};
   decorate(root);threadDialog.scrollTop=replyLimit>50?savedScroll:0;
   if(targetId)jumpReply(targetId);
  }catch(e){if(version===dialogVersion)status.textContent=explain(e);}
 }
 function changed(qid){
  hub.mine=null;refreshInline(qid);
  if(window.communityView==='forum')renderPage();
 }
 function refreshInline(qid){document.querySelectorAll('[data-discussion]').forEach(n=>{if(n.dataset.discussion===qid&&n.dataset.forumMounted)loadInline(n);});}
 threadDialog.addEventListener('click',async e=>{const b=e.target.closest('button');if(!b)return;try{
  if(b.dataset.jump){if($('reply-'+b.dataset.jump))jumpReply(b.dataset.jump);else await openThread(state.thread.id,50,b.dataset.jump);return;}
  if(b.dataset.shareThread){
   const url=new URL(location.pathname,location.origin);url.hash='forum';url.searchParams.set('thread',b.dataset.shareThread);
   try{await navigator.clipboard.writeText(url.href);b.textContent='链接已复制';}catch{window.prompt('复制讨论链接',url.href);}
   return;
  }
  if(b.dataset.viewQuestion){threadDialog.close();navigateQuestion(b.dataset.viewQuestion);return;}
  if(b.hasAttribute('data-reply-to')){state.replyTo=b.dataset.replyTo;await compose('new_reply');return;}
  for(const type of ['thread','reply']){const item=type==='thread'?state.thread:state.replies.find(r=>r.id===(b.dataset['edit'+type[0].toUpperCase()+type.slice(1)]||b.dataset['delete'+type[0].toUpperCase()+type.slice(1)]));if(b.hasAttribute('data-edit-'+type)){await compose('edit_'+type,item);return;}if(b.hasAttribute('data-delete-'+type)){if(!confirm('删除这条发言？已有回复会保留。'))return;await call('delete_'+type,{id:item.id});await openThread(state.thread.id);changed(state.thread.question_id);return;}}
  if(b.hasAttribute('data-accept')){await call('accept',{thread_id:state.thread.id,reply_id:b.dataset.accept||null});await openThread(state.thread.id);changed(state.thread.question_id);}
  if(b.dataset.moderate){await call(b.dataset.moderate,{id:b.dataset.id,enabled:b.dataset.enabled==='true'});await openThread(state.thread.id);changed(state.thread.question_id);}
 }catch(e){$('forum-thread-status').textContent=explain(e);}});
 async function allDiscussion(qid,offset=0){
  const version=++dialogVersion;
  if(!await init())return;
  $('forum-thread-content').textContent='正在读取…';
  if(!threadDialog.open)threadDialog.showModal();$('forum-thread-status').textContent='';const {data,error,count}=await state.client.from('forum_threads').select('*,forum_replies!forum_replies_thread_id_fkey(count)',{count:'exact'}).eq('question_id',qid).order('last_activity',{ascending:false}).range(offset,offset+19);if(error){$('forum-thread-status').textContent=explain(error);return;}await people(data.map(t=>t.author_id));if(version!==dialogVersion)return;threadDialog.scrollTop=0;const q=byId.get(qid);$('forum-thread-content').innerHTML=`<h2>${safe(q?questionTitle(q):qid)} · 全部讨论</h2><div class="f-thread-nav"><button data-view-question="${safe(qid)}">阅读原题</button><button class="f-primary" data-new-discussion="${safe(qid)}">发起讨论</button></div>${data.map(card).join('')}<div class="forum-actions"><button id="forum-all-prev" ${offset===0?'disabled':''}>上一页</button><span>${offset+1}–${Math.min(count,offset+20)} / ${count}</span><button id="forum-all-next" ${offset+20>=count?'disabled':''}>下一页</button></div>`;hydrateCardReplies($('forum-thread-content'));$('forum-all-prev').onclick=()=>allDiscussion(qid,offset-20);$('forum-all-next').onclick=()=>allDiscussion(qid,offset+20);
 }
 document.addEventListener('click',async e=>{const b=e.target.closest('button');if(!b)return;try{if(b.hasAttribute('data-inline-more')){await loadCardReplies(b.closest('[data-inline-thread]'),Number(b.dataset.inlineMore));return;}if(b.dataset.quickReply){await quickReply(b);return;}if(b.hasAttribute('data-community-login')){$('account-launch').click();return;}if(b.dataset.openThread){if(b.dataset.notificationId){await call('read_notifications',{id:b.dataset.notificationId});await unread();if(window.communityView==='notifications')renderPage();}await openThread(b.dataset.openThread,50,b.dataset.replyId||'');return;}if(b.dataset.newDiscussion){state.replyTo=null;await compose('new_thread',null,b.dataset.newDiscussion);return;}if(b.dataset.allDiscussion)await allDiscussion(b.dataset.allDiscussion);if(b.dataset.retryDiscussion){startup=null;const n=[...document.querySelectorAll('[data-discussion]')].find(n=>n.dataset.discussion===b.dataset.retryDiscussion);if(n)await loadInline(n);}}catch(e){$('forum-thread-status').textContent=explain(e);}});
 async function notifications(host){
  if(!state.user){host.innerHTML='<h1>消息</h1><button data-community-login>登录查看消息</button>';return;}
  const version=state.generation;const {data,error}=await state.client.from('forum_notifications').select('*').order('created_at',{ascending:false}).limit(100);if(error)throw error;await people(data.map(n=>n.actor));if(version!==state.generation)return;host.innerHTML='<h1>消息</h1>'+(data.length?'<button id="forum-read-all">全部标为已读</button>':'<p>暂时没有消息。收到回复或被采纳后会在这里提醒你。</p>')+data.map(n=>`<div class="forum-notification${n.is_read?'':' unread'}"><button data-open-thread="${safe(n.thread_id)}" data-notification-id="${safe(n.id)}" data-reply-id="${safe(n.reply_id)}">${person(n.actor)} ${n.kind==='accepted'?'采纳了你的回复':n.kind==='direct_reply'?'回复了你':'回复了你的讨论'} · ${date(n.created_at)}</button>${n.is_read?'':`<button data-read-notification="${safe(n.id)}">标为已读</button>`}</div>`).join('');if($('forum-read-all'))$('forum-read-all').onclick=async()=>{await call('read_notifications',{});await unread();await renderPage();};host.querySelectorAll('[data-read-notification]').forEach(b=>b.onclick=async()=>{await call('read_notifications',{id:b.dataset.readNotification});await unread();await renderPage();});
 }
 async function unread(){if(!state.client||!state.user){$('forum-unread').textContent='0';return;}const {count,error}=await state.client.from('forum_notifications').select('id',{count:'exact',head:true}).eq('is_read',false);if(!error)$('forum-unread').textContent=count||0;}
 async function adminPage(host){
  if(!state.profile?.is_admin){host.innerHTML='<h1>论坛管理</h1><p>此页面仅管理员可访问。</p>';return;}
  host.innerHTML='<h1>论坛管理</h1><p>认证仅显示“Chemy 团队成员”，不会赋予管理权限。</p><form id="forum-user-search"><label>查找昵称<input name="query" type="search" maxlength="30" placeholder="昵称关键词"></label><button>查找</button></form><div id="forum-admin-users"></div><h2>已隐藏内容</h2><div id="forum-hidden"></div><h2>管理记录</h2><div id="forum-admin-log"></div>';
  async function search(){const text=$('forum-user-search').elements.query.value.trim();let q=state.client.from('forum_profiles').select('*').order('created_at',{ascending:false}).limit(30);if(text)q=q.ilike('display_name','%'+text.replace(/[%_]/g,'')+'%');const {data,error}=await q;if(error)throw error;const {data:bans,error:be}=await state.client.from('forum_bans').select('user_id');if(be)throw be;const banned=new Set(bans.map(b=>b.user_id));$('forum-admin-users').innerHTML=data.map(p=>`<div class="forum-admin-user"><strong>${safe(p.display_name)}</strong><small>${safe(p.user_id)}</small>${p.is_admin?'<span>管理员</span>':`<button data-user-action="set_team" data-id="${safe(p.user_id)}" data-enabled="${!p.is_team}">${p.is_team?'撤销团队认证':'认证为团队成员'}</button><button data-user-action="set_ban" data-id="${safe(p.user_id)}" data-enabled="${!banned.has(p.user_id)}">${banned.has(p.user_id)?'解除禁言':'禁言'}</button>`}</div>`).join('');}
  $('forum-user-search').onsubmit=e=>{e.preventDefault();search().catch(e=>{$('forum-admin-users').textContent=explain(e);});};await search();host.querySelector('#forum-admin-users').onclick=async e=>{const b=e.target.closest('[data-user-action]');if(!b)return;try{await call(b.dataset.userAction,{id:b.dataset.id,enabled:b.dataset.enabled==='true'});state.people.delete(b.dataset.id);await search();}catch(e){$('forum-admin-users').textContent=explain(e);}};
  const hidden=await Promise.all(['forum_threads','forum_replies'].map(table=>state.client.from(table).select('*').eq('is_hidden',true).limit(30)));$('forum-hidden').innerHTML=hidden.flatMap((res,i)=>(res.data||[]).map(post=>`<div class="forum-admin-user"><span>${safe(post.is_deleted?"原帖已删除":post.body.slice(0,80))}</span><button data-open-thread="${safe(i?post.thread_id:post.id)}">查看</button><button data-restore-hidden="${i?'hide_reply':'hide_thread'}" data-id="${safe(post.id)}">恢复显示</button></div>`)).join('');$('forum-hidden').onclick=async e=>{const b=e.target.closest('[data-restore-hidden]');if(!b)return;try{await call(b.dataset.restoreHidden,{id:b.dataset.id,enabled:false});await renderPage();}catch(e){$('forum-hidden').textContent=explain(e);}};
  const {data,error}=await state.client.from('forum_admin_log').select('*').order('created_at',{ascending:false}).limit(20);if(!error)$('forum-admin-log').innerHTML=data.map(l=>'<p>'+safe(date(l.created_at)+' · '+l.action+' · '+l.target)+'</p>').join('');
 }
 // The recent view has one row per registered question, with public excerpts only.
 const hub={rows:[],tab:'recent',search:'',mine:null,saved:new Set()};
 const drawings={
  search:'<circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/>',
  write:'<path d="M14 5 19 10M4 20l5-1L21 7a2 2 0 0 0-5-5L4 14z"/>',
  chat:'<path d="M5 18H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H11l-6 4zM7 9h10M7 13h6"/>',
  save:'<path d="M6 3h12a1 1 0 0 1 1 1v17l-7-5-7 5V4a1 1 0 0 1 1-1Z"/>',
  book:'<path d="M12 6C9 4 5 4 2 5v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1v14"/>',
  link:'<path d="m9 15 6-6M8 10l-4 4a4.3 4.3 0 0 0 6 6l4-4M16 14l4-4a4.3 4.3 0 0 0-6-6l-4 4"/>',
  check:'<path d="m4 12 5 5L20 6"/>',
  refresh:'<path d="M20 10a8 8 0 1 0-1 7M20 4v6h-6"/>',
  back:'<path d="M20 12H4m7-7-7 7 7 7"/>'
 };
 function icon(key){return '<svg class="f-icon" viewBox="0 0 24 24" aria-hidden="true">'+drawings[key]+'</svg>';}
 function ago(value){
  const dt=new Date(value),min=Math.floor((Date.now()-dt)/60000);
  return min<1?'刚刚':min<60?min+' 分钟前':min<1440?Math.floor(min/60)+' 小时前':min<10080?Math.floor(min/1440)+' 天前':dt.toLocaleDateString('zh-CN');
 }
 function avatar(id){
  const letter=Array.from(state.people.get(id)?.display_name||'匿')[0];
  return `<span class="f-avatar tone-${letter.codePointAt(0)%9}" aria-hidden="true">${safe(letter)}</span>`;
 }
 function localSet(key,value){
  try{if(value==null)localStorage.removeItem(key);else localStorage.setItem(key,JSON.stringify(value));return true;}catch{return false;}
 }
 function localGet(key){try{return JSON.parse(localStorage.getItem(key));}catch{return null;}}
 const savedKey=()=>'chemy:forum:saved:'+(state.user?.id||'guest');
 async function collect(query){
  const rows=[];
  for(;;){
   const {data,error,count}=await query().range(rows.length,rows.length+499);
   if(error)throw error;
   rows.push(...data);
   if(!data.length||count!=null&&rows.length>=count||count==null&&data.length<500)return rows;
  }
 }
 async function mine(uid){
  const authored=table=>()=>state.client.from(table).select(table==='forum_threads'?'question_id':'thread_id',{count:'exact'}).eq('author_id',uid).eq('is_deleted',false).eq('is_hidden',false).order('id');
  const [own,responses]=await Promise.all([collect(authored('forum_threads')),collect(authored('forum_replies'))]);
  const ids=[...new Set(responses.map(r=>r.thread_id))];
  for(let i=0;i<ids.length;i+=50){
   const {data,error}=await state.client.from('forum_threads').select('question_id').in('id',ids.slice(i,i+50));
   if(error)throw error;
   own.push(...data);
  }
  return new Set(own.map(t=>t.question_id));
 }
 const matchKey=text=>String(text).normalize('NFKC').toLowerCase().replace(/\s+/g,'');
 function matches(terms,text){const key=matchKey(text);return terms.every(t=>key.includes(t));}
 function questionInfo(q){return `${q.topic} · 专题第 ${numbers[q.id]} 题 · ${editionLabel(editionOf(q))} ${shortPaperLabel(q)} · 原第 ${q.number} 题`;}
 function boardLabel(q){return byId.has(q.question_id)?questionTitle(byId.get(q.question_id)):q.title;}
 // Resolve the active post for each visible question in one batched read.
 async function hydrateActivity(){
  const nodes=[...document.querySelectorAll('[data-activity]')];
  const version=state.generation;
  if(!nodes.length||!state.client)return;
  try{
   const {data,error}=await state.client.from('forum_threads')
    .select('id,question_id,author_id,is_deleted,kind,accepted_reply,forum_replies!forum_replies_thread_id_fkey(count)')
    .in('question_id',nodes.map(n=>n.dataset.activity)).eq('is_hidden',false)
    .order('last_activity',{ascending:false}).order('id').limit(200);
   if(error||version!==state.generation)return;
   const recent=new Map();
   for(const item of data)if(!recent.has(item.question_id))recent.set(item.question_id,item);
   await people([...recent.values()].map(t=>t.author_id));
   for(const node of nodes){
    const t=recent.get(node.dataset.activity);
    if(!t||!node.isConnected||version!==state.generation)continue;
    const replies=t.forum_replies?.[0]?.count||0;
    node.innerHTML=`<button data-open-thread="${safe(t.id)}" title="查看最近活跃的帖子">
      ${avatar(t.author_id)}<span>${person(t.author_id)} 发起</span>
      ${t.accepted_reply?'<span class="forum-badge">已解决</span>':''}
      <span class="f-reply-count">${icon('chat')} ${replies} 条回复</span></button>`;
   }
  }catch{/* The grouped feed remains usable when post details are unavailable. */}
 }
 let activityTimer;
 function row(q){
  const id=safe(q.question_id),saved=hub.saved.has(q.question_id),n=numbers[q.question_id]||q.topic_number;
  const details=byId.get(q.question_id);
  return `<article class="forum-question-card">
   <div class="f-row-head"><span class="f-tag tone-${topics.indexOf(q.topic)}">${safe(q.topic)}</span><span>专题第 ${n} 题</span>
   ${q.unresolved_count?`<span class="f-open">${q.unresolved_count} 个待解</span>`:''}${q.team_participated?'<span class="forum-badge">团队参与</span>':''}
   <button class="f-save" data-save-board="${id}" aria-label="${saved?'取消收藏讨论':'收藏讨论到本机'}" title="${saved?'取消收藏讨论':'收藏讨论到本机'}" aria-pressed="${saved}">${icon('save')}</button></div>
   <button class="f-open-board" data-all-discussion="${id}"><strong>${safe(boardLabel(q))}</strong>
   <span>${safe(q.latest_excerpt?.replace(/\*\*/g,'')||q.latest_title||'查看讨论')}</span></button>
   <div class="f-activity" data-activity="${id}"></div>
   <div class="f-foot"><button data-all-discussion="${id}">${icon('chat')}${q.thread_count} 条讨论</button>
   <time title="${date(q.last_activity)}">${ago(q.last_activity)}更新</time>
   ${details?`<button class="f-source" data-go-question="${id}">${icon('book')}阅读原题</button>`:''}</div></article>`;
 }
 function noResults(){
  const filtered=hub.search.trim()||state.team||state.unresolved||state.topic!=='all';
  if(hub.tab==='mine'&&!state.user)return '<div class="f-empty">登录后查看自己发起或回复过的讨论。<button data-community-login>登录</button></div>';
  const message=filtered?'没有符合条件的讨论':hub.tab==='saved'?'还没有收藏讨论':hub.tab==='mine'?'还没有参与讨论':'还没有人发起讨论';
  return `<div class="f-empty">${icon('chat')}<strong>${message}</strong>
    ${filtered?'<button data-reset-hub>清空筛选</button>':hub.tab==='saved'?'<span>点击讨论右上角的书签，即可保存在本机。</span>':'<span>选一道正在做的题，提个问题或分享你的思路。</span>'}
    </div>`;
 }
 function showRows(reset=false){
  if(!$('f-results'))return;
  if(reset)state.page=0;
  const terms=hub.search.trim().split(/\s+/).map(matchKey);
  const list=hub.rows.filter(q=>{
   if(state.topic!=='all'&&q.topic!==state.topic||state.team&&!q.team_participated||state.unresolved&&!q.unresolved_count)return false;
   if(hub.tab==='mine'&&!hub.mine?.has(q.question_id)||hub.tab==='saved'&&!hub.saved.has(q.question_id))return false;
   const item=byId.get(q.question_id);
   return matches(terms,[boardLabel(q),q.latest_title,q.latest_excerpt,item?questionInfo(item):q.topic,q.question_id].join(' '));
  });
  if(hub.tab==='popular')list.sort((a,b)=>b.thread_count-a.thread_count);
  const pages=Math.ceil(list.length/15);
  state.page=Math.max(0,Math.min(state.page,pages-1));
  $('f-results').innerHTML=list.slice(state.page*15,state.page*15+15).map(row).join('')||noResults();
  clearTimeout(activityTimer);activityTimer=setTimeout(hydrateActivity,120);
  $('f-total').textContent=hub.tab==='saved'?'本机收藏 · '+list.length+' 题':list.length+' 道题目';
  $('f-pager').innerHTML=pages>1?`<button id="forum-prev" ${state.page?'':'disabled'}>上一页</button><span>${state.page+1} / ${pages}</span><button id="forum-next" ${state.page+1>=pages?'disabled':''}>下一页</button>`:'';
  $('forum-topic').value=state.topic;
  $('forum-team').checked=state.team;
  $('forum-unresolved').checked=state.unresolved;
  document.querySelectorAll('[data-hub-tab]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.hubTab===hub.tab));
  document.querySelectorAll('[data-hub-topic]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.hubTopic===state.topic));
 }
 const mural=`<svg class="f-art" viewBox="0 0 330 152" fill="none" aria-hidden="true">
  <g stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round">
   <ellipse cx="171" cy="80" rx="140" ry="41" transform="rotate(-17 171 80)" stroke-dasharray="4 6" opacity=".42"/>
   <g transform="translate(53 22) rotate(-8 67 42)"><path d="M18 0h99q18 0 18 18v48q0 18-18 18H53L25 102V84h-7Q0 84 0 66V18Q0 0 18 0" fill="#fff"/>
    <path d="M45 18 66 30v24L45 66 24 54V30zM45 24 60 33M60 51 45 60M30 51V33M66 30l20-12 20 12M66 54l18 10"/>
    <circle cx="106" cy="30" r="6" fill="#ffc269"/><circle cx="85" cy="64" r="5" fill="#88d7bb"/>
   </g>
   <g transform="translate(164 59) rotate(7 50 32)"><path d="M15 0h73q15 0 15 15v33q0 15-15 15h-7v14L60 63H15Q0 63 0 48V15Q0 0 15 0" fill="#27765e"/>
   <path d="M23 24h57M23 38h37" stroke="white" stroke-width="4"/></g>
   <path d="M226 15v20m-10-10h20M27 66v14m-7-7h14M291 91v16m-8-8h16"/>
   <circle cx="288" cy="36" r="7" fill="#f7b863"/><circle cx="40" cy="117" r="5" fill="#87d8ba"/>
  </g></svg>`;
 function frame(host){
  hub.mine=null;
  host.innerHTML=`<header class="f-banner"><div><h1>题目讨论</h1><p id="f-stats">交流解题思路，讨论竞赛难题</p></div>${mural}
   <button class="f-primary" data-start-board>${icon('write')}发起讨论</button></header>
   <div class="f-layout"><div class="f-feed">
    <div class="f-toolbar"><div class="f-tabs">${[['recent','最新动态'],['popular','讨论最多'],['mine','我参与的'],['saved','我的收藏']].map(([id,label])=>`<button data-hub-tab="${id}" aria-pressed="${id===hub.tab}">${label}</button>`).join('')}</div>
    <div class="f-query"><label>${icon('search')}<input type="search" id="f-search" aria-label="搜索题名、题号或最新发言" placeholder="搜索题名、题号或最新发言" value="${safe(hub.search)}"></label>
     <select aria-label="筛选专题" id="forum-topic">${option('all','全部专题',state.topic)+topics.map(t=>option(t,t,state.topic)).join('')}</select>
     <button data-refresh-hub title="刷新讨论" aria-label="刷新讨论">${icon('refresh')}</button></div>
    <div class="f-options"><label><input id="forum-unresolved" type="checkbox">待解决</label><label><input id="forum-team" type="checkbox">团队参与</label><span id="f-total" role="status"></span></div></div>
    <div id="f-results" aria-busy="true"><p class="f-loading">正在读取讨论…</p></div><div id="f-pager"></div></div>
    <aside class="f-aside"><section><h2>专题版块</h2><nav aria-label="按专题浏览讨论" id="f-topics"></nav></section>
    <section class="f-tips"><h2>发帖小贴士</h2><p>写清小题编号，附上你的推导和卡住的步骤。支持上传结构式图片和输入 LaTeX 公式。</p><p>问题解决后，记得采纳有帮助的回复。</p></section></aside></div>`;
  $('f-search').oninput=e=>{hub.search=e.target.value;showRows(true);};
  $('forum-topic').onchange=e=>{state.topic=e.target.value;showRows(true);};
  $('forum-unresolved').onchange=e=>{state.unresolved=e.target.checked;showRows(true);};
  $('forum-team').onchange=e=>{state.team=e.target.checked;showRows(true);};
  $('forum-unresolved').checked=state.unresolved;
  $('forum-team').checked=state.team;
 }
 async function loadHub(host,version){
  const uid=state.user?.id;
  const rows=await collect(()=>state.client.from('forum_recent').select('*',{count:'exact'}).order('last_activity',{ascending:false}).order('question_id'));
  if(version!==state.generation||!$('f-results'))return;
  hub.rows=rows;
  const saved=localGet(savedKey());
  hub.saved=new Set(Array.isArray(saved)?saved:[]);
  $('f-stats').textContent=rows.length?`${rows.length} 道题目　·　${rows.reduce((a,q)=>a+Number(q.thread_count),0)} 条讨论　·　${rows.reduce((a,q)=>a+Number(q.unresolved_count),0)} 个待解提问`:'从一道题开始，交流解题思路';
  $('f-topics').innerHTML=['all',...topics].map((t,i)=>`<button data-hub-topic="${t}"><i class="tone-${i-1}"></i>${i?t:'全部专题'}<small>${i?rows.filter(r=>r.topic===t).length:rows.length}</small></button>`).join('');
  $('f-results').setAttribute('aria-busy','false');
  if(hub.tab==='mine'&&uid)hub.mine=await mine(uid);
  if(version!==state.generation)return;
  showRows();
 }
 document.addEventListener('click',async e=>{
  const b=e.target.closest('button');
  if(!b)return;
  if(b.matches('[data-go-question]')){b.closest('dialog')?.close();navigateQuestion(b.dataset.goQuestion);return;}
  if(!b.closest('#community-content')||window.communityView!=='forum')return;
  const d=b.dataset;
  if(b.hasAttribute('data-start-board')){pickQuestion();return;}
  if(b.hasAttribute('data-refresh-hub')){renderPage();return;}
  if(d.hubTab){
   hub.tab=d.hubTab;
   if(hub.tab==='mine'&&state.user&&!hub.mine){
    const version=state.generation;
    $('f-results').innerHTML='<p class="f-loading">正在读取参与记录…</p>';
    try{
     const result=await mine(state.user.id);
     if(version!==state.generation)return;
     hub.mine=result;
    }catch(err){if(version===state.generation&&hub.tab==='mine')$('f-results').textContent=explain(err);return;}
   }
  }else if(d.hubTopic)state.topic=d.hubTopic;
  else if(d.saveBoard){
   const next=new Set(hub.saved);
   if(next.has(d.saveBoard))next.delete(d.saveBoard);else next.add(d.saveBoard);
   if(!localSet(savedKey(),[...next])){b.title='本机存储不可用';$('f-total').textContent=b.title;return;}
   hub.saved=next;
   showRows();return;
  }else if(b.hasAttribute('data-reset-hub')){
   hub.search=$('f-search').value='';state.team=state.unresolved=false;state.topic='all';
  }else if(b.id==='forum-prev'||b.id==='forum-next'){
   state.page+=b.id==='forum-prev'?-1:1;showRows();window.scrollTo(0,0);return;
  }else return;
  showRows(true);
 });

 async function renderPage(){
  const view=window.communityView,host=$('community-content'),version=++state.generation;
  if(view==='history'){ChemyAccount.renderHistory();return;}
  if(!view)return;
  const title={forum:'题目讨论',notifications:'消息',admin:'论坛管理'}[view];
  document.title=title+' · Chemy';
  if(view==='forum'){hub.rows=[];frame(host);}
  else host.innerHTML='<h1>'+title+'</h1><p>正在读取…</p>';
  try{
   if(!await init())throw Error(state.error);
   await identity();
   if(version!==state.generation||view!==window.communityView)return;
   if(view==='notifications'){await notifications(host);return;}
   if(view==='admin'){await adminPage(host);return;}
   const id=new URLSearchParams(location.search).get('thread');
   if(id&&/^[0-9a-f-]{36}$/i.test(id)){
    const url=new URL(location.href);url.searchParams.delete('thread');
    history.replaceState(history.state,'',url);lastUrl=location.href;
    openThread(id);
   }
   await loadHub(host,version);
  }catch(e){
   if(version!==state.generation||view!==window.communityView)return;
   const dest=view==='forum'?$('f-results'):host;
   dest.setAttribute('aria-busy','false');
   dest.innerHTML='<div class="f-empty"><strong>暂时无法读取'+title+'</strong><span>'+safe(explain(e))+'</span><button id="forum-retry-page">重新加载</button></div>';
   $('forum-retry-page').onclick=()=>{startup=null;renderPage();};
  }
 }
 document.addEventListener('chemy-auth-changed',()=>{state.generation++;hub.mine=null;hub.rows=[];hub.saved.clear();$('forum-admin-link').hidden=true;state.user=null;state.profile=null;state.people.clear();state.thread=null;state.replies=[];threadDialog.close();editor.close();nameDialog.close();picker.close();$('forum-unread').textContent='0';setTimeout(async()=>{try{if(await init()){await identity();await unread();document.querySelectorAll('[data-discussion]').forEach(n=>{io?.unobserve(n);delete n.dataset.forumMounted;});mount();}if(window.communityView)renderPage();}catch{}},0);});
 window.ChemyForum={mount,renderPage,editName};
 document.addEventListener('chemy-library-ready',()=>{mount();init().then(ok=>{if(ok)unread();});if(window.communityView)renderPage();});
 if(ready){mount();if(window.communityView)renderPage();}
 refreshTimer=setInterval(()=>{if(!document.hidden)unread().catch(()=>{});},60000);
})();
