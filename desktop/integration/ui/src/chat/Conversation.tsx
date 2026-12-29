import {modelDisplay} from './modelDisplay';
import {composerModels,selectedComposerModel} from './modelCatalog';
import {quotaHandoffNotice,showPreviousConversation} from './quotaHandoff';
import {sendRemoteFollowup} from './remoteFollowup';
import {recoverRemotePending} from './recoverRemotePending';
import {useRemoteModels,remoteModelContext} from './remoteModels';
import {cachedHistory,rememberHistory} from './historyCache';
import {refreshClusterHistory} from './clusterHistory';
import {PlaceProblem} from './PlaceProblem';
import {remoteControlFor,identityLabel} from '../navigation/remoteControl';
import {FolderField} from './FolderField';
import {RemoteControlRow} from './RemoteControlRow';
import {probeExecutionHost,useExecutionHostProbe} from './executionHost';
import {sessionReferenceMenu} from './sessionReference';
import {useFlags,flagsAvailable,FlagIcon} from '../navigation/flag';
import {RecoveryCard} from './RecoveryCard';
import {composerHeightLimit} from './composerHeight';
import {ComposerMirror} from './ComposerMirror';
import {recordedOutputContains} from './recordedOutput';
import {ResourceImage} from '../ui/ResourceImage';
import {steeringOutcome} from './steering';
import {runPhase} from './runPhase';
import {ActivitySummary} from './ActivitySummary';
import {summarizeActivity} from './activityPhase';
import {AgentMap} from './AgentMap';
import {SessionWork, SessionWorkLayout, type SessionPanelView} from './SessionWork';
import {sessionFiles} from './sessionWorkData';
import {CollapseActivity,SubagentActivity,useSubagentActivity} from './SubagentActivity';
import {providerLabel} from '../navigation/chats';
import {Fragment,useEffect,useLayoutEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {ArrowUp,Paperclip,Settings2,X,Square,Search,GitBranch,ChevronDown,ChevronLeft,Copy,Pencil,ListTodo,Files} from 'lucide-react';
import type {Resource} from '../state/types';
import {useWorkbench} from '../state/context';
import {api,query} from '../api/client';
import {conversations,conversationIdentity,useConversation,serializeSubmission,type Attachment} from '../state/conversations';
import {useRun,ingestRun,pendingRequests,runOutput,terminal,controlRun,refreshRun,loadEarlierEvents} from '../state/runs';
import type {RunEvent} from '../state/runs';
import {Markdown} from './Markdown';
import {pickerOptions,pickerText,autoText,type Picker} from './accountPicker';
import {conversationOutputs,shouldSubmitOnEnter,nativeAccount,accountLabel,executionDefaults,restoreNativeSelections,needsHandoff} from './helpers';
import './chat.css';
import {EffortPicker, effortChoices} from './EffortPicker';
import './resumeCost.js';
import './picker.css';
import {commandCatalog,commandName,matchingCommands,slashQuery,type SlashCommand} from './slashCommands';
import {SlashPicker} from './SlashPicker';
import {useChatActivity,markChatViewed} from '../state/activity';
import {groupToolEvents,activityEvents,sessionStatus} from './toolEvents';
import {liveSegments,mergeCodexMessages,runView} from './runView';
import {fetchQueue,queueAction,queueFromEvents,pendingItems,queueSupported,queueLabel,withSending,withoutItem,type Queue,type QueueItem} from './runQueue';
import {sharedRunPatch,submittedMessages,nativeRunError} from './sharedRuns';
import {NOTE,chatRows,claudeStatus,unrecordedThinking,currentFrom,savedTurn,splitWorkflows,withLiveTurns,type Item} from './steps';
import {useLiveSteps} from './useLiveSteps';
import {BackgroundList,PlanCard,StepGroup,StepNote,WorkflowCard} from './StepViews';
import {firstLine,isPrompt,stickyPromptIndex,userPrompts} from './userPrompts';
import {draftRequests,sentLabel} from './pendingMessages';
import {openDecisions,decisionLine,type Decision} from './openDecisions';
let resetTitleMissing=false;
const message=(e:any)=>e?.message||String(e);
const hostFor=(meta:any)=>meta?.execution_host||meta?.host_id||(String(meta?.node||'mac').includes('mac')?'mac':String(meta?.node||'mac').split('+')[0]);
const readJson=(key:string)=>{try{return JSON.parse(localStorage.getItem(key)||'null')}catch{return null}};
const stringify=(value:any)=>typeof value==='string'?value:JSON.stringify(value,null,2);
function IconButton({label,children,...props}:any){return <button type="button" className="chat-icon" aria-label={label} title={label} {...props}>{children}</button>}
// `embedded` renders the chat inside the agent tree popup, which supplies its own controls.
export function Conversation({resource,embedded}:{resource:Resource;embedded?:{lead?:ReactNode;actions?:ReactNode;status?:ReactNode}}){
 const wb=useWorkbench(),flags=useFlags(),id=conversationIdentity(resource),known={...(wb.data?.chats?.find((c:any)=>c.key===resource.key)||{}),...(resource.meta||{})};
 const identifiedProvider=known.source||(/^(claude|codex)-/.test(resource.key||'')?resource.key!.split('-')[0]:undefined);
 const defaultHost=resource.host_id||hostFor(known),host=wb.hosts.find((h:any)=>(h.id||h.host_id)===defaultHost);
 const state=useConversation(id,{provider:identifiedProvider||(wb.preferences.defaultProvider==='codex'?'codex':'claude'),host_id:defaultHost,cwd:resource.cwd||known.cwd||host?.default_cwd||'',...(resource.cwd&&!resource.key?{executionOverrides:{cwd:true,host_id:true}}:{}),nativeKey:resource.key,nativeProvider:identifiedProvider,runId:resource.runId,forkSourceKey:resource.meta?.forkSourceKey,forkThroughTurn:resource.meta?.forkThroughTurn,account:nativeAccount(known),text:resource.meta?.editText||''});
 const [modelNotice,setModelNotice]=useState(''),[modelSettingsOpen,setModelSettingsOpen]=useState(false);
 const [nativeModels,setNativeModels]=useState<any[]|null>(null),[nativeCommands,setNativeCommands]=useState<SlashCommand[]>([]),[commands,setCommands]=useState<SlashCommand[]>([]),[slashIndex,setSlashIndex]=useState(0),[slashDismissed,setSlashDismissed]=useState(false);
 useEffect(()=>{let cancelled=false;setCommands([]);api(query('/api/commands',{provider:state.provider,cwd:state.cwd,host_id:state.host_id})).then(value=>{if(!cancelled)setCommands(value.commands||[])}).catch(()=>{});return()=>{cancelled=true}},[state.provider,state.cwd,state.host_id]);
 useEffect(()=>{const close=()=>setSlashDismissed(true);window.addEventListener('workbench-dismiss-popovers',close);return()=>window.removeEventListener('workbench-dismiss-popovers',close)},[]);
 useEffect(()=>{setSlashIndex(0)},[state.text,state.provider]);
 const [stuck,setStuck]=useState(-1),[chat,setChat]=useState<any>(null),[loadError,setLoadError]=useState(''),[reload,setReload]=useState(0),[busy,setBusy]=useState(false),[uploading,setUploading]=useState(false),[caps,setCaps]=useState<any>(null),[mapOpen,setMapOpen]=useState(false),[find,setFind]=useState(false),[search,setSearch]=useState(''),[handoff,setHandoff]=useState(false),[controlBusy,setControlBusy]=useState(''),[settingsNotice,setSettingsNotice]=useState(''),[picking,setPicking]=useState(false);

 const [workView,setWorkView]=useState<SessionPanelView|null>(null);
 const workOpener=useRef<HTMLButtonElement|null>(null);
 const [renaming,setRenaming]=useState(false),[renameDraft,setRenameDraft]=useState(''),[renameBusy,setRenameBusy]=useState(false),[renameError,setRenameError]=useState('');
 const steerQueue=useRef(Promise.resolve()),renameSaving=useRef(false),renameCancelled=useRef(false),composing=useRef(false),compositionEnded=useRef(-Infinity),restored=useRef(false),scrollKey='library.workbench.chat-view.'+(resource.meta?.viewId||id);
 const section=useRef<HTMLElement>(null),findInput=useRef<HTMLInputElement>(null),titleInput=useRef<HTMLInputElement>(null),input=useRef<HTMLTextAreaElement>(null),fileInput=useRef<HTMLInputElement>(null),run=useRun(state.runId),scroll=useRef<HTMLDivElement>(null),nearBottom=useRef(true);
 useLayoutEffect(()=>{const node=input.current;if(!node)return;const pane=node.closest('.wb-conversation');const resize=()=>{node.style.height='auto';const style=getComputedStyle(node),line=parseFloat(style.lineHeight)||22,padding=(parseFloat(style.paddingTop)||0)+(parseFloat(style.paddingBottom)||0),minimum=2*line+padding,cap=composerHeightLimit(line,padding,pane?.clientHeight||600,wb.preferences.composerMax);node.style.height=Math.max(minimum,Math.min(node.scrollHeight,cap))+'px';};resize();const observer=new ResizeObserver(resize);if(pane)observer.observe(pane);return()=>observer.disconnect()},[state.text,wb.preferences.composerMax]);
 useEffect(()=>{const keydown=(event:KeyboardEvent)=>{
  const node=section.current;if(!node)return;
  const focused=node.contains(document.activeElement)||Boolean((window as any).__LIBRARY_BOOT__?.kind==='chat'&&document.hasFocus()&&document.querySelectorAll('.wb-conversation').length===1&&document.activeElement===document.body);
  if(!focused)return;
  if((event.metaKey||event.ctrlKey)&&!event.altKey&&event.key.toLowerCase()==='f'){event.preventDefault();event.stopImmediatePropagation();setFind(open=>{if(open){setSearch('');requestAnimationFrame(()=>node.focus({preventScroll:true}));}else requestAnimationFrame(()=>{findInput.current?.focus();findInput.current?.select()});return !open});}
  if(event.key==='Escape'&&findInput.current&&!node.querySelector('[role=dialog],[role=listbox],input[aria-label="Conversation title"]')){event.preventDefault();setFind(false);setSearch('');node.focus({preventScroll:true});}
 };window.addEventListener('keydown',keydown,true);return()=>window.removeEventListener('keydown',keydown,true)},[]);
 const patch=(value:any)=>conversations.patch(id,value),metadata={...known,...(chat||{})},nativeKey=state.nativeKey||resource.key,providerOriginal=state.nativeProvider||metadata.source,willHandoff=Boolean(state.forkSourceKey)||needsHandoff(state,nativeKey,providerOriginal,metadata),boundHost=hostFor(metadata),existing=Boolean(nativeKey),active=Boolean(state.runId&&(!run.run.status||!terminal(run.run.status))),pending=pendingRequests(run),output=runOutput(run);
 async function persistDraft(){if(conversations.get(id).storageError)throw Error('Could not save your draft for delivery. Keep this tab open.');const flush=(window as any).libraryFlushStorage;if(!flush)throw Error('Draft persistence is unavailable. Your draft is retained.');await flush()}
 const nativeRemote=nativeKey&&state.provider==='claude'?remoteControlFor({key:nativeKey},[],wb.liveSessions||[]):null;
 const remoteMode=run.run.operation==='remote_control'&&!terminal(run.run.status),remoteIdle=remoteMode&&run.run.status==='remote_idle',remoteState=run.run.remote_control||{status:'disconnected'};
 const shownRemote=!remoteMode&&nativeRemote?.on?{status:'connected',session_url:nativeRemote.url}:remoteState;
 useEffect(()=>{if(identifiedProvider&&!state.runId&&state.provider!==identifiedProvider&&!state.executionOverrides?.provider)conversations.hydrate(id,{provider:identifiedProvider,nativeProvider:identifiedProvider})},[id,identifiedProvider,state.runId,state.provider,state.executionOverrides?.provider]);
 const sharedKey=run.run.conversation_key||metadata.conversation_key||nativeKey;
 const loadedKey=useRef(''),indexedChat=wb.data?.chats?.find((c:any)=>c.key===(nativeKey||state.forkSourceKey)),indexedStamp=indexedChat?.transcript_revision||(indexedChat?[indexedChat.ts_last,indexedChat.title,indexedChat.flagged].join(':'):wb.data?.revision);
 const nativeEvidence=(wb.liveSessions||[]).find((s:any)=>s.chat_key===nativeKey&&s.alive&&!s.process_only&&Number(s.observed_at)>0&&Math.abs(Date.now()/1000-Number(s.observed_at))<150);
 const activity=useChatActivity({...resource,key:nativeKey,runId:state.runId});
 const awaiting=pending.length>0||activity.awaiting;
 // Claude chats show each step and what still runs; Codex keeps the grouped tool calls.
 const stepped=Boolean(nativeKey?.startsWith('claude-'))&&!state.forkSourceKey,claudeRun=active&&run.run.provider==='claude';
 const live=useLiveSteps({chat:nativeKey,enabled:stepped,visible:resource.meta?.panelVisible!==false,running:claudeRun,runSince:run.run.created_at,nudge:run.events.filter(e=>['tool','tool_result','done'].includes(e.event)).at(-1)?.seq||0});
 // Steps already sit between the messages, so the grouped list below them would only repeat them.
 const stepsShown=stepped&&live?.supported===true;
 const summary=summarizeActivity(run.run,run.events,awaiting,Date.now());
 const phase=state.runId&&run.run.status?summary.phase:runPhase(run.run,run.events,awaiting,sessionStatus(run.run,live?.supported?live.working===true:activity.running,awaiting,metadata.status,live?.supported?(live.working?'busy':live.alive?'idle':undefined):nativeEvidence?.status));
 const newerWork=['Finished','Compacted'].includes(phase)&&(busy||summary.finished&&(live?.supported?live.working===true:activity.running));
 const line=stepped&&(!active||claudeRun)&&!run.error&&!awaiting&&activity.live!=='stalled'?claudeStatus({phase,running:claudeRun,events:run.events,live,notes:wb.preferences.thinking!=='hidden'}):undefined;
 const statusLabel=run.error?'Connection interrupted':awaiting||!active&&live?.waiting?'Waiting for you':activity.live==='stalled'?'Stalled':line?line.label:newerWork?'Working':phase;
 const statusActive=!run.error&&!awaiting&&!line?.ended&&statusLabel!=='Waiting for you'&&statusLabel!=='Stalled'&&(Boolean(line)||newerWork||(state.runId?summary.active:activity.running));
 const evidence=activityEvents(run.events,pending).filter(e=>!stepsShown||e.event!=='process_started'&&!(e.event==='account_pool'&&e.data?.status==='direct')),steerError=/^Not delivered:/.test(state.error||'');
 const subagents=useSubagentActivity(nativeKey,resource.meta?.panelVisible!==false&&!state.forkSourceKey&&!stepsShown,run).filter(()=>!stepsShown);
 const subagentCount=subagents.length?(' · '+subagents.length+' active subagent'+(subagents.length===1?'':'s')):'';
 const capability=caps?.providers?.[state.provider]||caps?.[state.provider]||{};
 const runtimeCapability=caps?.providers?.[run.run.provider||state.provider]||caps?.[run.run.provider||state.provider]||{};
 useEffect(()=>{let cancelled=false;api('/api/capabilities').then(value=>{if(!cancelled)setCaps(value)}).catch(()=>{});return()=>{cancelled=true}},[]);
 useEffect(()=>{if(state.remoteAfterReply&&nativeKey&&!active&&!busy&&!willHandoff&&state.provider==='claude'&&capability.remote_control&&run.run.status==='completed'){patch({remoteAfterReply:false});void send('remote_control')}},[state.remoteAfterReply,nativeKey,active,busy,run.run.status,capability.remote_control]);
 useEffect(()=>{let cancelled=false;const key=state.nativeKey||resource.key||state.forkSourceKey;if(!key){setChat(null);return}setLoadError('');if(loadedKey.current!==key){setChat(cachedHistory(key)??null);loadedKey.current=key}const controller=new AbortController();api(query('/api/chat',{key}),undefined,AbortSignal.any([controller.signal,AbortSignal.timeout(20_000)])).then(value=>{if(cancelled)return;rememberHistory(key,value);setChat(value);if(value.title)wb.updateTitle?.(resource,value.title);const current=conversations.get(id);conversations.hydrate(id,{nativeProvider:value.source,...executionDefaults(current,{provider:value.source||current.provider,account:nativeAccount(value),host_id:hostFor(value),cwd:value.cwd||current.cwd})});}).catch(e=>{if(!cancelled)setLoadError(e?.name==='TimeoutError'?'The Library server did not respond.':message(e))});return()=>{cancelled=true;controller.abort()}},[id,state.nativeKey,resource.key,state.forkSourceKey,reload,indexedStamp]);
 useEffect(()=>{
  if(!sharedKey||state.forkSourceKey)return;
  let closed=false,inFlight=false,timer:ReturnType<typeof setTimeout>;
  const poll=async()=>{if(closed||inFlight)return;clearTimeout(timer);inFlight=true;try{
   const value=await api(query('/api/conversation/run',{key:sharedKey}));
   if(!closed&&value.run){const current=conversations.get(id);if(current.pending?.payload.request_id&&current.pending.payload.request_id===value.run.request_id){ingestRun(value.run,value.events||[]);conversations.accepted(id,value.run);return;}const changes=sharedRunPatch(current,run.run,value.run);if(Object.keys(changes).length){ingestRun(value.run,value.events||[]);patch(changes)}}
  }catch{}finally{inFlight=false;if(!closed&&!document.hidden)timer=setTimeout(poll,2000)}};
  const wake=()=>{if(!document.hidden)void poll()};void poll();window.addEventListener('focus',wake);document.addEventListener('visibilitychange',wake);
  return()=>{closed=true;clearTimeout(timer);window.removeEventListener('focus',wake);document.removeEventListener('visibilitychange',wake)};
 },[id,sharedKey,state.forkSourceKey,state.runId,run.run.status]);
 useEffect(()=>{if(!state.runId)return;const actual=run.run;if(actual.key&&actual.key!==state.nativeKey)patch({nativeKey:actual.key,nativeProvider:actual.provider});if(terminal(actual.status)&&actual.key){void wb.refresh().catch(()=>{});setReload(v=>v+1)}},[state.runId,run.run.status,run.run.key]);
 useEffect(()=>{const viewed=()=>{if(scroll.current?.getClientRects().length&&nearBottom.current&&scroll.current.scrollHeight-scroll.current.scrollTop-scroll.current.clientHeight<120)markChatViewed({...resource,meta:{...resource.meta,ts_last:chat?.ts_last}})};viewed();window.addEventListener('focus',viewed);document.addEventListener('visibilitychange',viewed);return()=>{window.removeEventListener('focus',viewed);document.removeEventListener('visibilitychange',viewed)}},[resource.key,chat?.ts_last]);
 // Opening a conversation starts at its latest reply. Follow later layout changes
 // (images, math and streaming), until the reader deliberately scrolls upward.
 useLayoutEffect(()=>{if(resource.meta?.panelVisible===false)return;const saved=wb.preferences.openAtLatest===false?readJson(scrollKey):null;nearBottom.current=wb.preferences.openAtLatest!==false||Boolean(saved?.bottom);restored.current=!saved||saved.bottom;const node=scroll.current;if(!node)return;let frame=0;
  const bottom=()=>{if(nearBottom.current)node.scrollTop=node.scrollHeight;else if(!restored.current&&node.scrollHeight>=saved.top+node.clientHeight){restored.current=true;node.scrollTop=saved.top;}};
  const schedule=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(bottom);};
  const pause=()=>{nearBottom.current=false;restored.current=true;};
  const wheel=(event:WheelEvent)=>{if(event.deltaY<0&&!event.ctrlKey)pause();};
  const key=(event:KeyboardEvent)=>{if(['ArrowUp','PageUp','Home'].includes(event.key)&&!(event.target as HTMLElement)?.closest('input,textarea,[contenteditable]'))pause();};
  node.addEventListener('wheel',wheel,{passive:true});node.addEventListener('touchstart',pause,{passive:true});node.addEventListener('keydown',key);
  const reading=node.querySelector('.chat-reading'),observer=new ResizeObserver(schedule);
  if(reading)observer.observe(reading);
  observer.observe(node);bottom();schedule();
  return()=>{cancelAnimationFrame(frame);observer.disconnect();node.removeEventListener('wheel',wheel);node.removeEventListener('touchstart',pause);node.removeEventListener('keydown',key);};
 },[scrollKey,resource.meta?.panelVisible,wb.preferences.openAtLatest]);
 useLayoutEffect(()=>{if(resource.meta?.panelVisible!==false&&nearBottom.current&&scroll.current)scroll.current.scrollTop=scroll.current.scrollHeight},[output,pending.length,chat?.turns?.length]);
 // A pending steer never outlives its request: a receipt confirms it; otherwise it moves to the
 // transcript with its delivery read from the journal (steering, not delivered, Resend).
 useEffect(()=>{const s=state.steering;if(!s||controlBusy==='steer'||(s.runId===state.runId&&!run.events.length&&!terminal(run.run.status)))return;const result=steeringOutcome(s,run.id,run.events);if(result?.accepted)conversations.steeringAccepted(id,result.event);else conversations.steeringHanded(id,s,run.events.find((e:any)=>e.seq>s.cursor)?.ts)},[run.events,id,state.steering,controlBusy]);
 useEffect(()=>{if(resource.meta?.focusComposer){setFolded(false);input.current?.focus()}},[resource.meta?.focusComposer]);
 // Queue: while a turn runs, Send queues and Steer delivers now. Composer folds while reading back.
 const [queue,setQueue]=useState<Queue|null>(null),[editingItem,setEditingItem]=useState(''),[folded,setFolded]=useState(false),composerArea=useRef<HTMLDivElement>(null),queueFiles=useRef(new Map<string,Attachment>());
 const queueEvent=queueFromEvents(run.events,sharedKey);
 useEffect(()=>{if(queueEvent)setQueue(q=>q?.revision===queueEvent.revision?q:{...q,...queueEvent})},[queueEvent?.revision]);
 useEffect(()=>{let closed=false,timer:ReturnType<typeof setTimeout>;const load=async()=>{const value=await fetchQueue(sharedKey);if(closed)return;if(value)setQueue(value);if(value?.held&&pendingItems(value).length&&!document.hidden)timer=setTimeout(load,3000)};void load();return()=>{closed=true;clearTimeout(timer)}},[sharedKey,state.runId,active,run.events.filter(e=>['done','steered'].includes(e.event)).length]);
 const queued=pendingItems(queue),useQueue=active&&!remoteIdle&&queueSupported(),steerFirst=wb.preferences.whileWorking==='steer',thinking=wb.preferences.thinking||'collapsed';
 const foldThinking=(node:any,on:boolean,label:string)=>on&&thinking==='collapsed'?<details className="chat-reasoning-fold"><summary>{label}</summary>{node}</details>:node;
 // Open decisions are asked after the run ends; a click quotes one into the composer.
 const [decisions,setDecisions]=useState<Decision[]>([]);
 const asked=run.events.some(e=>['question_deferred','unsupported_request','human_required'].includes(e.event));
 useEffect(()=>{let closed=false;setDecisions([]);if(state.runId&&asked&&terminal(run.run.status))void openDecisions(state.runId).then(items=>{if(!closed)setDecisions(items)});return()=>{closed=true}},[state.runId,run.run.status,asked]);
 function quoteDecision(d:Decision){const text=conversations.get(id).text;patch({text:(text.trim()?text.trimEnd()+'\n\n':'')+'> Open decision: '+decisionLine(d)+'\n\n'});setFolded(false);input.current?.focus()}
 const autoCompact=run.events.some(e=>e.event==='compacted'&&e.data?.trigger==='auto')&&run.events.filter(e=>e.event==='auto_compact').at(-1);
 const queueRequests=useRef(draftRequests());
 async function enqueue(edit=editingItem):Promise<void>{if(unconfirmedRemoteMessage())return;const current=conversations.get(id),text=current.text,files=current.attachments;if(!text.trim()&&!files.length)return;
  const draftKey=edit+'\n'+text,requestId=queueRequests.current.begin(draftKey);if(!requestId)return;let sent=false;const local='sending:'+requestId;
  if(!edit)setQueue(q=>withSending(q,sharedKey,local,text));
  try{const result=await queueAction(edit?'edit':'enqueue',{key:sharedKey,...(edit?{item_id:edit}:{request_id:requestId,client_id:'workbench'}),message:text,attachments:files.map(a=>a.id)});
   sent=true;if(!result)return steer();
   files.forEach(a=>queueFiles.current.set(a.id,a));setQueue(result.queue);setEditingItem('');if(conversations.get(id).text===text)conversations.hydrate(id,{text:'',attachments:[]});patch({error:''});
  }catch(e:any){setQueue(q=>withoutItem(q,local));if(e?.code==='queue_item_resolved'&&edit){setEditingItem('');return enqueue('')}if(e?.code==='no_active_run')return send();patch({error:'Not queued: '+message(e)+' Your draft is retained.'})}finally{queueRequests.current.end(draftKey,sent)}}
 function returnToDraft(item:QueueItem){const current=conversations.get(id),files=(item.attachments||[]).map(a=>queueFiles.current.get(a)||{id:a,name:'Attachment',mime:'',size:0});conversations.hydrate(id,{text:current.text.trim()?current.text+'\n\n'+item.text:item.text,attachments:[...current.attachments,...files]});setFolded(false);input.current?.focus()}
 function editItem(item:QueueItem){if(conversations.get(id).text.trim())return;conversations.hydrate(id,{text:item.text});setEditingItem(item.id);setFolded(false);input.current?.focus()}
 async function queueItem(action:string,item:QueueItem){try{const result=await queueAction(action,{key:sharedKey,item_id:item.id});if(!result)return;setQueue(result.queue);if(action==='cancel')returnToDraft(result.item);if(result.run){ingestRun(result.run,[]);conversations.accepted(id,result.run)}}catch(e){patch({error:message(e)});void fetchQueue(sharedKey).then(v=>{if(v)setQueue(v)})}}
 function foldOnScroll(){const el=scroll.current;if(!el)return;if(wb.preferences.foldComposer===false)return setFolded(false);const gap=el.scrollHeight-el.scrollTop-el.clientHeight;if(gap>el.clientHeight/3&&!composerArea.current?.contains(document.activeElement))setFolded(true);else if(gap<el.clientHeight/8)setFolded(false)}
 const remoteTurnSeq=run.events.filter(e=>e.event==='remote_turn_done').at(-1)?.seq;
 useEffect(()=>{if(remoteTurnSeq){setReload(v=>v+1);void wb.refresh().catch(()=>{})}},[remoteTurnSeq]);
 useEffect(()=>{const outside=(e:PointerEvent)=>{if(!input.current?.closest('.chat-draft-wrap')?.contains(e.target as Node))setSlashDismissed(true)};document.addEventListener('pointerdown',outside,true);return()=>document.removeEventListener('pointerdown',outside,true)},[]);
 const indexedTurns=state.forkSourceKey?(chat?.turns||[]).slice(0,(state.forkThroughTurn??-1)+1):chat?.turns||[];
 const turns=stepped?withLiveTurns(indexedTurns,live):run.run.provider==='codex'&&!state.forkSourceKey?mergeCodexMessages(indexedTurns,run.events,run.run.session_id,run.run.created_at):indexedTurns;
 const savedTurns=useMemo(()=>new Map<any,number>(stepped?turns.map((turn:any)=>[turn,savedTurn(indexedTurns,turns,turn)]):[]),[stepped,chat,turns===indexedTurns?chat:turns]);
 const savedIndex=(turn:any):number=>stepped?savedTurns.get(turn)??-1:turns.indexOf(turn);
 const submitted=submittedMessages(turns,state.sent,run.run,run.events,state.steering),waitingSteers=submitted.filter((s:any)=>s.requestId&&s.delivery&&!s.resend);
 const handoffTitle=run.run.handoff&&(!chat||chat.key!==run.run.key)?run.run.title:undefined;
 const pendingTitle=handoffTitle||(!chat&&!known.title&&resource.draftId?run.run.title:undefined);
 const title=pendingTitle||chat?.title||known.title||resource.title||chat?.title_seed||'New conversation';
 useEffect(()=>{if(pendingTitle)wb.updateTitle?.(resource,pendingTitle)},[pendingTitle]);
 // An empty title resets to the generated one; an older server without reset_title keeps the title.
 async function saveTitle(reset=false){if(renameSaving.current||renameCancelled.current)return;const next=reset?'':renameDraft.trim();if((!next&&resetTitleMissing)||next===title){setRenaming(false);setRenameError('');return}renameSaving.current=true;setRenameBusy(true);setRenameError('');try{if(!next){try{const value=await api('/api/chat_state',{action:'reset_title',key:nativeKey});setChat((c:any)=>({...c,title:value.title}));wb.updateTitle?.(resource,value.title);void wb.refresh().catch(()=>{})}catch(e){if(!/unknown chat-state action/i.test(message(e)))throw e;resetTitleMissing=true}setRenaming(false);return}const saved=await (wb as any).renameChat(nativeKey,next);if(!saved)throw Error('The title could not be saved.');setChat((c:any)=>({...c,title:saved}));wb.updateTitle?.(resource,saved);setRenaming(false)}catch(e){setRenameError(message(e));requestAnimationFrame(()=>titleInput.current?.focus())}finally{renameSaving.current=false;setRenameBusy(false)}}
 const readable=turns.filter((t:any)=>(!t.internal_handoff_seed||metadata.quota_failover_from?.mode==='native_resume')&&(thinking!=='hidden'||t.channel!=='analysis'));
 const visibleTurns=search.trim()?readable.filter((t:any)=>String(t.text||'').toLowerCase().includes(search.toLowerCase())):readable;
 // During a run her sent prompts sit between the live text streamed before and after the agent read them.
 const view=runView(turns,run.events,output,run.run.created_at,run.run.session_id||(run.run.key||nativeKey)?.replace(/^codex-/,'')),toolRows=stepsShown?[]:view.tools,toolCount=toolRows.filter(row=>row.call).length;
 const liveThinking=stepped&&live?.supported?unrecordedThinking(turns,view.thinking):view.thinking;
 const segments=liveSegments(run.events,view.answer,submitted),firstText=segments?segments.findIndex(p=>'text' in p):-1;
 const shown=segments?segments.flatMap(p=>'prompt' in p?[submitted[p.prompt]]:[]):submitted,above=segments?shown.slice(0,segments.slice(0,firstText).length):submitted;
 const rows=stepped&&!search.trim()?chatRows(turns.flatMap((t:any)=>!t.internal_handoff_seed||metadata.quota_failover_from?.mode==='native_resume'?[t]:t.steps?.length?[{role:'assistant',ts:t.ts,text:'',steps:t.steps}]:[]),thinking):visibleTurns.map((turn:any)=>({turn,parts:[{text:String(turn.text||'')}],continued:false}));
 // The account is worth a line only when Library chose it.
 const automaticAccount=Boolean(run.run.account_selection?.reason&&!['session_binding','configured_account','explicit_account'].includes(run.run.account_selection.reason));
 const waitingForYou=statusLabel==='Waiting for you',working=line?!line.ended&&!line.background:claudeRun&&!waitingForYou&&!/^(Finished|Compacted|Failed|Stopped|Queued|Remote Control connected)$/.test(phase);
 const requestFrom=currentFrom(turns),begun=live?.started||0,settledSteps=new Set<string>(claudeRun?run.events.filter(e=>e.event==='tool_result').map(e=>String(e.data?.tool_use_id||'')):[]),backgroundSteps=new Set<string>((live?.background||[]).map(row=>row.tool_id||''));
 // Only the current request can have a step in progress; one cut off with an earlier process stays unfinished.
 // The run reports a result a moment before the transcript is read again.
 const stepGroup=(all:Item[],turn:any,key:number)=>{const items=all.map(item=>'step' in item&&!item.step.end&&settledSteps.has(item.step.id)?{step:{...item.step,end:item.step.ts}}:item),present=Math.max(0,turns.indexOf(turn))>=requestFrom&&!items.some(item=>'step' in item&&!item.step.end&&Date.parse(item.step.ts||'')<begun-5000);return <Fragment key={key}>{splitWorkflows(items,live?.workflows).map((piece,i)=>'workflow' in piece?<WorkflowCard key={piece.id} workflow={piece.workflow}/>:<StepGroup key={i} items={piece.items} chat={nativeKey} mode={!present?'':waitingForYou?'waiting':working?'running':''} background={backgroundSteps} open={wb.preferences.toolOutput==='expanded'}/>)}</Fragment>};
 const prompts=userPrompts(readable,shown),promptOrdinal=new Map(readable.filter(isPrompt).map((t:any,i:number)=>[t,i])),stuckPrompt=prompts[stuck];
 const sentPrompt=(s:any)=><article className="chat-turn is-user" key={'sent'+shown.indexOf(s)} data-user-prompt={promptOrdinal.size+shown.indexOf(s)}><div className="chat-message-body"><div className="chat-role">You{(s.sentAt||s.ts)&&<time>{new Date(s.sentAt||s.ts).toLocaleString()}</time>}</div>{s.delivery&&s.delivery!==sentLabel(run.run.provider)&&<small role="status">{s.delivery}{s.resend&&<> · <button type="button" className="chat-link-button" onClick={()=>resend(s)}>Resend</button> · <button type="button" className="chat-link-button" onClick={()=>dismissSent(s)}>Dismiss</button></>}{waitingSteers.includes(s)&&<> · <button type="button" className="chat-link-button" onClick={()=>void checkDelivery()}>Check delivery</button></>}</small>}<Markdown searchQuery={search||resource.meta?.searchQuery} text={s.text} host_id={state.host_id} cwd={state.cwd}/></div>{actions(s.text,'user')}</article>;
 // The first line of the last prompt above the top of the view sticks there; hidden while that prompt is still visible at the top.
 function updateSticky(){const el=scroll.current;if(!el)return;const top=el.getBoundingClientRect().top,nodes=Array.from(el.querySelectorAll<HTMLElement>('[data-user-prompt]'));const i=stickyPromptIndex(nodes.map(n=>{const box=n.getBoundingClientRect();return {top:box.top-top,bottom:box.bottom-top}}),8);setStuck(i<0?-1:Number(nodes[i].dataset.userPrompt))}
 useEffect(updateSticky,[chat,submitted.length,search]);
 function jumpToPrompt(n:number){const target=()=>scroll.current?.querySelector<HTMLElement>(`[data-user-prompt="${n}"]`);if(target())return target()!.scrollIntoView({block:'start'});setSearch('');setFind(false);requestAnimationFrame(()=>requestAnimationFrame(()=>target()?.scrollIntoView({block:'start'})))}
 const remoteCatalog=state.host_id!=='mac',nativeCatalog=!remoteCatalog&&state.provider==='claude'&&Boolean((wb as any).getModels);
 const selectedHost=wb.hosts.find((h:any)=>(h.id||h.host_id)===state.host_id);
 useEffect(()=>{
  if(boundHost!=='sc'||!nativeKey||resource.meta?.panelVisible===false)return;
  const controller=new AbortController();
  const refresh=()=>{if(!document.hidden)void refreshClusterHistory(controller.signal).catch(()=>{});};
  refresh();const timer=setInterval(refresh,60_000);document.addEventListener('visibilitychange',refresh);
  return()=>{controller.abort();clearInterval(timer);document.removeEventListener('visibilitychange',refresh);};
 },[boundHost,nativeKey,resource.meta?.panelVisible]);
 const remoteProbe=useExecutionHostProbe(state.host_id,remoteCatalog&&selectedHost?.transport==='ssh'&&selectedHost.configured===true&&!embedded&&resource.meta?.panelVisible!==false);
 const checkedHost=remoteProbe?.phase==='ready'?remoteProbe.host:null;
 const hostName=selectedHost?.label||selectedHost?.name||state.host_id;
 useEffect(()=>{
  const current=conversations.get(id);
  if(!nativeKey&&checkedHost?.id===current.host_id&&checkedHost.default_cwd&&!current.cwd&&!current.executionOverrides?.cwd)conversations.hydrate(id,{cwd:checkedHost.default_cwd});
 },[id,nativeKey,checkedHost]);
 // Remote account rows come from the verified connector. Mac accounts are never offered for an SSH chat.
 const [picker,setPicker]=useState<Picker|null>(null),remoteAccounts=remoteCatalog;
 useEffect(()=>{if(remoteAccounts)return;let cancelled=false;api(query('/api/accounts/picker',{model:state.executionOverrides?.model?state.model:''})).then(value=>{if(!cancelled)setPicker(Array.isArray(value?.accounts)?value:null)}).catch(()=>{if(!cancelled)setPicker(null)});return()=>{cancelled=true}},[remoteAccounts,wb.accounts,state.provider,state.model,state.executionOverrides?.model]);
 const localPicker=!remoteAccounts&&picker,[signedOutPick,setSignedOutPick]=useState(''),[signInNote,setSignInNote]=useState('');
 const accounts=(remoteAccounts?checkedHost?.accounts||[]:localPicker?pickerOptions(localPicker,state.provider):wb.accounts).filter((a:any)=>(a.tool||a.provider)===state.provider);
 const accountName=(a:any)=>localPicker?pickerText(a):accountLabel(a,accounts);
 const binding=run.run.key===nativeKey?(run.run.account_id||''):(state.nativeAccount||nativeAccount(metadata));
 const [catalogRetry,setCatalogRetry]=useState(0);
 const catalogHost=checkedHost||(selectedHost?.can_execute&&selectedHost.state==='online'&&remoteProbe?.phase!=='unavailable'?selectedHost:null);
 const modelContext=remoteModelContext(state,binding,Boolean(nativeKey)&&!willHandoff,catalogHost);
 const remoteModels=useRemoteModels(modelContext,Boolean(remoteCatalog&&catalogHost&&resource.meta?.panelVisible!==false&&(modelSettingsOpen||modelContext.account_id&&modelContext.cwd)),catalogRetry);
 const remoteDefaultName=remoteModels.models.find(model=>!model.id)?.name||'Provider default';
 const modelOptions=composerModels(state.provider,remoteCatalog?remoteModels.models:nativeCatalog?(nativeModels||[]):wb.data?.compose_options?.[state.provider]?.models||[],state.model);
 const modelDef=modelOptions.find((m:any)=>m.id===state.model);
 const providerEfforts=remoteCatalog?[]:wb.data?.compose_options?.[state.provider]?.efforts;
 const effortModel=nativeCatalog?selectedComposerModel(modelOptions,state.model):modelDef;
 const efforts=effortChoices(effortModel?.efforts??(modelDef&&state.model?providerEfforts:[]));
 const selectedModelName=modelDef?.label||modelDisplay(modelDef||state.model,wb.data?.compose_options?.[state.provider]?.models||[])||(remoteCatalog?remoteDefaultName:'Loading model…');
 const selectedEffortName=efforts.find(choice=>choice.id===state.effort)?.name||
  (!state.effort&&efforts.length===1?efforts[0].name:'');
 const pickerLabel=selectedModelName+(selectedEffortName?' · '+selectedEffortName:'');
 useEffect(()=>{let cancelled=false;setNativeModels(null);setNativeCommands([]);setModelNotice('');
  if(!nativeCatalog)return;
  const account=(!willHandoff&&binding)||state.account||state.selectedAccount||'';
  if(!state.cwd||!account){setModelNotice('Choose an account and folder to load models.');return;}
  setModelNotice('Loading models…');
  (wb as any).getModels({host_id:state.host_id,cwd:state.cwd,account}).then((value:any)=>{if(!cancelled){setNativeModels(value.models);setNativeCommands(value.commands||[]);setModelNotice('')}}).catch((error:any)=>{if(!cancelled)setModelNotice(error.message||'Model list unavailable. The saved model or native default will be used.')});
  return()=>{cancelled=true}
 },[nativeCatalog,state.provider,state.host_id,state.cwd,state.account,state.selectedAccount,binding,willHandoff,JSON.stringify(wb.accounts.map((a:any)=>[a.id,a.global,a.config_dir]))]);
 const [resumeNow,setResumeNow]=useState(()=>Date.now());
 const resumeLine=nativeKey&&!active&&!willHandoff?(window as any).LibraryResumeCost.describe(metadata,{now:resumeNow,catalog:modelOptions}):null;
 // Re-check the cache on focus, and once a minute only while a warm countdown shows.
 useEffect(()=>{const refresh=()=>setResumeNow(Date.now());window.addEventListener('focus',refresh);const timer=resumeLine?.tick?setTimeout(refresh,60000):undefined;return()=>{window.removeEventListener('focus',refresh);clearTimeout(timer)}},[resumeLine?.tick,resumeNow]);
 useEffect(()=>{let cancelled=false;setSettingsNotice('');api(query('/api/conversation/defaults',{key:nativeKey||'',provider:state.provider,host_id:state.host_id,model:state.executionOverrides?.model?state.model:'',handoff:willHandoff?'1':'',account:willHandoff||!nativeKey||!binding?state.account:''})).then(result=>{if(cancelled)return;const current=conversations.get(id),defaults=result.defaults||{},changes:any=restoreNativeSelections(current,defaults,metadata),preferred=readJson('library.last-model.'+state.provider)||wb.preferences.defaultModels?.[state.provider];if(!nativeKey&&preferred&&!current.executionOverrides?.model)changes.model=preferred;conversations.hydrate(id,changes);setSettingsNotice(result.native===false?'':result.notice||'')}).catch(e=>{if(cancelled)return;setSettingsNotice(message(e));const own=nativeKey&&!willHandoff?metadata.resume||{}:{};conversations.hydrate(id,executionDefaults(conversations.get(id),{model:own.model||undefined,effort:own.effort||undefined}))});return()=>{cancelled=true}},[id,nativeKey,state.provider,state.host_id,state.model,state.account,willHandoff]);
 const catalog=commandCatalog(state.provider,commands,remoteCatalog?remoteModels.commands:nativeCommands),slash=slashDismissed?null:slashQuery(state.text),slashItems=slash===null?[]:matchingCommands(catalog,slash),slashOpen=slash!==null,slashId='commands-'+id.replace(/[^a-zA-Z0-9]/g,'-');
 function chooseCommand(command:SlashCommand){if(command.disabled){patch({error:command.disabled});return}patch({text:command.insert,error:''});setSlashDismissed(true);input.current?.focus()}
 function unconfirmedRemoteMessage(){if(!conversations.get(id).remotePending)return false;patch({error:'A previous Remote Control message is awaiting confirmation. Retry the original message or save it as a recovered draft before sending another.'});return true;}
 async function submitDraft(){if(unconfirmedRemoteMessage())return;if(editingItem)return enqueue();if(active&&!remoteIdle)return useQueue&&!steerFirst?enqueue():steer();const command=commandName(conversations.get(id).text);if(!command)return send();
  const entry=catalog.find(c=>c.name===command.name||c.aliases?.includes(command.name));
  if(!entry){patch({error:'This command is not available for the selected agent. Type / to see its commands.'});return}
  if(entry.disabled){patch({error:entry.disabled});return}
  if(entry.operation==='help'){setSlashDismissed(false);patch({text:'/'});return}
  if(entry.operation==='settings'){input.current?.closest('.chat-composer')?.querySelector('details.chat-settings')?.setAttribute('open','');return}
  if(entry.operation==='new'){wb.open({kind:'chat',draftId:crypto.randomUUID(),title:'New chat',cwd:state.cwd,host_id:state.host_id,meta:{source:state.provider}});patch({text:''});return}
  if(entry.operation==='remote_control'){await toggleRemote();return}
  if(entry.operation==='compact'){if(command.args){patch({error:'This compact command does not accept extra instructions yet.'});return}await send('compact');return}
  if(entry.operation==='goal'){if(!command.args){patch({error:'Write the goal after /goal.'});return}if(!capability.goal){patch({error:'This backend needs the native goal update before it can run /goal.'});return}await send('goal');return}
  await send();
 }
 const outputs=conversationOutputs(chat,run.events,output,run.run.host_id||state.host_id,run.run.cwd||metadata.cwd||state.cwd,nativeKey);
 async function upload(files:File[]){if(state.host_id!=='mac'){patch({error:'Remote attachment staging is unavailable. Attach files on This Mac.'});return}setUploading(true);try{for(const file of files){if(file.size>20*1024*1024)throw Error('Files must be no larger than 20 MB.');const base64=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(Error('Could not read '+file.name));reader.readAsDataURL(file)});const result=await api('/api/attachments',{name:file.name,mime:file.type||'application/octet-stream',data_base64:base64});patch({attachments:[...conversations.get(id).attachments,result.attachment],error:''})}}catch(e){patch({error:message(e)})}finally{setUploading(false)}}
 function chooseHost(next:string,userEdit=true){const current=conversations.get(id),h=wb.hosts.find((h:any)=>(h.id||h.host_id)===next);setSignedOutPick('');setSignInNote('');const changes={host_id:next,account:'',selectedAccount:'',cwdByHost:{...current.cwdByHost,[current.host_id]:current.cwd},cwd:current.cwdByHost[next]||h?.default_cwd||h?.workspaces?.[0]||''};if(userEdit)patch({...changes,executionOverrides:{...current.executionOverrides,account:false}});else conversations.hydrate(id,changes)}
 const placeHosts=wb.hosts.filter((h:any)=>h.configured);
 // A new chat starts on the cluster when the cluster answers, unless she or the project chose a place.
 const placeChosen=Boolean(nativeKey||state.runId||state.pending||state.executionOverrides?.host_id||resource.host_id);
 useEffect(()=>{if(placeChosen||embedded||!wb.hosts.some((h:any)=>h.id==='sc'&&h.configured))return;let cancelled=false;probeExecutionHost('sc').then(host=>{const current=conversations.get(id);if(!cancelled&&host.can_execute&&current.host_id==='mac'&&!current.executionOverrides?.host_id&&!current.runId)chooseHost('sc',false)}).catch(()=>{});return()=>{cancelled=true}},[id,placeChosen,wb.hosts.length]);
 async function pickFolder(){setPicking(true);try{const value=await api('/api/conversation/folder',{host_id:state.host_id,path:state.cwd});if(value.path)patch({cwd:value.path,error:''})}catch(e){patch({error:message(e)})}finally{setPicking(false)}}
 async function toggleRemote(){
  if(remoteMode){await control('remote_control',{enabled:false});return}
  if(!capability.remote_control){patch({error:'Remote Control needs the persistent-session broker update.'});return}
  if(willHandoff){patch({error:'Send the first message in this Claude conversation before connecting Remote Control.'});return}
  // The broker attaches Remote Control only to an existing native session, so a new or busy chat connects after its reply.
  if(state.remoteAfterReply||!nativeKey||active){patch({remoteAfterReply:!state.remoteAfterReply,error:'',...(/^\/(?:rc|remote[- ]control)\s*$/i.test(state.text.trim())?{text:''}:{})});return}
  await send('remote_control');
 }
 async function sendRemote(text:string,consumeDraft:boolean){
  if(busy||!remoteIdle||!state.runId)return;
  if(state.attachments.length&&conversations.get(id).remotePending?.runId!==state.runId){patch({error:'Send attachments from the Claude app, or disconnect Remote Control before attaching here.'});return}
  setBusy(true);
  try{await sendRemoteFollowup(conversations,id,state.runId,text,consumeDraft,controlRun,async()=>{const flush=(window as any).libraryFlushStorage;if(!flush)throw Error('Draft persistence is unavailable. Your draft is retained.');await flush()})}catch(e){patch({error:message(e)})}finally{setBusy(false)}
 }
 async function send(operation='message',confirmed=false,draft?:{text:string;attachments:Attachment[]}){if(unconfirmedRemoteMessage())return;
  if(remoteIdle&&['message','compact'].includes(operation)){await sendRemote(operation==='compact'?'/compact':conversations.get(id).text,operation==='message');return}
  if(busy||uploading||(active&&!draft))return;const current=conversations.get(id),from=draft||current;if(operation==='message'&&!from.text.trim()&&!from.attachments.length&&!current.pending)return;
  if(operation==='compact'&&(!nativeKey||willHandoff)){patch({error:'Compact requires this conversation’s native provider.'});return}
  if(willHandoff&&!confirmed&&!current.pending){setHandoff(true);return}
  if(current.host_id!=='mac'&&from.attachments.length){patch({error:'Remote attachments are unsupported. Remove the attachments before continuing.'});return}
  if(!nativeKey&&!current.cwd.trim()){patch({error:'Choose a working directory first.'});return}
  if(state.model)localStorage.setItem('library.last-model.'+state.provider,JSON.stringify(state.model));setBusy(true);try{await serializeSubmission(id,async()=>{
   const shared=conversations.reconcile(id);if(shared.runId&&shared.runId!==current.runId)throw Error('Another window submitted this conversation. The shared run is now shown here.');
   const executionHost=shared.pending?.payload.host_id||current.host_id;
   if(executionHost!=='mac'){
    const probed=await probeExecutionHost(executionHost);
    if(!probed.can_execute)throw Error(probed.error||'Execution host is unavailable.');
    if(!shared.pending&&conversations.get(id).host_id!==current.host_id)throw Error('The execution location changed. Review it and send again.');
   }
   const body=conversations.prepare(id,{message:operation==='compact'?'/compact':operation==='remote_control'?'/remote-control':operation==='goal'?commandName(current.text)?.args||'':from.text,operation,provider:current.provider,model:current.model,effort:current.effort,account:(!willHandoff&&binding)||current.account,host_id:current.host_id,conversation_key:resource.key||nativeKey,attachments:['compact','remote_control'].includes(operation)?[]:from.attachments.map(a=>a.id),...((nativeKey||current.forkSourceKey)?{key:nativeKey||current.forkSourceKey,through_turn:current.forkThroughTurn,handoff:willHandoff,...(willHandoff?{new:{tool:current.provider,cwd:current.cwd,host_id:current.host_id}}:{})}:{new:{tool:current.provider,cwd:current.cwd,host_id:current.host_id}})},from);
   await persistDraft();
   if(unconfirmedRemoteMessage())return;
   const result=await api('/api/runs',body);if(!result.run?.id)throw Error('The broker did not return a run. Your draft is retained.');ingestRun(result.run,result.events||[]);conversations.accepted(id,result.run);void wb.refresh().catch(()=>{});if(operation==='compact'&&commandName(current.text)?.name==='compact'&&conversations.get(id).text===current.text)patch({text:''});void wb.refresh().catch(()=>{});
  })}catch(e){conversations.failed(id,message(e))}finally{setBusy(false);setHandoff(false)}
 }
 // Steers run one after another; each takes its text at click and clears the composer at once.
 // A failure restores the draft; a run that finished or is closing gets the message as its next turn.
 function steer(retry?:any){if(unconfirmedRemoteMessage())return;const current=conversations.get(id),snapshot=retry?{text:retry.originalText??retry.text,attachments:retry.attachments||[]}:{text:current.text,attachments:current.attachments};if(!state.runId||(!snapshot.text.trim()&&!snapshot.attachments.length))return;if(!retry)conversations.hydrate(id,{text:'',attachments:[]});const runId=state.runId;steerQueue.current=steerQueue.current.then(async()=>{const restore=()=>{if(retry)return;const now=conversations.get(id);if(!now.text.trim())conversations.hydrate(id,{text:snapshot.text,attachments:[...snapshot.attachments,...now.attachments.filter(a=>!snapshot.attachments.some((sent:Attachment)=>sent.id===a.id))]});else if((now.text!==snapshot.text||JSON.stringify(now.attachments)!==JSON.stringify(snapshot.attachments))&&!now.conflicts.some(c=>c.text===snapshot.text&&JSON.stringify(c.attachments)===JSON.stringify(snapshot.attachments)))conversations.hydrate(id,{conflicts:[...now.conflicts,{text:snapshot.text,attachments:snapshot.attachments,at:Date.now(),source:'Unsent steering message.'}]})};const followUp=async()=>{const before=conversations.get(id).runId;await send('message',false,snapshot);if(retry&&conversations.get(id).runId!==before)dismissSent(retry)};setControlBusy('steer');let ended=false;try{const latest=await refreshRun(runId);if(conversations.get(id).remotePending)throw Error('Resolve the unconfirmed Remote Control message before steering.');if(terminal(latest.run.status))ended=true;else{if(snapshot.attachments.length&&!['mac','local'].includes(latest.run.host_id||state.host_id))throw Error('Steering attachments must be staged on the running agent’s host.');const pending=conversations.prepareSteering(id,runId,latest.cursor,snapshot);await persistDraft();try{if(conversations.get(id).remotePending)throw Error('Resolve the unconfirmed Remote Control message before steering.');await controlRun(pending.runId,'steer',{message:pending.message,request_id:pending.requestId,attachments:pending.attachments.map(a=>a.id)});conversations.steeringHanded(id,pending);if(retry)dismissSent(retry)}catch(e){if(conversations.get(id).steering?.requestId===pending.requestId)conversations.hydrate(id,{steering:undefined});if(!/not active|closing/i.test(message(e)))throw e;for(let i=0;i<30&&!terminal((await refreshRun(runId)).run.status);i++)await new Promise(r=>setTimeout(r,1000));ended=true}}}catch(e){restore();patch({error:'Not delivered: '+message(e)+(retry?'':' Your draft is retained.')})}finally{setControlBusy('')}if(ended)await followUp()}).catch(()=>{});}
 function dismissSent(entry:any){conversations.hydrate(id,{sent:conversations.get(id).sent.map(x=>x.requestId===entry.requestId?{...x,dismissed:true}:x)})}
 function resend(entry:any){if(active)return void steer(entry);const before=conversations.get(id).runId;void send('message',false,{text:entry.originalText??entry.text,attachments:entry.attachments||[]}).then(()=>{if(conversations.get(id).runId!==before)dismissSent(entry)})}
 async function checkDelivery(){if(!state.runId)return;try{await refreshRun(state.runId);setReload(v=>v+1);conversations.hydrate(id,{sent:conversations.get(id).sent.map(x=>x.requestId&&x.runId===state.runId&&x.receiptSeq===undefined?{...x,checked:true}:x)})}catch(e){patch({error:message(e)})}}
 async function control(action:string,extra:any={}){if(!state.runId)return;setControlBusy(action+String(extra.request_id||''));try{await controlRun(state.runId,action,extra);patch({error:''});if(action==='answer')wb.refresh().catch(()=>{})}catch(e){patch({error:message(e)})}finally{setControlBusy('')}}

 // The extension shows the chat picker; a draft or running turn keeps this tab and opens the choice beside it.

 // A chat dropped on the editor center shows here, unless this tab has a draft or a running turn: then it opens beside it.
 useEffect(()=>{if(embedded)return;const drop=(e:any)=>{const next=e.detail;if(!state.text.trim()&&!state.attachments.length&&!active&&!busy&&next?.key&&wb.replace)wb.replace(resource.meta?.viewId,next);else wb.open(next,'tab');};window.addEventListener('library-drop-chat',drop);return()=>window.removeEventListener('library-drop-chat',drop);});
 async function copyText(text:string){try{await navigator.clipboard.writeText(text);wb.notify('Copied')}catch{wb.notify('Clipboard unavailable')}}
 function forkFrom(index:number){if(!nativeKey)return;wb.open({kind:'chat',draftId:crypto.randomUUID(),title:'From '+title,meta:{source:state.provider,cwd:metadata.cwd||state.cwd,execution_host:boundHost,forkSourceKey:nativeKey,forkThroughTurn:index,focusComposer:true}});}
 async function editMessage(text:string,index?:number){
  if(!nativeKey){wb.notify('This message is still being indexed. Try again shortly.');return;}
  if(index===undefined&&nativeKey){try{const latest=await api(query('/api/chat',{key:nativeKey}));index=(latest.turns||[]).findLastIndex((t:any)=>t.role==='user'&&t.text===text);if(index===undefined||index<0){wb.notify('This message is still being indexed. Try again shortly.');return;}}catch(e){wb.notify(message(e));return;}}
  if(index===undefined||index<0){wb.notify('This message is still being indexed. Try again shortly.');return;}
  wb.open({kind:'chat',draftId:crypto.randomUUID(),title:'Edit · '+title,meta:{source:state.provider,cwd:metadata.cwd||state.cwd,execution_host:boundHost,...(nativeKey&&index!==undefined&&index>=0?{forkSourceKey:nativeKey,forkThroughTurn:index-1}:{}),editText:text,focusComposer:true}});
 }
 async function forkLatest(){if(!nativeKey)return;try{const latest=await api(query('/api/chat',{key:nativeKey}));const index=(latest.turns||[]).findLastIndex((t:any)=>t.role==='assistant'&&String(t.text||'').trim()===output.trim());if(index<0){wb.notify('This reply is still being indexed. Try again shortly.');return;}forkFrom(index)}catch(e){wb.notify(message(e))}}
 const actions=(text:string,role:string,index?:number)=><div className="chat-message-actions"><IconButton label="Copy message" onClick={()=>void copyText(text)}><Copy size={14}/></IconButton>{role==='user'?<IconButton label="Edit my message" disabled={!nativeKey||(index!==undefined&&index<0)} title={!nativeKey||(index!==undefined&&index<0)?"This message is still being indexed. Try again shortly.":"Edit my message"} onClick={()=>editMessage(text,index)}><Pencil size={14}/></IconButton>:<IconButton label="Fork conversation from here" disabled={!nativeKey||(index===undefined&&active)} onClick={()=>index===undefined?void forkLatest():index<0?wb.notify('This reply is not in the archive yet. Press Refresh above the chat list, then try again.'):forkFrom(index)}><GitBranch size={14}/></IconButton>}</div>;
 const answer=(event:RunEvent)=>{
  const d=event.data||{},request_id=String(d.request_id||d.id),questions=d.questions||d.params?.questions||d.params?.input?.questions||[];
  if(event.event==='approval')return <div className="chat-decision" key={request_id}><span>Permission requested</span><pre>{stringify(d.params||d)}</pre><div className="chat-action-row"><button disabled={!!controlBusy} onClick={()=>control('answer',{request_id,decision:'accept'})}>Allow once</button><button disabled={!!controlBusy} onClick={()=>control('answer',{request_id,decision:'decline'})}>Deny</button></div></div>;
  const qs=questions.length?questions:[{id:'answer',question:d.question||d.prompt||'The agent needs your answer.'}];return <div className="chat-decision" key={request_id}>{qs.map((q:any,i:number)=>{const key=String(q.id||q.question||i),draftKey=`${state.runId}:${request_id}:${key}`;return <label className="chat-question" key={key}>{q.question||q.header||key}{q.options?.length>0&&<span className="chat-answer-options">{q.options.map((o:any,j:number)=><button type="button" key={j} onClick={()=>patch({answerDrafts:{...conversations.get(id).answerDrafts,[draftKey]:o.label||String(o)}})} title={o.description}>{o.label||String(o)}</button>)}</span>}<textarea value={state.answerDrafts[draftKey]||''} onChange={e=>patch({answerDrafts:{...conversations.get(id).answerDrafts,[draftKey]:e.target.value}})}/></label>})}<button disabled={!!controlBusy} onClick={()=>control('answer',{request_id,answers:Object.fromEntries(qs.map((q:any,i:number)=>{const key=String(q.id||q.question||i);return[key,state.answerDrafts[`${state.runId}:${request_id}:${key}`]||'']}))})}>Send answer</button></div>;
 };
 return <section ref={section} tabIndex={-1} className="wb-conversation" data-chat-key={nativeKey} aria-label={title} onPointerDown={event=>{if(!(event.target as HTMLElement).closest('button,input,textarea,select,a,[contenteditable="true"]'))((event.target as HTMLElement).closest('.chat-scroll')===scroll.current?scroll.current:section.current)?.focus({preventScroll:true})}} onKeyDown={e=>{if(folded&&e.key.length===1&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&!(e.target as HTMLElement).closest('input,textarea,select,[contenteditable="true"]')){setFolded(false);input.current?.focus()}}}>
  {showPreviousConversation({...metadata,key:nativeKey})&&<button className="chat-link-button" onClick={()=>wb.open({kind:'chat',key:metadata.source_key,title:'Previous conversation'})}>Open previous conversation</button>}
  {quotaHandoffNotice(run.run)&&<div className="chat-routing" role="status">{quotaHandoffNotice(run.run)}</div>}
  <div className="chat-quiet-tools"><span>{embedded?.lead}{!embedded&&resource.meta?.returnTo&&wb.replace&&<IconButton label={'Back to '+(resource.meta.returnTo.title||'the parent chat')} onClick={()=>wb.replace!(resource.meta.viewId,resource.meta.returnTo)}><ChevronLeft size={16}/></IconButton>}{existing?<span className="chat-title-editor">{renaming?<><input ref={titleInput} autoFocus aria-label="Conversation title" value={renameDraft} disabled={renameBusy} onChange={e=>setRenameDraft(e.target.value)} onBlur={()=>void saveTitle()} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();void saveTitle()}else if(e.key==='Escape'){e.preventDefault();renameCancelled.current=true;setRenaming(false);setRenameError('')}}}/>{!resetTitleMissing&&<button type="button" className="chat-link-button chat-title-reset" title="Use the generated title" disabled={renameBusy} onMouseDown={e=>e.preventDefault()} onClick={()=>void saveTitle(true)}>Reset</button>}</>:<button className="chat-title-button" onContextMenu={e=>sessionReferenceMenu(e,nativeKey,wb.notify)} title="Rename conversation" onClick={()=>{renameCancelled.current=false;setRenameDraft(title);setRenameError('');setRenaming(true)}}>{title}</button>}{renameBusy&&<small role="status">Saving…</small>}{renameError&&<small role="alert">{renameError}</small>}</span>:<>{providerLabel({provider:metadata.source||state.provider})} · <span className={'chat-session-status'+(statusActive?' is-running':'')} role="status" aria-live="polite">{state.runId?statusLabel:'Ready'}</span></>}{existing&&embedded?.status&&!statusActive?embedded.status:existing&&<span className={'chat-visible-phase'+(statusActive?' is-running':'')} data-phase={statusLabel} role="status" aria-live="polite" title={statusLabel}>{statusLabel==='Live status unavailable'?'Status unknown':statusLabel}</span>}</span><div>{!embedded&&(['tasks','files'] as const).map(view=><IconButton key={view} label={view==='tasks'?'Session tasks':'Session files'} aria-expanded={workView===view} onClick={(e:React.MouseEvent<HTMLButtonElement>)=>{workOpener.current=e.currentTarget;setWorkView(workView===view?null:view)}}>{view==='tasks'?<ListTodo size={15}/>:<Files size={15}/>}</IconButton>)}{existing?<IconButton label="Copy conversation or session details" onClick={e=>sessionReferenceMenu(e,nativeKey,wb.notify)}><Copy size={15}/></IconButton>:<IconButton label="Copy entire conversation" onClick={()=>void copyText([...turns,...submitted.map(s=>({role:'user',text:s.text}))].map((t:any)=>`[${t.role}]\n${t.text}`).join('\n\n')+(output&&!recordedOutputContains(turns,output)?'\n\n[assistant]\n'+output:''))}><Copy size={15}/></IconButton>}{existing&&!embedded&&<IconButton label="Agent tree" onClick={()=>setMapOpen(open=>!open)}><GitBranch size={15}/></IconButton>}{existing&&!embedded&&flagsAvailable(wb.data)&&(()=>{const row={key:nativeKey,flagged:wb.data?.chats?.find((c:any)=>c.key===nativeKey)?.flagged},on=flags.isFlagged(row);return <IconButton label={on?'Unflag':'Flag'} aria-pressed={on} className={'chat-icon'+(on?' is-flagged':'')} onClick={()=>void flags.toggle(row)}><FlagIcon on={on} size={15}/></IconButton>})()}{embedded?.actions}</div></div>
  {find&&<div className="chat-find"><Search size={14}/><input ref={findInput} autoFocus aria-label="Find in current conversation" placeholder="Find messages…" value={search} onChange={e=>setSearch(e.target.value)}/>{search&&<IconButton label="Clear search" onClick={()=>{setSearch('');findInput.current?.focus()}}><X size={14}/></IconButton>}<small>{visibleTurns.length} messages</small><IconButton label="Close search" onClick={()=>{setFind(false);setSearch('')}}><X size={14}/></IconButton></div>}
  {mapOpen&&nativeKey&&!embedded&&<AgentMap sessionKey={nativeKey} selected={nativeKey} mode={wb.preferences.agentMapView||'popup'} onClose={()=>setMapOpen(false)} prompts={prompts} onPrompt={n=>{if((wb.preferences.agentMapView||'popup')==='popup')setMapOpen(false);jumpToPrompt(n)}} renderChat={(child,slot)=><Conversation resource={{...child,meta:{...child.meta,viewId:'agent-tree:'+child.key}}} embedded={slot}/>} onOpen={(node,where)=>{setMapOpen(false);const child:Resource={kind:'chat',key:node.key,title:node.title,meta:node};if(where==='current'&&wb.replace){const {viewId,panelVisible,...meta}=resource.meta||{};wb.replace(viewId,{...child,meta:{...node,returnTo:{...resource,meta}}})}else wb.open(child,'tab')}}/>}
  {loadError&&<div className="chat-error" role="alert">{loadError} <button onClick={()=>setReload(v=>v+1)}>Retry</button></div>}
  <SessionWorkLayout panel={workView&&<SessionWork view={workView} sessionKey={nativeKey} files={sessionFiles(chat?.files_changed,run.events,run.run.cwd||metadata.cwd||state.cwd)} loading={Boolean(nativeKey&&!chat&&!loadError)} close={()=>{setWorkView(null);workOpener.current?.focus()}} openFile={path=>wb.open({kind:'file',host_id:boundHost,path,title:path.split('/').at(-1),meta:{chat_key:nativeKey}},'right')}/>}>
  <div className="chat-scroll" ref={scroll} tabIndex={0} role="region" aria-label="Conversation history" onScroll={()=>{
   const el=scroll.current;
   if(resource.meta?.panelVisible===false||!el?.clientHeight)return;
   foldOnScroll();updateSticky();
   const gap=el.scrollHeight-el.scrollTop-el.clientHeight;
   nearBottom.current=gap<=1;
   if(gap<120)markChatViewed({...resource,meta:{...resource.meta,ts_last:chat?.ts_last}});
   try{localStorage.setItem(scrollKey,JSON.stringify({top:el.scrollTop,bottom:nearBottom.current}))}catch{}
  }}>{stuckPrompt&&<div className="chat-sticky-prompt"><button type="button" title="Scroll to this prompt" onClick={()=>jumpToPrompt(stuck)}><span>You</span><span>{firstLine(stuckPrompt.text)}</span></button></div>}<div className="chat-reading">
   {!existing&&!state.forkSourceKey&&!state.runId&&<div className="chat-empty"><h1>What are we working on?</h1></div>}
   {state.forkSourceKey&&<p className="chat-branch-note">Editing a branch of {chat?.title||known.title||'this conversation'}. Earlier messages are retained.</p>}
   {(existing||state.forkSourceKey)&&!chat&&!turns.length&&!loadError&&<p className="chat-loading">Loading conversation…</p>}
   {rows.map(({turn,parts,continued},i)=><Fragment key={i}><article className={'chat-turn '+(continued?'is-continued ':'')+(turn.role==='user'?'is-user':'is-assistant')+(['analysis','commentary'].includes(turn.channel)?' is-progress':'')+(turn.channel==='analysis'?' is-reasoning':'')} data-user-prompt={promptOrdinal.get(turn)}><div className="chat-message-body"><div className="chat-role">{turn.role==='user'?'You':turn.role==='assistant'?(turn.channel==='analysis'?'Recorded reasoning':turn.channel==='commentary'?'Progress':'Assistant'):turn.role}{turn.ts&&<time dateTime={turn.ts} title={new Date(turn.ts).toLocaleString()}>{new Date(turn.ts).toLocaleTimeString([],{hour:"numeric",minute:"2-digit"})}</time>}</div>{(turn.role==='user'?[{text:String(turn.text||'')}]:parts).map((part,n)=>'text' in part?<Fragment key={n}>{foldThinking(<Markdown searchQuery={search||resource.meta?.searchQuery} text={part.text} host_id={boundHost} cwd={metadata.cwd||state.cwd} chat_key={nativeKey}/>,turn.channel==='analysis','Show reasoning')}</Fragment>:'note' in part?<StepNote key={n} text={part.note}/>:stepGroup(part.items,turn,n))}{(turn.attachments||[]).map((a:any,j:number)=><Markdown searchQuery={search||resource.meta?.searchQuery} key={j} text={'['+String(a.name||'Attachment').replace(/[\[\]\\]/g,'\\$&')+'](<'+(a.path?encodeURI(a.path):new URL(query('/api/attachment',{id:a.id}),location.origin).href)+'>)'} host_id={state.host_id} cwd={metadata.cwd||state.cwd} chat_key={nativeKey}/>)}</div>{turns.includes(turn)&&actions(String(turn.text||''),turn.role,savedIndex(turn))}</article>{turn.role==='user'&&parts.map((part,n)=>'items' in part?stepGroup(part.items,turn,n):'note' in part?<StepNote key={n} text={part.note}/>:null)}</Fragment>)}
   {above.map(sentPrompt)}
   {busy&&state.pending?.payload?.operation==='message'&&!state.error&&<article className="chat-turn is-user"><div className="chat-message-body"><div className="chat-role">You</div><small role="status">Sending…</small><Markdown text={state.pending.payload.message} host_id={state.host_id} cwd={state.cwd}/></div></article>}
   {!state.runId&&(metadata.failure||turns.at(-1)?.failure)&&<RecoveryCard run={{key:nativeKey,failure:metadata.failure||turns.at(-1)?.failure}} accounts={wb.accounts} onAccounts={()=>void wb.refresh()} onRun={(next:any,events:any[])=>{ingestRun(next,events);conversations.patch(id,{runId:next.id,...(next.account_id?{account:next.account_id,nativeAccount:next.account_id,selectedAccount:next.account_id}:{}),nativeKey:next.key||nativeKey,nativeProvider:next.provider||state.provider,provider:next.provider||state.provider});void wb.refresh()}}/>}
   {!state.runId&&!live?.supported&&subagents.length>0&&<details className="chat-evidence chat-tool-group"><summary>Agent activity{subagentCount}</summary><SubagentActivity>{subagents}</SubagentActivity><CollapseActivity/></details>}
   {state.runId&&<div className="chat-runtime" aria-live="polite">
    {(!stepsShown||evidence.length>0||run.run.handoff||automaticAccount)&&<details className="chat-evidence chat-tool-group" open={wb.preferences.toolOutput==='expanded'}><summary>Agent activity{subagentCount}{toolCount>0?` · ${toolCount} ${toolCount===1?"tool call":"tool calls"}`:""}</summary>
    <SubagentActivity>{subagents}</SubagentActivity>
    {run.truncatedBefore&&<button className="text-button" onClick={()=>void loadEarlierEvents(state.runId).catch(e=>patch({error:message(e)}))}>Load earlier activity</button>}
    {(evidence.length>0||toolRows.length>0||run.run.account_selection||run.run.handoff)&&<div className="chat-evidence chat-tool-group">
    {run.run.account_selection&&<div className="chat-routing">{run.run.account_selection.account_id||'Account identity unavailable'} · {String(run.run.account_selection.reason||'').replaceAll('_',' ')}</div>}
    {run.run.handoff&&<details className="chat-evidence"><summary>Transferred context{run.run.context_omitted_chars?' · '+run.run.context_omitted_chars+' characters omitted':''}</summary><pre>{stringify(run.run.handoff_context||run.run.prompt||'Context record unavailable')}</pre></details>}
    {evidence.map(e=><details className="chat-evidence" key={e.seq}><summary>{e.event.replaceAll('_',' ')}{['approval','question'].includes(e.event)?' · no longer pending':''}{e.data?.name?' · '+e.data.name:''}</summary><pre>{stringify(e.data)}</pre></details>)}
    {toolRows.length>0&&<details className="chat-evidence" open={wb.preferences.toolOutput==='expanded'}><summary>{toolCount} {toolCount===1?'tool call':'tool calls'}{active?' · working':''}</summary><div>{toolRows.map((row,i)=><details className="chat-tool-item" key={row.call?.seq||row.results[0].seq}><summary>{row.call?.data?.name||'Tool result'}{row.results.some(r=>r.data?.is_error||r.data?.status==='failed')?' · failed':''}</summary>{row.call&&<details><summary>Input</summary><pre>{stringify(row.call.data)}</pre></details>}{row.results.map(result=><details key={result.seq}><summary>Result</summary><pre>{stringify(result.data)}</pre></details>)}</details>)}</div></details>}
    </div>}
    <CollapseActivity/></details>}
    {pending.map(answer)}
    {stepsShown&&thinking==='collapsed'&&liveThinking&&liveThinking.length<=NOTE?line?.label!=='Thinking'&&<StepNote text={liveThinking}/>:liveThinking&&thinking!=='hidden'&&<blockquote className="chat-reasoning"><div className="chat-role">Orchestrator progress</div>{foldThinking(<Markdown text={liveThinking} host_id={run.run.host_id||state.host_id} cwd={run.run.cwd||state.cwd} chat_key={run.run.key||nativeKey}/>,true,firstLine(liveThinking.split('\n\n').at(-1)||liveThinking,100))}</blockquote>}
    {view.answer&&(segments?segments.slice(firstText).map((part,i)=>'text' in part?<article className="chat-turn is-assistant" key={'live'+i}><div className="chat-role">{active?'Live output':run.run.provider||'Assistant'}</div><Markdown searchQuery={search||resource.meta?.searchQuery} text={part.text} host_id={run.run.host_id||state.host_id} cwd={run.run.cwd||state.cwd} chat_key={run.run.key||nativeKey}/>{actions(part.text,'assistant')}</article>:sentPrompt(submitted[part.prompt])):<article className="chat-turn is-assistant"><div className="chat-role">{active?'Live output':run.run.provider||'Assistant'}</div><Markdown searchQuery={search||resource.meta?.searchQuery} text={view.answer} host_id={run.run.host_id||state.host_id} cwd={run.run.cwd||state.cwd} chat_key={run.run.key||nativeKey}/>{actions(view.answer,'assistant')}</article>)}
    {run.events.some(e=>e.event==='compacted')&&<p className="chat-runtime-note">{autoCompact?`Context compacted automatically at ${Math.round(Number(autoCompact.data?.threshold??0.5)*100)}%`:'Context compacted by the native provider.'}</p>}
    {run.run.recovery_blocked&&<p className="chat-error">A previous provider process has not been confirmed stopped. <button disabled={!!controlBusy} onClick={()=>control('reconcile')}>Recheck process exit</button></p>}
    {run.error&&<p className="chat-error">Connection interrupted: {run.error}. The run remains on its host. <button onClick={()=>void refreshRun(state.runId).catch(()=>{})}>Reconnect</button></p>}
    {run.run.failure&&<RecoveryCard run={run.run} accounts={wb.accounts} onAccounts={()=>void wb.refresh()} onRun={(next:any,events:any[])=>{ingestRun(next,events);conversations.patch(id,{runId:next.id,...(next.account_id?{account:next.account_id,nativeAccount:next.account_id,selectedAccount:next.account_id}:{}),nativeKey:next.key||nativeKey,nativeProvider:next.provider||state.provider,provider:next.provider||state.provider});void wb.refresh()}}/>}
    {run.run.error&&(!run.run.failure||run.run.failure.kind==='other')&&<div className="chat-error"><p>{nativeRunError(run.run.error)}</p>{nativeRunError(run.run.error)!==stringify(run.run.error)&&<details><summary>Provider error</summary><pre>{stringify(run.run.error)}</pre></details>}{terminal(run.run.status)&&run.run.message&&run.run.operation!=='compact'&&<button onClick={()=>{const current=conversations.get(id);patch({text:run.run.message,attachments:run.run.attachment_records||[],...(current.text&&current.text!==run.run.message?{conflicts:[...current.conflicts,{text:current.text,attachments:current.attachments,at:Date.now()}]}:{})});input.current?.focus()}}>Recover submitted message</button>}</div>}
   </div>}
   {decisions.length>0&&<section className="chat-open-decisions" aria-label="Open decisions"><div className="chat-role">Open decisions</div><ul>{decisions.map(d=><li key={d.seq}><button type="button" title="Reply about this decision" onClick={()=>quoteDecision(d)}>{decisionLine(d)}</button></li>)}</ul></section>}
   {/* Run status and delivery notices end the transcript, so they scroll away with it. */}
   {stepped&&Boolean(live?.plan?.length)&&<PlanCard plan={live!.plan!} working={working||waitingForYou||line?.background===true||claudeRun&&!/^(Failed|Stopped|Remote Control connected)$/.test(phase)}/>}
   {(state.runId||line||live?.waiting)&&<ActivitySummary phase={statusLabel} detail={line?.detail} active={statusActive} elapsed={line&&!line.ended||newerWork||!active&&live?.waiting?undefined:summary.elapsed} startedAt={line&&!line.ended?line.since:newerWork||!active&&live?.waiting?undefined:summary.startedAt}/>}
   {Boolean(live?.background?.length)&&<BackgroundList rows={live!.background!}/>}
   {outputs.length>0&&<details className="chat-outputs"><summary>{outputs.length} {outputs.length===1?'output':'outputs'}</summary><div>{outputs.map(file=><div className="chat-output-row" key={file.path}><span title={file.path}>{file.title||file.path?.split('/').at(-1)}</span><button onClick={()=>wb.open(file)}>Open preview</button><button onClick={()=>wb.open({...file,mode:'diff',meta:{...file.meta,run_id:state.runId}},'right')}>View changes</button></div>)}</div></details>}
   {queued.map(item=><article className="chat-turn is-user is-queued" key={item.id}><div className="chat-message-body"><div className="chat-role">You</div><small role="status">{queueLabel(item,queue?.held,run.run.phase)}{item.state!=='sending'&&<> · <button type="button" className="chat-link-button" disabled={item.state!=='queued'} onClick={()=>void queueItem(queue?.held?'deliver':'steer',item)}>{queue?.held?'Deliver now':'Steer now'}</button> · <button type="button" className="chat-link-button" disabled={!['queued','failed'].includes(item.state)||Boolean(state.text.trim())} title={state.text.trim()?'Send or clear the current draft first':undefined} onClick={()=>editItem(item)}>Edit</button> · <button type="button" className="chat-link-button" disabled={!['queued','failed'].includes(item.state)} onClick={()=>void queueItem('cancel',item)}>Cancel</button></>}</small><Markdown text={item.text} host_id={state.host_id} cwd={state.cwd}/></div></article>)}
   {steerError&&<p className="chat-error" role="alert">{state.error}</p>}
  </div></div>
  <div className={'chat-composer-area'+(folded?' is-folded':'')} ref={composerArea} onFocus={()=>setFolded(false)}>
   {state.storageError&&<p className="chat-error" role="alert">{state.storageError}</p>}
   {metadata.is_child&&metadata.native_resumable!==true&&<p className="chat-runtime-note">This transcript continues in a new linked session.</p>}
   {state.remotePending&&!busy&&<p className="chat-error" role="status">A Remote Control message is awaiting confirmation. {remoteIdle&&state.runId===state.remotePending.runId&&<button type="button" onClick={()=>void sendRemote(state.remotePending!.text,true)}>Retry original message</button>} <button type="button" onClick={async()=>{setBusy(true);try{await recoverRemotePending(conversations,id,persistDraft);patch({error:''})}catch(e){patch({error:message(e)})}finally{setBusy(false)}}}>Save as recovered draft</button></p>}
   {state.conflicts.length>0&&<details className="chat-conflicts"><summary>Saved drafts to recover</summary>{state.conflicts.map((c,i)=><div key={i}><pre>{c.text}</pre>{c.source&&<p>{c.source}</p>}<span>{c.attachments.length} attachments</span><button onClick={()=>{const current=conversations.get(id);patch({text:c.text,attachments:c.attachments,conflicts:[...current.conflicts.filter((_,j)=>j!==i),{text:current.text,attachments:current.attachments,at:Date.now()}]})}}>Restore this copy</button><IconButton label="Copy recovered draft" onClick={()=>navigator.clipboard.writeText(c.text).catch(()=>wb.notify('Clipboard unavailable'))}><Copy size={14}/></IconButton></div>)}</details>}
   {state.error&&!steerError&&<p className="chat-error" role="alert">{nativeRunError(state.error)}{state.pending&&<button disabled={busy||active} onClick={()=>void send()}>{/busy in (?:its original client|another Claude process)|Native session activity is ambiguous|Claude is using this chat/i.test(state.error)?'Check and send again':'Retry same request'}</button>}</p>}
   {folded&&<button type="button" className="chat-composer-folded" onFocus={e=>e.stopPropagation()} onClick={()=>{setFolded(false);input.current?.focus()}}>Write a message{state.text.trim()||state.attachments.length?' · Draft':''}</button>}
   <div className="chat-composer">
    {state.attachments.length>0&&<div className="chat-attachments">{state.attachments.map(a=><div className="chat-attachment" key={a.id}>{a.mime?.startsWith('image/')&&<ResourceImage src={query('/api/attachment',{id:a.id})} alt=""/>}<span>{a.name}<small>{Math.ceil(a.size/1024)} KB</small></span><IconButton label={'Remove '+a.name} onClick={()=>patch({attachments:conversations.get(id).attachments.filter(f=>f.id!==a.id)})}><X size={13}/></IconButton></div>)}</div>}
    <div className="chat-draft-wrap">{slashOpen&&<SlashPicker id={slashId} items={slashItems} index={slashIndex} onChoose={chooseCommand}/>}<ComposerMirror text={state.text} input={input}/><textarea aria-autocomplete="list" aria-controls={slashOpen?slashId:undefined} aria-expanded={slashOpen} aria-activedescendant={slashOpen&&slashItems[slashIndex]?slashId+'-'+slashIndex:undefined} ref={input} className="chat-draft" rows={2} aria-label="Message" placeholder={active?'Write a follow-up…':'Message your agent…'} value={state.text} onChange={e=>{setSlashDismissed(false);patch({text:e.target.value})}} onCompositionStart={()=>{composing.current=true}} onCompositionEnd={()=>{composing.current=false;compositionEnded.current=performance.now()}} onKeyDown={e=>{if(!composing.current&&!e.nativeEvent.isComposing&&slashOpen){if(e.key==='Escape'){e.preventDefault();setSlashDismissed(true);return}if(slashItems.length&&['ArrowDown','ArrowUp','Tab','Enter'].includes(e.key)&&!e.shiftKey){e.preventDefault();if(e.key==='ArrowDown'||e.key==='ArrowUp')setSlashIndex(i=>(i+(e.key==='ArrowDown'?1:-1)+slashItems.length)%slashItems.length);else chooseCommand(slashItems[Math.min(slashIndex,slashItems.length-1)]);return}}if(!composing.current&&!slashOpen&&(globalThis as any).LibraryComposerMarkdown.handleKey(e.nativeEvent,e.currentTarget,performance.now()-compositionEnded.current<=100))return;if(!composing.current&&shouldSubmitOnEnter({key:e.key,shiftKey:e.shiftKey,isComposing:e.nativeEvent.isComposing,keyCode:e.nativeEvent.keyCode},compositionEnded.current,performance.now())&&(wb.preferences.sendKey!=='mod'||e.metaKey||e.ctrlKey)){e.preventDefault();if(useQueue&&wb.preferences.sendKey!=='mod'&&(e.metaKey||e.ctrlKey))void(steerFirst?enqueue():steer());else void submitDraft()}}} onPaste={e=>{const files=Array.from(e.clipboardData.files);if(files.some(f=>f.type.startsWith('image/'))){e.preventDefault();void upload(files)}}}/></div>
    <div className="chat-composer-bar chat-picker-anchor"><input type="file" multiple hidden ref={fileInput} onChange={e=>{void upload(Array.from(e.target.files||[]));e.target.value=''}}/><IconButton label={state.host_id==='mac'?'Attach files':'Attachments unavailable on remote hosts'} disabled={uploading||state.host_id!=='mac'} onClick={()=>{if(fileInput.current){fileInput.current.value='';fileInput.current.click()}}}><Paperclip size={17}/></IconButton>
    {!placeChosen&&placeHosts.length>1&&<div className="chat-place" role="radiogroup" aria-label="Where the agent runs">{placeHosts.map((h:any)=><button type="button" role="radio" key={h.id} aria-checked={state.host_id===h.id} disabled={busy} onClick={()=>chooseHost(h.id)}>{h.label||h.id}</button>)}</div>}
    <details className="chat-settings" onToggle={e=>setModelSettingsOpen(e.currentTarget.open)}><summary title={pickerLabel} aria-label={'Model and workspace settings: '+pickerLabel}><span>{pickerLabel}</span><ChevronDown size={12}/></summary><div className="chat-settings-panel chat-picker-panel">
     <div role="group" aria-label="Model settings" className="chat-picker-group">
     <label>Agent<select disabled={remoteMode} title={remoteMode?'Disconnect Remote Control to change this setting':undefined} value={state.provider} onChange={e=>{patch({provider:e.target.value,model:'',effort:'',account:'',nativeAccount:'',selectedAccount:'',executionOverrides:{...state.executionOverrides,provider:true,model:false,effort:false,account:false}});setHandoff(false)}}><option value="claude">Claude Code</option><option value="codex">Codex</option></select></label>
     <label>Model<select title={remoteMode?'Disconnect Remote Control to change this setting':selectedModelName} disabled={remoteMode} value={state.model} onChange={e=>{const next=modelOptions.find((m:any)=>m.id===e.target.value);localStorage.setItem('library.last-model.'+state.provider,JSON.stringify(e.target.value));const choices=effortChoices(next?.efforts??providerEfforts);const keep=state.executionOverrides?.effort&&choices.some(choice=>choice.id===state.effort);patch({model:e.target.value,effort:keep?state.effort:choices.find(choice=>choice.id===next?.default_effort)?.id||''})}}>{remoteCatalog?<option value="">{remoteDefaultName}</option>:!state.model&&<option value="" disabled>Loading model…</option>}{state.model&&!modelOptions.some((m:any)=>m.id===state.model)&&<option value={state.model}>{modelDisplay(state.model,wb.data?.compose_options?.[state.provider]?.models||[])}</option>}{modelOptions.filter((m:any)=>m.id).map((m:any)=><option value={m.id} key={m.id}>{m.label}</option>)}</select></label>
     <EffortPicker choices={efforts} value={state.effort} disabled={remoteMode} onChange={effort=>patch({effort})}/>
     <label>Account<select title={remoteMode?'Disconnect Remote Control to change this setting':state.account?accountName(accounts.find((a:any)=>a.id===state.account)||{id:state.account}):undefined} disabled={remoteMode} value={state.account} onChange={e=>{const chosen=accounts.find((a:any)=>a.id===e.target.value);setSignInNote('');if(chosen?.logged_in===false&&!remoteCatalog){setSignedOutPick(chosen.id);return;}setSignedOutPick('');patch({account:e.target.value});}}><option value="">{localPicker?autoText(localPicker,state.provider):'Auto'+(accounts.some((a:any)=>a.id===state.selectedAccount)?' · '+accountName(accounts.find((a:any)=>a.id===state.selectedAccount)):' (within this provider and model)')}</option>{!willHandoff&&binding&&!accounts.some((a:any)=>a.id===binding)&&<option value={binding}>{binding} · bound</option>}{accounts.map((a:any)=><option key={a.id} value={a.id}>{accountName(a)}{a.logged_in===false?' · signed out':''}</option>)}</select></label>
     {!remoteCatalog&&signedOutPick&&accounts.some((a:any)=>a.id===signedOutPick)&&<div className="chat-account-signedout" role="status"><span>{accountName(accounts.find((a:any)=>a.id===signedOutPick))} is signed out.</span> <button type="button" className="text-button" onClick={()=>{void api('/api/accounts/login',{id:signedOutPick,open_browser:true}).then(()=>setSignInNote('Sign-in opened in your browser.')).catch((e:any)=>setSignInNote(e.message||'Could not start sign-in.'))}}>Sign in again</button>{signInNote&&<small> {signInNote}</small>}</div>}
     {state.provider==='claude'&&<RemoteControlRow remote={shownRemote} account={identityLabel(remoteMode?run.run.remote_identity:nativeRemote?.identity,[...(checkedHost?.accounts||[]),...wb.accounts])} native={!remoteMode&&!!nativeRemote} afterReply={Boolean(state.remoteAfterReply)} disabled={busy||!!controlBusy} onToggle={()=>void toggleRemote()} onOpen={url=>wb.open({kind:'url',url,title:'Claude Remote Control'},'default-browser')}/>}
     </div>
     <div role="group" aria-label="Workspace settings" className="chat-picker-group">
     <label>Location<select title={remoteMode?'Disconnect Remote Control to change this setting':selectedHost?.label||selectedHost?.name} disabled={remoteMode||busy} value={state.host_id} onChange={e=>chooseHost(e.target.value)}>{(wb.hosts.length?wb.hosts:[{id:'mac',name:'This Mac'}]).map((h:any)=><option key={h.id||h.host_id} value={h.id||h.host_id}>{h.label||h.name||h.id}</option>)}</select></label>
     <div className="chat-folder chat-picker-folder"><span>Folder</span><FolderField hostId={state.host_id} value={state.cwd} recent={selectedHost?.workspaces||[]} disabled={remoteMode} picking={picking} onChange={cwd=>patch({cwd})} onPick={state.host_id==='mac'?()=>void pickFolder():undefined}/></div>
     </div>
     
     {!remoteCatalog&&modelNotice&&<p role="status">{modelNotice}</p>}{remoteCatalog&&remoteModels.notice&&<p role="status">{remoteModels.notice}{remoteModels.notice!=='Loading models…'&&modelContext.account_id&&<> <button type="button" className="chat-link-button" onClick={()=>setCatalogRetry(value=>value+1)}>Retry models</button></>}</p>}
     {settingsNotice&&!/resolved on its host at launch/.test(settingsNotice)&&<p role="status">{settingsNotice}</p>}
     
     {willHandoff&&<p>Changing the provider, account, location or folder starts an explicit linked handoff. Review the context before sending.</p>}
     {nativeKey&&capability.compact===true&&<button className="chat-menu-action" disabled={(active&&!remoteIdle)||busy||willHandoff||!!state.pending} onClick={()=>void send('compact')}>Compact native context</button>}
     {!caps&&<p>Runtime capabilities are unavailable. Native controls remain disabled.</p>}
    </div></details>
    {remoteCatalog&&!embedded&&<PlaceProblem key={state.host_id} hostId={state.host_id} hostName={hostName} phase={remoteProbe?.phase||'checking'} accounts={checkedHost?.accounts||[]} onChecked={()=>{void probeExecutionHost(state.host_id).catch(()=>{});setCatalogRetry(value=>value+1)}} onFix={()=>wb.open({kind:'settings',title:'Accounts',meta:{settingsTab:'Accounts'}},'tab')}/>}
    <span className="chat-composer-status" role="status">{uploading?'Adding files…':busy?'Submitting…':run.run.operation==='compact'&&active?'Waiting for compacted evidence…':''}</span>
    {active&&!remoteIdle&&runtimeCapability.interrupt===true&&<button type="button" className="chat-stop" aria-label="Stop agent" title="Interrupt the current turn" disabled={!!controlBusy} onClick={()=>control('interrupt')}><Square size={12} fill="currentColor"/>Stop</button>}
    {useQueue&&<button type="button" className="chat-steer" title={steerFirst?'Queue for after this turn':'Deliver to the running agent now'} disabled={busy||uploading||(!state.text.trim()&&!state.attachments.length)} onClick={()=>void(steerFirst?enqueue():steer())}>{steerFirst?'Queue':'Steer'}</button>}
    <button className="chat-send" title={useQueue&&!steerFirst?'Queue message':active?'Send to the running agent':'Send message'} aria-label={useQueue&&!steerFirst?'Queue message':active&&!remoteIdle?'Send to the running agent':'Send message'} disabled={busy||uploading||(!state.text.trim()&&!state.attachments.length&&!(state.pending&&!active))} onClick={()=>void submitDraft()}><ArrowUp size={18}/></button></div>
   </div>
   {resumeLine&&<p className="chat-resume-cost" title={resumeLine.title}>{resumeLine.text}</p>}
   {handoff&&<div className="chat-handoff"><p>Start a linked {state.provider==='claude'?'Claude Code':'Codex'} session in {state.cwd} on {state.host_id}? The source conversation is retained. The broker transfers saved history and recorded tool evidence, including ancestors, with a 180,000 character cap.</p><details><summary>Visible saved history to share</summary><pre>{turns.map((t:any)=>`[${t.role}]\n${t.text}`).join('\n\n')}</pre><p>The exact transferred context and omissions are recorded on the resulting run.</p></details><div><button onClick={()=>void send('message',true)}>Continue with linked handoff</button><button onClick={()=>setHandoff(false)}>Cancel</button></div></div>}
  </div>
 </SessionWorkLayout>
 </section>;
}
export default Conversation;
