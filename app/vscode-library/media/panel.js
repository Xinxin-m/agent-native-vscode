'use strict';
const vscode=acquireVsCodeApi(),$=id=>document.getElementById(id),md=window.markdownit({html:false,linkify:false}),saved=vscode.getState()||{};let state={},historySignature='',decisionSignature='',selected='',answers=saved.answers||{},submitting=false,submittedText=null;
const post=(type,extra={})=>vscode.postMessage({type,key:selected,runId:state.run?.run.id,...extra});
const terminal=s=>['completed','failed','interrupted','cancelled','canceled','error'].includes(s);
const remoteButton=element('button','Connect Claude Remote Control');remoteButton.type='button';remoteButton.hidden=true;remoteButton.onclick=()=>post('remoteToggle');$('composer').querySelector('.bar').prepend(remoteButton);const remoteRecover=element('button','Review unconfirmed message');remoteRecover.type='button';remoteRecover.hidden=true;remoteRecover.onclick=()=>post('remoteRecover');$('composer').querySelector('.bar').prepend(remoteRecover);
function element(tag,text){const el=document.createElement(tag);if(text!==undefined)el.textContent=text;return el;}
md.renderer.rules.table_open=(tokens,i,options,env,renderer)=>
  '<div class="chat-table-scroll" role="region" aria-label="Table" tabindex="0">'+renderer.renderToken(tokens,i,options);
md.renderer.rules.table_close=(tokens,i,options,env,renderer)=>
  renderer.renderToken(tokens,i,options)+'</div>';
