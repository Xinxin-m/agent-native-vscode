'use strict';
const http=require('node:http'),path=require('node:path'),{randomUUID}=require('node:crypto');
function endpoint(value){const u=new URL(value);if(u.protocol!=='http:'||!['localhost','127.0.0.1','[::1]'].includes(u.hostname)||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw Error('Library endpoint must be an HTTP loopback origin.');return u.origin;}
function request(base,route,body,options={}){return new Promise((resolve,reject)=>{const origin=endpoint(base);if(!route.startsWith('/')||route.startsWith('//'))return reject(Error('Invalid API path'));const raw=body===undefined?null:JSON.stringify(body);const req=http.request(origin+route,{method:raw===null?'GET':'POST',headers:raw===null?(options.etag?{'If-None-Match':options.etag}:{}):{'Content-Type':'application/json','Content-Length':Buffer.byteLength(raw)}},res=>{let text='',size=0;res.on('data',chunk=>{size+=chunk.length;if(size>64*1024*1024){res.destroy();reject(Error('Library response exceeds 64 MB'));}else text+=chunk;});res.on('error',reject);res.on('end',()=>{try{if(res.statusCode===304&&options.cached!==undefined){resolve(options.cached);return;}const data=JSON.parse(text);if(res.statusCode<200||res.statusCode>=300||data.ok===false||data.error){const error=Error(data.error||`HTTP ${res.statusCode}`);error.data=data;error.status=res.statusCode;reject(error);}else{options.onEtag?.(res.headers.etag||'');resolve(data);}}catch(e){e.status=res.statusCode;reject(e);}});});req.setTimeout(15000,()=>req.destroy(Error('Library timed out. Draft retained; retry uses the same request ID.')));req.on('error',reject);req.end(raw);});}
const terminal=status=>['completed','failed','interrupted','cancelled','canceled','error'].includes(status);
function replay(state,run,events){const old=state?.run.id===run.id?state:{events:[],cursor:0,run:{}};const map=new Map(old.events.map(e=>[e.seq,e]));for(const e of events||[])if(Number.isFinite(e.seq))map.set(e.seq,e);const ordered=[...map.values()].sort((a,b)=>a.seq-b.seq);return{...old,run:{...old.run,...run},events:ordered,cursor:Math.max(0,...ordered.map(e=>e.seq))};}
// Linked chats started by a model switch share their source's conversation ID. The selected chat shows only its own runs,
// or the automatic continuation of the run already shown here.
function ownRun(selected,shown,run){
 if(!run)return false;
 if(run.id===shown?.id||run.key===(shown?.key||selected)||!run.key&&!run.handoff)return true;
 const from=run.quota_failover_from||run.provider_switch_from;return Boolean(from?.run_id&&from.run_id===shown?.id);
}
// Hands the draft of a chat to the chat that continues it. An unconfirmed request stays with the session it was meant for.
function moveDraft(drafts,from,to){
 const old=drafts[from],next=drafts[to],unconfirmed=d=>d&&(d.pending||d.queuedRequest||d.remoteStart||d.remotePending),filled=d=>d&&(d.text||d.attachments?.length||unconfirmed(d));
 if(unconfirmed(old)||filled(old)&&filled(next))return false;
 if(filled(old)){drafts[to]=old;delete drafts[from];}
 return true;
}
function pending(state){if(!state||terminal(state.run.status)||state.events.some(e=>e.event==='done'))return[];const resolved=new Set(state.events.filter(e=>e.event==='request_resolved').map(e=>String(e.data.request_id)));return state.events.filter(e=>['approval','question'].includes(e.event)&&!resolved.has(String(e.data.request_id||e.data.id)));}
function prepare(state,key,defaults,conversationKey=key){if(state.pending)return state.pending;const {provider,host_id,account,model,effort}=defaults;const text=state.text.trim(),goal=text.match(/^\/goal\s+([\s\S]+)$/i),remote=/^\/(?:remote-control|remote\s+control|rc)$/i.test(text);const operation=goal?'goal':remote?'remote_control':text==='/compact'?'compact':'message';state.pendingText=state.text;state.pending={request_id:randomUUID(),key,conversation_key:conversationKey,message:goal?goal[1].trim():remote?'/remote-control':state.text,operation,provider,host_id,account,model,effort,attachments:['compact','remote_control'].includes(operation)?[]:(state.attachments||[]).map(a=>a.id)};return state.pending;}
function accepted(state){if(state.text===(state.pendingText??state.pending?.message))state.text='';const sent=new Set(state.pending?.attachments||[]);state.attachments=(state.attachments||[]).filter(a=>!sent.has(a.id));state.pending=null;delete state.pendingText;}
function fileTarget(href,cwd,host){if(!['mac','local'].includes(host)||typeof href!=='string'||href.length>8192||/[\x00-\x1f]/.test(href))return null;try{if(href.startsWith('file:')){const u=new URL(href);if(u.hostname)return null;href=decodeURIComponent(u.pathname)+u.hash;}else if(/^[a-z][a-z0-9+.-]*:/i.test(href))return null;else href=decodeURIComponent(href);const match=href.match(/(?::(\d+)(?::\d+)?|#L(\d+))$/);const line=match?Number(match[1]||match[2]):1;if(match)href=href.slice(0,match.index);if(href.startsWith('//')||!href||(!path.isAbsolute(href)&&!path.isAbsolute(cwd||'')))return null;return{path:path.resolve(cwd||'/',href),line:Math.max(1,line)};}catch{return null;}}
function workbenchFileLink(href,base){
 try{
  const u=new URL(href),origin=new URL(endpoint(base));
  if(u.protocol!==origin.protocol||!['localhost','127.0.0.1','[::1]'].includes(u.hostname)||u.port!==origin.port||u.username||u.password||u.pathname.replace(/\/$/,'')!=='/workbench')return null;
  const file=JSON.parse(new URLSearchParams(u.hash.slice(1)).get('resource'));
  if(file?.kind!=='file'||typeof file.path!=='string'||!path.isAbsolute(file.path)||file.path.includes('\0'))return null;
  return {kind:'file',path:file.path,host_id:typeof file.host_id==='string'?file.host_id:'mac',line:Math.max(1,Number(file.line)||1),file_id:typeof file.file_id==='string'?file.file_id:undefined,root_id:typeof file.root_id==='string'?file.root_id:undefined};
 }catch{return null;}
}
function visibleRoot(chat){return !chat.is_child&&!chat.parent_key&&(!chat.root_key||chat.root_key===chat.key)&&!chat.automation;}
function clusterWorkbenchTarget(href,cwd,chatKey){
 if(!chatKey)return null;
 const fragment=typeof href==='string'?href.match(/#page=(\d+)$/):null;
 const target=fileTarget(fragment?href.slice(0,fragment.index):href,cwd,'mac');
 if(!target||!path.isAbsolute(target.path))return null;
 return {kind:'file',...target,...(fragment?{page:Math.max(1,Number(fragment[1]))}:{}),meta:{chat_key:chatKey}};
}
function attachmentMime(data){const hex=data.subarray(0,12).toString('hex');if(hex.startsWith('89504e470d0a1a0a'))return 'image/png';if(hex.startsWith('ffd8ff'))return 'image/jpeg';if(['GIF87a','GIF89a'].includes(data.subarray(0,6).toString('ascii')))return 'image/gif';if(data.subarray(0,4).toString('ascii')==='RIFF'&&data.subarray(8,12).toString('ascii')==='WEBP')return 'image/webp';return 'application/octet-stream';}
// Agent tree (ORG-12): subagent status comes from the server's transcript evidence (`activity`).
// Running branches first (a parent ranks with its most active descendant), newest first within a group.
const STATE_WORD={starting:'starting',working:'running',waiting:'waiting',idle:'idle',finished:'finished',stopped:'stopped',failed:'failed',unknown:'unknown'};
function agentStatus(n){if(STATE_WORD[n.state])return STATE_WORD[n.state];if(n.activity==='running')return 'running';if(n.activity==='failed'||(!n.activity&&['failed','error'].includes(n.status)))return 'failed';if(['finished','stopped'].includes(n.activity)||['complete','completed','done','interrupted'].includes(n.status))return 'finished';return 'unknown';}
function orderTree(tree){if(!tree||!Array.isArray(tree.nodes))return tree;const byKey=new Map(tree.nodes.map(n=>[n.key,n])),kids=new Map(),childKeys=new Set();
 for(const e of tree.edges||[]){if(!byKey.has(e.child_key))continue;childKeys.add(e.child_key);if(!kids.has(e.parent_key))kids.set(e.parent_key,[]);kids.get(e.parent_key).push(e.child_key);}
 const rank=new Map(),score=(key,path=new Set())=>{if(rank.has(key))return rank.get(key);if(path.has(key))return 2;const s=agentStatus(byKey.get(key)),own=s==='running'?0:s==='starting'||s==='waiting'?1:2,next=new Set(path).add(key);const value=Math.min(own,...(kids.get(key)||[]).map(k=>score(k,next)));rank.set(key,value);return value;};
 const sort=keys=>[...keys].sort((a,b)=>score(a)-score(b)||String(byKey.get(b).ts_last||'').localeCompare(String(byKey.get(a).ts_last||'')));
 const out=[],seen=new Set(),walk=key=>{if(seen.has(key))return;seen.add(key);const n=byKey.get(key);out.push({...n,agent_status:agentStatus(n)});for(const k of sort(kids.get(key)||[]))walk(k);};
 for(const key of sort(tree.nodes.filter(n=>!childKeys.has(n.key)).map(n=>n.key)))walk(key);
 for(const n of tree.nodes)if(!seen.has(n.key))out.push({...n,agent_status:agentStatus(n)});
 return {...tree,nodes:out};}
module.exports={visibleRoot,orderTree,agentStatus,attachmentMime,endpoint,request,terminal,replay,ownRun,moveDraft,pending,prepare,accepted,fileTarget,workbenchFileLink,clusterWorkbenchTarget};