md.renderer.rules.link_open=(tokens,index,options,env,renderer)=>{
 const token=tokens[index],match=token.attrGet('href')?.match(/^library-code:\/\/library\.library-code\/chat\/((?:claude|codex)-[A-Za-z0-9_-]{1,160})$/);
 if(match)token.attrSet('href','/workbench?chat='+match[1]);
 return renderer.renderToken(tokens,index,options);
};
function renderMarkdown(text){const div=element('div');div.className='markdown';div.innerHTML=DOMPurify.sanitize(md.render(String(text||'')),{FORBID_TAGS:['img','iframe','style','input','form'],FORBID_ATTR:['style']});div.querySelectorAll('a').forEach(a=>{a.addEventListener('click',e=>{e.preventDefault();post('openFile',{href:a.getAttribute('href')});});});return div;}
const recoveryRequests=new Map();
function recoveryRequest(route,body){const requestId=crypto.randomUUID();return new Promise((resolve,reject)=>{recoveryRequests.set(requestId,{resolve,reject});post(route==='/clipboard'?'referenceCopy':route.startsWith('/api/session/reference')?'referenceRequest':'recoveryRequest',{requestId,route,body});setTimeout(()=>{if(recoveryRequests.delete(requestId))reject(Error('Recovery is taking longer than expected. Your draft is retained.'))},45000)})}
window.addEventListener('message',e=>{if(e.data?.type!=='recoveryResponse')return;const item=recoveryRequests.get(e.data.requestId);if(!item)return;recoveryRequests.delete(e.data.requestId);e.data.error?item.reject(Object.assign(Error(e.data.error),{status:e.data.status,code:e.data.code})):(LibraryNotifications.observe(e.data.value),item.resolve(e.data.value))});
const noticeSettings=element('section');noticeSettings.className='notice-settings';noticeSettings.hidden=true;
$('accountsPanel').after(noticeSettings);
async function loadNoticeSettings(){
 noticeSettings.replaceChildren(element('strong','Notifications'));
 try{
  const response=await recoveryRequest('/api/notices');
  const status=element('small');status.setAttribute('role','status');
  const update=async (control,name,value,previous)=>{
   for(const input of noticeSettings.querySelectorAll('select,input'))input.disabled=true;
   try{await recoveryRequest('/api/notices',{action:'settings',[name]:value});status.textContent='Saved'}
   catch(error){if(control.type==='checkbox')control.checked=previous;else control.value=previous;status.textContent=error.message}
   finally{for(const input of noticeSettings.querySelectorAll('select,input'))input.disabled=false}
  };
  for(const [key,text] of [['usage','Usage and limit notices'],['signin','Sign-in expiry notices']]){
   const label=element('label',text),input=element('input');input.type='checkbox';input.checked=response.settings[key]!==false;
   input.onchange=()=>void update(input,key,input.checked,!input.checked);label.append(input);noticeSettings.append(label);
  }
  const label=element('label','Recovery prompt duration'),select=element('select');
  let selectedDuration=response.settings.duration_seconds??3;
  for(const n of new Set([3,5,10,30,0,selectedDuration])){
   const option=element('option',n===0?'Keep open':n+' seconds');option.value=n;select.append(option);
  }
  select.value=selectedDuration;select.onchange=async()=>{await update(select,'duration_seconds',Number(select.value),selectedDuration);selectedDuration=Number(select.value)};
  label.append(select);noticeSettings.append(label,status);
 }catch(error){noticeSettings.append(element('p',error.message))}
}
let accountsSignature='',noLogout=false;
function renderAccounts(){const signature=JSON.stringify(state.accounts);if(signature===accountsSignature)return;accountsSignature=signature;const box=$('accountsPanel');box.replaceChildren();for(const account of state.accounts||[]){const row=element('article');row.append(element('strong',account.email||account.label||account.id));const warning=element('div'),recovery=element('div');row.append(warning,recovery);LibraryRecovery.mountWarning(warning,{account,accounts:state.accounts,request:recoveryRequest,onAccounts:()=>post('refresh'),disabled:!state.trusted});const needsSignIn=account.logged_in&&account.error==='usage unavailable: credential lookup failed';const canOut=account.logged_in&&!needsSignIn&&account.previously_used!==undefined&&!noLogout,button=element('button',canOut?'Sign out':needsSignIn?'Sign in':'Sign in again'),note=element('p');note.setAttribute('role','status');button.disabled=!state.trusted;let force=false;if(canOut)button.onclick=async()=>{button.disabled=true;note.textContent='';try{await recoveryRequest('/api/accounts/logout',force?{id:account.id,force:true}:{id:account.id});post('refresh')}catch(e){button.disabled=false;if(e.status===404){noLogout=true;accountsSignature='';renderAccounts()}else if(e.code==='logout_busy'){force=true;button.textContent='Sign out anyway';note.textContent='Chats may be running on this account.'}else note.textContent=e.message}};else button.onclick=()=>{const card=LibraryRecovery.mount(recovery,{run:{key:'account:'+account.id,failure:{kind:'auth_expired',provider:account.tool,account_id:account.id,account_label:account.email||account.label}},accounts:[],request:recoveryRequest,onRun:()=>{},onAccounts:()=>post('refresh')});recovery.querySelector('button')?.click()};row.append(button,note);box.append(row)}}
$('accountsToggle').onclick=()=>{$('accountsPanel').hidden=!$('accountsPanel').hidden;noticeSettings.hidden=$('accountsPanel').hidden;if(!noticeSettings.hidden)void loadNoticeSettings();renderAccounts()};
const clusterAccounts=element('button','Manage cluster accounts');
clusterAccounts.hidden=true;
clusterAccounts.onclick=()=>post('clusterAccounts');
$('accountsToggle').before(clusterAccounts);
const noticeButton = element('div');
$('accountsToggle').before(noticeButton);
LibraryNotifications.mount(noticeButton, {
 request:recoveryRequest, accounts:()=>state.accounts||[], disabled:()=>!state.trusted, allowText:false,
 onAccounts:()=>post('refresh'), canOpenChat:row=>Boolean(row.chat_key), openChat:row=>{if(row.chat_key)post('select',{key:row.chat_key});}
});
const writerRecovery=element('p');
writerRecovery.hidden=true;
$('authRecovery').after(writerRecovery);
function renderRecovery(){
 renderAccounts();
 const failed=state.run?.run;
 writerRecovery.hidden=!(failed?.status==='failed'&&failed.operation==='message'&&failed.codex_resume_locked);
 if(!writerRecovery.hidden&&!writerRecovery.hasChildNodes()){
  const review=element('button','Review continuation in Workbench');
  review.onclick=()=>post('reviewWriterHandoff');
  writerRecovery.append('Another Codex client is still writing to this session. ',review);
 }
 const run=state.run?.run?.failure?state.run.run:state.chat?.failure?{key:state.key,failure:state.chat.failure}:null;
 if(run)LibraryRecovery.mount($('authRecovery'),{run,accounts:state.accounts||[],disabled:!state.trusted,request:recoveryRequest,onRun:()=>post('refresh'),onAccounts:()=>post('refresh')});
 else $('authRecovery').hidden=true;
}

// Status mark and relative time on rows; servers without live_status and unseen send neither, so rows stay as before.
// One mark per chat, the server's status_mark (sidebar.resolve): failed > waiting > working > new. Red = failed, blue = waiting, half circle = running, green = finished and not yet seen, idle = none.
const markWords={waiting:['●','Waiting for you','#1b66cc'],working:['◐','Working','#c76a00'],stalled:['○','Stalled · no provider updates for five minutes','#c76a00'],new:['●','New result you have not seen','#1e8e4e'],failed:['●','Failed','#d32f2f']};
function rowMark(c){const kind=c.status_mark!==undefined?c.status_mark||'':c.failed===true?'failed':c.live_status==='waiting'?'waiting':c.live_status==='working'?'working':c.live_status==='stalled'?'stalled':c.unseen?'new':'';return kind?markWords[kind]:null}
// A session ID, full or prefix (6+ hex or dash characters), with or without the claude-/codex- prefix, finds its chat.
function sessionIdMatch(c,q){q=String(q||'').trim().toLowerCase().replace(/^(claude|codex)-/,'');return q.length>=6&&/^[0-9a-f-]+$/.test(q)&&[c.key,c.id].some(v=>String(v||'').toLowerCase().replace(/^(claude|codex)-/,'').startsWith(q))}
function recent(iso){const time=Date.parse(iso);if(!Number.isFinite(time))return '';const s=Math.max(0,(Date.now()-time)/1000);return s<60?'just now':s<3600?Math.floor(s/60)+' min ago':s<86400?Math.floor(s/3600)+' h ago':new Date(time).toLocaleDateString(undefined,{month:'short',day:'numeric'})}
function renderPicker(){const q=$('search').value.toLowerCase(),select=$('chats');select.replaceChildren();const placeholder=element('option','Choose a conversation');placeholder.value='';select.append(placeholder);for(const c of state.chats||[]){if(c.key!==selected&&!sessionIdMatch(c,q)&&!`${c.title} ${c.source} ${c.project}`.toLowerCase().includes(q))continue;const mark=rowMark(c),o=element('option',`${c.failure&&!mark?'● ':''}${mark?mark[0]+' ':''}${c.flagged?'⚑ ':''}${c.title} · ${c.sidebar_model_label||c.source||''}${c.project?' · '+c.project:''}${c.ts_last?' · '+recent(c.ts_last):''}${mark?' · '+mark[1].toLowerCase():''}`);if(mark){o.style.color=mark[2];o.title=mark[1]}o.value=c.key;select.append(o);}select.value=selected;}
// The flag button shows only for a chosen chat on a server that reports flags (2026-12-03 or later).
function renderFlag(){const chat=(state.chats||[]).find(c=>c.key===selected),button=$('flag'),on=Boolean(chat?.flagged);button.hidden=!chat||!('flagged' in chat);button.setAttribute('aria-pressed',String(on));button.title=on?'Unflag':'Flag';button.setAttribute('aria-label',button.title);}
$('flag').onclick=()=>post('flag',{flagged:$('flag').getAttribute('aria-pressed')!=='true'});
const earlierActivity=element('button','Load earlier activity');earlierActivity.hidden=true;earlierActivity.onclick=()=>post('earlierActivity',{runId:state.run?.run.id});$('history').before(earlierActivity);
const agentActivity=element('details');agentActivity.hidden=true;$('history').before(agentActivity);
let agentActivitySignature='';
function recordedAgentModel(node){
 const ids=Object.keys(node.models||{});
 return node.model_actual??(node.model_main||(ids.length===1?ids[0]:''));
}
function treeAgents(tree){
 if(!tree)return [];
 if(tree.active_subagents)return tree.active_subagents;
 const descendants=new Set([tree.key]),pending=[tree.key];
 while(pending.length){
  const key=pending.pop();
  for(const edge of tree.edges||[])if(edge.parent_key===key&&!descendants.has(edge.child_key)){
   descendants.add(edge.child_key);pending.push(edge.child_key);
  }
 }
 return (tree.nodes||[]).filter(n=>n.is_child&&n.key!==tree.key&&descendants.has(n.key))
  .map(n=>({id:n.agent_id||n.key,title:n.title,state:n.state||(n.activity==='running'?'working':n.activity),model:recordedAgentModel(n)}));
}
function renderAgentActivity(){
 const labels={starting:'Starting',working:'Running',waiting:'Waiting'};
 const rows=new Map(treeAgents(state.tree).map(child=>[child.id,child]));
 const run=state.run?.run;
 for(const child of run?.subagents||[]){
  if(terminal(run.status)){if(labels[child.state])rows.delete(child.id);continue;}
  const indexed=rows.get(child.id);
  rows.set(child.id,{...child,title:indexed?.title||child.title,model:indexed?.model||child.model,
   state:child.state==='unknown'?indexed?.state:child.state});
 }
 const agents=[...rows.values()].filter(child=>labels[child.state]),signature=JSON.stringify([state.key,agents]);
 if(agentActivitySignature===signature)return;
 agentActivitySignature=signature;agentActivity.hidden=!agents.length;
 const list=element('ul');list.setAttribute('aria-label','Active subagents');
 for(const agent of agents)list.append(element('li',[agent.title||'Subagent',labels[agent.state],agent.model].filter(Boolean).join(' · ')));
 const collapse=element('button','Collapse agent activity');collapse.onclick=()=>{agentActivity.open=false;agentActivity.querySelector('summary').focus();};
 agentActivity.replaceChildren(element('summary',`Agent activity · ${agents.length} active subagent${agents.length===1?'':'s'}`),list,collapse);
}
function renderHistory(){renderAgentActivity();earlierActivity.hidden=!state.run?.truncatedBefore;const rs=state.run,events=rs?.events||[],turns=LibraryState.historyTurns(state),queued=(state.queue?.items||[]).filter(i=>['queued','delivering','failed'].includes(i.state));if(submitting&&submittedText&&!(state.steers||[]).some(x=>x.message===submittedText.trim()))turns.push({role:'user',text:submittedText,label:'Sending…'});const toolEvents=events.filter(e=>['tool','tool_result','error','warning','control_error'].includes(e.event));const progress=window.LibraryRunProgress(events,rs?.run?.session_id);const sig=JSON.stringify([turns,progress,toolEvents,queued,state.queue?.held,state.run?.run?.phase,state.trusted]);if(sig===historySignature)return;historySignature=sig;const near=$('history').scrollHeight-$('history').scrollTop-$('history').clientHeight<120;$('history').replaceChildren();if(state.chat?.quota_failover_from?.mode!=='native_resume'&&state.chat?.source_key&&state.chat.source_key!==state.chat.key&&state.chat?.turns?.some(turn=>turn.internal_handoff_seed)){const link=element('button','Open previous conversation');link.onclick=()=>post('select',{key:state.chat.source_key});$('history').append(link);}for(const turn of turns){if(turn.internal_handoff_seed&&state.chat?.quota_failover_from?.mode!=='native_resume')continue;const article=element('article');article.append(element('strong',turn.role==='user'?'You':turn.role||'Assistant'),renderMarkdown(turn.text));if(turn.label){const label=element('small',turn.label);label.className='delivery-label';article.append(label);}const copy=element('button','Copy');copy.className='copy';copy.onclick=()=>post('copy',{text:String(turn.text||'')});article.append(copy);$('history').append(article);}if(progress){const block=element('blockquote');block.append(element('strong','Orchestrator progress'),element('p',progress));$('history').append(block);}for(const item of queued)$('history').append(queuedMessage(item));if(false&&toolEvents.length){const details=element('details');details.append(element('summary',`${toolEvents.filter(e=>e.event==='tool').length} tool calls / run details`));for(const e of toolEvents){const inner=element('details');inner.append(element('summary',e.event+' '+(e.data?.name||'')),element('pre',JSON.stringify(e.data,null,2)));details.append(inner);}$('history').append(details);}if(near)$('history').scrollTop=$('history').scrollHeight;}
function renderDecisions(){const sig=JSON.stringify([state.pending,state.trusted,state.run?.run.id]);if(sig===decisionSignature)return;decisionSignature=sig;$('decisions').replaceChildren();for(const e of state.pending||[]){const d=e.data||{},id=String(d.request_id||d.id),section=element('section');section.className='decision';if(e.event==='approval'){section.append(element('strong','Permission requested'),element('pre',JSON.stringify(d.params||d,null,2)));for(const [text,decision]of [['Allow once','accept'],['Deny','decline']]){const button=element('button',text);button.disabled=!state.trusted;button.onclick=()=>post('control',{action:'answer',request_id:id,decision});section.append(button);}}else{const qs=d.questions||d.params?.questions||d.params?.input?.questions||[{id:'answer',question:d.question||d.prompt||'Your answer is needed'}];const answerValues={};for(const [i,q]of qs.entries()){const key=String(q.id||q.question||i),storageKey=`${state.run.run.id}:${id}:${key}`,label=element('label',q.question||q.header||key),input=element('textarea');input.value=answers[storageKey]||'';const save=()=>{answers[storageKey]=input.value;answerValues[key]=input.value;vscode.setState({answers});};save();input.oninput=save;for(const option of q.options||[]){const button=element('button',option.label||String(option));button.title=option.description||'';button.onclick=()=>{input.value=option.label||String(option);save();};label.append(button);}label.append(input);section.append(label);}const send=element('button','Send answer');send.disabled=!state.trusted;send.onclick=()=>post('control',{action:'answer',request_id:id,answers:answerValues});section.append(send);}$('decisions').append(section);}}
window.addEventListener('message',event=>{if(event.data?.type!=='state')return;const old=state;state=event.data;clusterAccounts.hidden=!state.defaults?.host_id||['mac','local'].includes(state.defaults.host_id);LibraryNotifications.observe(state);submitting=Boolean(submittedText!==null&&state.draft?.text===submittedText&&!state.error);if(selected!==state.key){selected=state.key;$('draft').value=state.draft?.text||'';submittedText=null;historySignature='';decisionSignature='';}else if(submittedText!==null&&!state.draft?.pending&&state.draft?.text===''&&$('draft').value===submittedText){$('draft').value='';submittedText=null;}else if(!old.draft&&state.draft){$('draft').value=state.draft.text||'';}else if(state.draft?.text!==old.draft?.text&&$('draft').value===old.draft?.text){$('draft').value=state.draft.text||'';}renderPicker();renderFlag();renderHistory();renderDecisions();renderRecovery();const active=state.run&&!terminal(state.run.run.status),remoteRun=active&&state.run.run.operation==='remote_control',remoteStatus=state.run?.run.remote_control?.status;remoteRecover.hidden=!(state.draft?.remoteUnconfirmed||[]).some(item=>!item.reviewed);remoteRecover.disabled=!state.trusted;remoteButton.hidden=state.defaults?.provider!=='claude'||!state.capabilities?.claude?.remote_control;remoteButton.textContent=remoteRun?(remoteStatus==='connected'?'Disconnect Claude Remote Control':'Remote Control '+(remoteStatus||'connecting')):'Connect Claude Remote Control';remoteButton.disabled=!state.trusted||!selected||(active&&(!remoteRun||remoteStatus!=='connected'));$('error').textContent=state.error||state.run?.run.error||state.metadataNotice||'';renderResumeCost();$('binding').textContent=state.defaults?[state.defaults.provider,state.defaults.model||'Native model default',state.defaults.effort||'Native effort default',['mac','local'].includes(state.defaults.host_id)?'This Mac':state.defaults.host_id,state.defaults.account||'Auto account',state.defaults.cwd].filter(Boolean).join(' · '):'Choose a conversation to load its native settings';$('send').disabled=!selected||!state.defaults||state.defaults.provisional||!state.trusted||submitting;const resend=(state.steers||[]).find(x=>x.resend);$('resend').hidden=!resend;$('resend').onclick=()=>{if(resend)post('send',{resend:resend.message,resendId:resend.requestId});};$('send').textContent=state.draft?.pending?'Retry same request':state.draft?.queuedRequest?'Retry queued message':submitting?'Sending…':'Send';$('steer').hidden=!active||!state.queueSupported;$('steer').disabled=$('send').disabled;$('send').title=active&&state.queueSupported?'Queue until this turn ends':'Send message';$('recover').hidden=!state.run||!['failed','error'].includes(state.run.run.status)||!state.run.run.message;$('copyFailed').hidden=$('recover').hidden;$('stop').disabled=!active||!state.trusted;$('attach').disabled=!selected||!state.defaults||!state.trusted;const q=state.run?.run?.quota_failover,from=state.run?.run?.quota_failover_from;const quotaNotice=q?.status==='switching'?(q.to_account_id?`Switching accounts after usage limit: ${q.from_account_id||'Claude'} → ${q.to_account_id}.`:'Checking whether an account switch is safe after the usage limit.'):q?.status==='blocked'?`Account switch stopped: ${q.reason||'No safe continuation is available.'}`:q?.status==='continued'?`Continuation started on ${q.to_account_id||'another account'}.`:from?`Continued on ${state.run.run.account_id||'another account'} after ${from.account_id||'the previous account'} reached its usage limit.`:'';$('status').textContent=quotaNotice||(!state.trusted?'Read-only: workspace is untrusted':state.draft?.pending?'Unconfirmed send retained. Retry sends the original text.':window.LibraryRunPhase(state.run?.run,state.run?.events,state.pending?.length>0,'Ready'));$('headerStatus').textContent=$('status').textContent;$('headerStatus').dataset.phase=$('status').textContent;$('headerStatus').classList.toggle('is-running',Boolean(window.LibraryRunActive?.(state.run?.run,state.run?.events,state.pending?.length>0)));$('chatTitle').textContent=state.chat?.title||(state.chats||[]).find(c=>c.key===selected)?.title||selected;renderTree();$('attachments').replaceChildren();for(const a of state.draft?.attachments||[]){const button=element('button',a.name+' ×');button.onclick=()=>post('removeAttachment',{id:a.id});$('attachments').append(button);}});
$('search').oninput=renderPicker;$('chats').onchange=()=>{if($('chats').value)post('select',{key:$('chats').value});};$('draft').oninput=()=>post('draft',{text:$('draft').value});const refreshButton=$('refresh');let refreshTimer=0;function refreshBusy(on){refreshButton.classList.toggle('is-refreshing',on);if(on)refreshButton.setAttribute('aria-busy','true');else refreshButton.removeAttribute('aria-busy');clearTimeout(refreshTimer);if(on)refreshTimer=setTimeout(()=>refreshBusy(false),60000)}
let refreshId=0;refreshButton.onclick=()=>{refreshBusy(true);post('refresh',{id:++refreshId})};window.addEventListener('message',e=>{if(e.data?.type==='state'&&e.data.refreshed>=refreshId)refreshBusy(false)});$('attach').onclick=()=>post('attach');$('stop').onclick=()=>post('control',{action:'interrupt'});
function send(steer=false){if(submitting||$('send').disabled)return;submitting=true;submittedText=$('draft').value;post('draft',{text:submittedText});closeSlash();post('send',{steer});$('send').disabled=true;$('steer').disabled=true;renderHistory();}
$('copyFailed').onclick=()=>post('copy',{text:state.run?.run.message||''});$('recover').onclick=()=>{if(state.run?.run.message){$('draft').value=LibraryState.appendRecovery($('draft').value,state.run.run.message);post('draft',{text:$('draft').value});}};$('send').onclick=()=>send();$('steer').onclick=()=>send(true);$('draft').onkeydown=e=>{if(e.key==='Enter'&&(e.metaKey||e.ctrlKey)&&!e.isComposing){e.preventDefault();send(true);}};

const slash=document.createElement('div');slash.className='slash-popup';slash.hidden=true;slash.setAttribute('role','listbox');slash.setAttribute('aria-label','Agent commands');$('composer').insertBefore(slash,$('draft'));let slashItems=[],slashIndex=0;
function closeSlash(){slash.hidden=true;$('draft').setAttribute('aria-expanded','false')}
function renderSlash(){const match=$('draft').value.match(/^\/([^\s]*)$/);if(!match){closeSlash();return}const extra=[];if(state.defaults?.provider==='codex'&&state.capabilities?.codex?.goal)extra.push({name:'goal',insert:'/goal ',description:'Set a native goal'});if(state.defaults?.provider==='claude'&&state.capabilities?.claude?.remote_control)extra.push({name:'remote-control',insert:'/remote-control',description:'Connect Claude Remote Control'});slashItems=[...(state.commands||[]),...extra.filter(c=>!(state.commands||[]).some(x=>x.name===c.name))].filter(c=>c.name.toLowerCase().includes(match[1].toLowerCase()));slashIndex=Math.min(slashIndex,Math.max(0,slashItems.length-1));slash.replaceChildren();for(const [i,c] of slashItems.entries()){const b=element('button');b.type='button';b.setAttribute('role','option');b.setAttribute('aria-selected',String(i===slashIndex));b.append(element('strong','/'+c.name),element('small',c.description||''));b.onmousedown=e=>e.preventDefault();b.onclick=()=>chooseSlash(c);slash.append(b)}slash.hidden=false;$('draft').setAttribute('aria-expanded','true');}
function chooseSlash(c){if(!c)return;$('draft').value=c.insert||'/'+c.name;post('draft',{text:$('draft').value});closeSlash();$('draft').focus()}
LibraryComposerMarkdown.attach($('draft'));$('draft').addEventListener('keydown',e=>{if(slash.hidden&&!e.isComposing&&LibraryComposerMarkdown.key(e,$('draft')))e.stopImmediatePropagation()});$('draft').addEventListener('input',()=>{slashIndex=0;renderSlash()});$('draft').addEventListener('keydown',e=>{if(slash.hidden||e.isComposing)return;if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();closeSlash();return}if(slashItems.length&&['ArrowUp','ArrowDown','Tab','Enter'].includes(e.key)){e.preventDefault();e.stopImmediatePropagation();if(['Tab','Enter'].includes(e.key))chooseSlash(slashItems[slashIndex]);else{slashIndex=(slashIndex+(e.key==='ArrowDown'?1:-1)+slashItems.length)%slashItems.length;renderSlash();slash.querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest'})}}},true);document.addEventListener('pointerdown',e=>{if(!slash.contains(e.target)&&e.target!==$('draft'))closeSlash()},true);window.addEventListener('blur',closeSlash);

document.querySelector('#projectMap').onclick=()=>vscode.postMessage({type:'projectMap'});
const projectSuggestionRequests=new Map();let projectSuggestionRows=[],projectSuggestionBusy=false;
function projectSuggestionRequest(action,item){const requestId=crypto.randomUUID();return new Promise((resolve,reject)=>{projectSuggestionRequests.set(requestId,{resolve,reject});post('projectSuggestionsRequest',{requestId,action,suggestionKey:item?.key,to:item?.to});setTimeout(()=>{if(projectSuggestionRequests.delete(requestId))reject(Error('Project review is taking longer than expected. Refresh suggestions before retrying.'))},45000)})}
window.addEventListener('message',event=>{if(event.data?.type!=='projectSuggestionsResponse')return;const request=projectSuggestionRequests.get(event.data.requestId);if(!request)return;projectSuggestionRequests.delete(event.data.requestId);event.data.error?request.reject(Error(event.data.error)):request.resolve(event.data.value)});
function renderProjectSuggestions(error='',notice=''){
 const box=$('projectSuggestions');box.replaceChildren(element('h2','Project suggestions'));
 const refresh=element('button','Refresh suggestions'),rescan=element('button','Rescan');refresh.disabled=projectSuggestionBusy;rescan.disabled=projectSuggestionBusy||!state.trusted;
 rescan.title='Checks the whole library and refreshes labels for new or changed chats; manual edits stay.';refresh.onclick=()=>loadProjectSuggestions();rescan.onclick=()=>loadProjectSuggestions('rescan');box.append(refresh,rescan,element('p',rescan.title));
 const status=element('p',error||notice||(projectSuggestionBusy?'Updating suggestions…':projectSuggestionRows.length?'Review suggested project changes. Your choice is saved.':'No project suggestions.'));status.setAttribute('role',error?'alert':'status');box.append(status);
 for(const item of projectSuggestionRows){const row=element('article');row.append(element('strong',item.title||item.key),element('p',(item.from_name||item.from||'Unassigned')+' → '+(item.to_name||item.to)));
  for(const [action,label]of [['accept','Accept'],['reject','Reject']]){const button=element('button',label);button.disabled=projectSuggestionBusy||!state.trusted;button.setAttribute('aria-label',label+' project suggestion for '+(item.title||item.key));button.onclick=()=>loadProjectSuggestions(action,item);row.append(button)}box.append(row);
 }
}
async function loadProjectSuggestions(action,item){if(projectSuggestionBusy)return;projectSuggestionBusy=true;renderProjectSuggestions();try{let value=await projectSuggestionRequest(action,item);if(action==='rescan')value=await projectSuggestionRequest();if(!Array.isArray(value.suggestions))throw Error('Project suggestions response is incomplete');projectSuggestionRows=value.suggestions;projectSuggestionBusy=false;renderProjectSuggestions('',action==='rescan'?'Rescan started. Refresh suggestions after labelling finishes.':'')}catch(error){projectSuggestionBusy=false;renderProjectSuggestions(error.message)}}
$('projectSuggestionsToggle').onclick=()=>{const box=$('projectSuggestions');box.hidden=!box.hidden;$('projectSuggestionsToggle').setAttribute('aria-expanded',String(!box.hidden));if(!box.hidden)void loadProjectSuggestions()};


let treeSignature='';
// A queued message is a sent message with one status until the run takes it.
function queuedMessage(item){
 const row=element('article'),label=element('small',LibraryState.queueLabel(item,state.queue?.held,state.run?.run?.phase));label.className='delivery-label';row.append(element('strong','You'),renderMarkdown(item.text),label);
 const actions=element('div');actions.className='queue-actions';
 for(const [title,action]of [['Steer now','steer'],['Edit','edit'],['Cancel','cancel']]){const button=element('button',title);button.disabled=!state.trusted||item.state==='delivering'||(action==='steer'&&item.state!=='queued');button.onclick=()=>{
  if(action!=='edit'){post('queueAction',{action,itemId:item.id,version:item.version});return;}
  const input=element('textarea');input.value=item.text;input.setAttribute('aria-label','Edit queued message');const save=element('button','Save'),cancel=element('button','Cancel edit');save.onclick=()=>post('queueAction',{action:'edit',itemId:item.id,version:item.version,text:input.value});cancel.onclick=()=>{historySignature='';renderHistory()};row.replaceChildren(input,save,cancel);input.focus();
 };actions.append(button)}row.append(actions);return row;
}
function renderTree(){const signature=JSON.stringify([state.key,state.tree]);if(signature===treeSignature)return;treeSignature=signature;const box=$('subagentTree');
 const expandedBatches=new Set([...box.querySelectorAll('details[data-batch][open]')].map(el=>el.dataset.batch));
 box.replaceChildren();if(!state.tree)return;
 if(state.tree.error){box.append(element('p',state.tree.error));return;}
 const nodes=state.tree.nodes||[],byKey=new Map(nodes.map(n=>[n.key,n]));
 const counts=state.tree.counts,summary=counts?[['starting','starting'],['working','running'],['waiting','waiting'],['idle','idle'],['finished','finished'],['stopped','stopped'],['failed','failed']].filter(([k])=>counts[k]>0).map(([k,w])=>counts[k]+' '+w).join(', '):'';if(summary){const line=element('p',summary);line.className='agent-summary';box.append(line);}
 const children=new Map(),parented=new Set();
 for(const {parent_key,child_key} of state.tree.edges||[]){
  if(!byKey.has(parent_key)||!byKey.has(child_key)||parented.has(child_key)||child_key===parent_key)continue;
  const list=children.get(parent_key)||[];list.push(byKey.get(child_key));children.set(parent_key,list);parented.add(child_key);
 }
 const stateOf=node=>node.agent_status||node.state||node.activity||'unknown';
 function branch(node){
  const item=element('li'),row=element('div');row.className='subagent-row';
  const status=stateOf(node);row.dataset.state=status;
  const button=element('button',node.title||'Recorded agent');button.disabled=Boolean(node.missing||node.transcript_pending);button.onclick=()=>post('select',{key:node.key});row.append(button);
  const dot=element('span');dot.className='agent-dot '+(['waiting','failed','running'].includes(status)?status:'none');dot.title=node.activity_evidence||status;dot.setAttribute('aria-hidden','true');button.prepend(dot);
  row.append(element('small',node.missing?'Transcript unavailable':status[0].toUpperCase()+status.slice(1)));
  row.append(element('small',recordedAgentModel(node)||(node.is_child?'Model unknown':'Orchestrator')));
  item.append(row);
  if(children.has(node.key))item.append(branches(children.get(node.key)));
  return item;
 }
 function branches(siblings){
  const list=element('ul');
  for(const batch of window.LibraryAgentBatches(siblings,state.key,n=>children.has(n.key))){
   if(batch.length===1){list.append(branch(batch[0]));continue;}
   const item=element('li'),details=element('details'),members=element('ul');
   const name=batch[0].agent_label||batch[0].title;
   details.dataset.batch=JSON.stringify([batch[0].parent_key,batch[0].source,name]);
   const active=batch.filter(n=>['starting','running','working','waiting'].includes(stateOf(n))).length,failed=batch.filter(n=>stateOf(n)==='failed').length;
   details.open=expandedBatches.has(details.dataset.batch);details.append(element('summary',[name,batch.length+' agents',active&&active+' active',failed&&failed+' failed'].filter(Boolean).join(' · ')));
   members.append(...batch.map(branch));details.append(members);item.append(details);list.append(item);
  }
  return list;
 }
 box.append(branches([...byKey.values()].filter(n=>!parented.has(n.key))));
 if(!nodes.length)box.append(element('p','No linked subagents recorded.'));
}
$('subagents').onclick=()=>{const box=$('subagentTree');box.hidden=!box.hidden;$('subagents').setAttribute('aria-expanded',String(!box.hidden));if(!box.hidden)post('subagents');};

post('ready');

for(const node of [$('chatTitle'),$('chats')])node.addEventListener('contextmenu',event=>{if(selected)LibrarySessionReference.open(event,selected,{request:recoveryRequest,copy:text=>recoveryRequest('/clipboard',{text}),notify:text=>{$('status').textContent=text}})});

// Models, age, context size and cache state of the saved chat; refreshed on focus and each minute while the cache is warm.
let resumeTimer=0;
function renderResumeCost(){clearTimeout(resumeTimer);const box=$('resumeCost'),active=state.run&&!terminal(state.run.run.status),line=state.chat&&!active?LibraryResumeCost.describe(state.chat,{catalog:state.catalog}):null;box.hidden=!line;box.textContent=line?line.text:'';box.title=line?line.title:'';if(line?.tick)resumeTimer=setTimeout(renderResumeCost,60000);}
window.addEventListener('focus',()=>{if(state.key)renderResumeCost();});
