import {DismissibleError} from './ui/DismissibleError';
import {GroupPicker} from './layout/GroupPicker';
import {TabGroupEditor,tabGroupKeyboardMenu} from './layout/TabGroupEditor';
import {MenuFlyout,OrderedMenu,type MenuItem} from './ui/OrderedMenu';
import React,{useState,useRef,useEffect,useCallback,createContext,useContext} from 'react';
import {ignoresChatFileDrop} from './open/chatFileDrag';
import {DockviewReact,type DockviewApi,type IDockviewPanel,type IDockviewPanelProps,type IDockviewPanelHeaderProps,type IDockviewHeaderActionsProps,type ITabGroup} from 'dockview-react';
import {PanelRight,Plus,History,Rows2,Maximize2,Minimize2,MoreHorizontal,X,MessageSquare,FileText,Settings2,ArrowUpRight,Check,Search,Monitor,Copy,Folder} from 'lucide-react';
import {api,ApiError,getState,pollWhileVisible} from './api/client';
import {chimeForAttention,soundEnabled} from './state/approvalSound';
import {useWorkbench,WorkbenchContext} from './state/context';
import {utilityPlacement,type Resource,type Destination,type LinkHow,type Preferences} from './state/types';
import {resourceId,encodeResource,decodeResource,chatResourceForKey} from './open/links';
import {copySessionReference} from './chat/sessionReference';
import {providerLabel,isRootChat,historyChats,rowStatus,cutTitle} from './navigation/chats';
import {StatusMark} from './ui/StatusMark';
import {NotificationHost,type StatusPopup} from './notifications/PopupStack';
import {NotificationsPage,NotificationsPanel,NotificationsHistory} from './notifications/NotificationsPage';
import {loadSavedChats,saveChats} from './state/savedChats';
import {startFeed,setPanel,usePanel} from './notifications/feed';
import {Sidebar,IconButton,relativeDate} from './navigation/Sidebar';
import {Settings} from './navigation/Settings';
import {Conversation} from './chat/Conversation';
import {ProjectMap} from './projectMap/ProjectMap';
import {ActivityRail} from './navigation/ActivityRail';
import {FloatingCommandCenter} from './navigation/FloatingCommandCenter';
import {Projects} from './navigation/Projects';
import {Recent} from './navigation/Recent';
import {FileViewer} from './viewers/FileViewer';
import {FilesTab} from './navigation/FileTree';
import {followMove,deletedBy} from './navigation/fileMoves';
import {reuseSnapshot,peerRoster} from './state/pollingSnapshots';
import {documentKey,snapshot,resolveFile,acceptTransferredDraft,useFileDocument,moveDocument} from './viewers/documents';
import {sameFile} from './viewers/helpers';
import {windowIdentity,viewIdentity,filePreviewGroup,fileTargetPane,createPaneNavigation,createWindowTransfers,createNarrowPaneController,dropWorkspaceResource,findOpenChat,conversationTransferSnapshot,acceptTransferredConversation} from './state/workspace';
import {conversationIdentity,conversations} from './state/conversations';
import {utilityKinds,utilityWindow,useUtilityWindows} from './open/utilityWindows';
import './open/utilityPopup.css';
import {isPlainNewChat,unusedNewChat} from './open/newChat';
import {arrangeByRequest,paneBudget} from './state/customArrangement';
import {arrangeWorkspaceTabs,moveTabGroupToWorkspaceEdge} from './state/tabGrouping';
import {useChatActivity,markChatViewed,useSeenReporter} from './state/activity';
import {terminal} from './state/runs';
import {AgentOverview} from './chat/Overview';
import {SessionsView} from './navigation/Sessions';
import 'dockview-react/dist/styles/dockview.css';
import {PathContextMenu} from './open/PathContextMenu';
import './theme.css';
import './docking.css';

const groupColors = [
 ['blue','#8ab4f8'], ['green','#81c995'], ['purple','#c58af9'], ['orange','#fcad70'],
 ['pink','#f28bcb'], ['cyan','#78d9ec'], ['red','#f28b82'], ['yellow','#fdd663'], ['grey','#bdc1c6'],
].map(([id,value])=>({id,value,label:id[0].toUpperCase()+id.slice(1)}));

const ShellContext=createContext<any>(null);
const defaultPreferences:Preferences={theme:'system',fontSize:14,lineHeight:1.65,readingWidth:780,openDefault:'right',maxAutoPanes:3,filesTabWorkspace:'ask',defaultProvider:'ask',defaultModels:{},thinking:'collapsed',toolOutput:'folded',composerMax:null,foldComposer:true,sendKey:'enter',whileWorking:'queue',openAtLatest:true,tabGroups:'manual',groupFiles:false,confirmMoves:'some',showHidden:false,liveRefresh:15};
const load=(key:string,fallback:any)=>{try{return JSON.parse(localStorage.getItem(key)||'null')??fallback;}catch{return fallback;}};
type SavedGroup={id:string,label:string,color?:string,activeId?:string,componentParams?:Record<string,unknown>,tabs:{id?:string,title:string,resource:Resource,params?:IDockviewPanel['params']}[]};
type LiveGroup={pane:IDockviewPanel['group'],group:ITabGroup};
const tabGroupId=(group:ITabGroup)=>typeof group.componentParams?.libraryGroupId==='string'?group.componentParams.libraryGroupId:group.id;
function initializeGroupId(group:ITabGroup){
 if(typeof group.componentParams?.libraryGroupId!=='string')group.setComponentParams({...group.componentParams,libraryGroupId:crypto.randomUUID()});
}
function findOpenFile(panels:any[],resource:Resource){
 if(resource.kind!=='file')return;
 return panels.find(panel=>{
  const other=panel.params.resource;
  if(other.kind!=='file')return false;
  const id=documentKey(other);
  const known=snapshot(id).file||(panel.params.resolvedFor===id&&panel.params.resolvedFile);
  return sameFile(other,resource)||Boolean(known&&sameFile(known,resource));
 });
}
function UtilityPage({resource,visible}:{resource:Resource;visible:boolean}){
 const {data,runs,open,refresh,notify}=useContext(WorkbenchContext);
 const {groupChoices}=useContext(ShellContext);
 return resource.kind==='settings'?<Settings initialTab={resource.meta?.settingsTab}/>:resource.kind==='notifications'?(resource.mode==='history'||!resource.mode&&resource.title==='History'?<NotificationsHistory/>:<NotificationsPage visible={visible}/>):resource.kind==='recent'?<Recent data={data} open={open} tabGroups={groupChoices}/>:<Projects data={data} runs={runs} open={open} refresh={refresh} notify={notify}/>;
}
function UtilityPopup({resource,dismiss}:{resource:Resource;dismiss:()=>void}){
 const ref=useRef<HTMLDialogElement>(null);
 useEffect(()=>{
  const dialog=ref.current!;
  dialog.showModal();
  return ()=>dialog.close();
 },[]);
 const close=()=>{ref.current?.close();dismiss();};
 return <dialog ref={ref} className="utility-popup" aria-label={resource.title||resource.kind}
  onCancel={event=>{event.preventDefault();close();}}
  onClick={event=>{if(event.target===event.currentTarget)close();}}>
  <div className="utility-popup-content">
   <button type="button" className="utility-popup-close" aria-label="Close pop-up" onClick={close}><X size={18}/></button>
   <div className="utility-popup-page">
    <ErrorBoundary key={resourceId(resource)}><UtilityPage resource={resource} visible/></ErrorBoundary>
   </div>
  </div>
 </dialog>;
}
function Panel({params,api:panelApi,containerApi}:IDockviewPanelProps){const [visible,setVisible]=useState(panelApi.isVisible);useEffect(()=>{setVisible(panelApi.isVisible);const listener=panelApi.onDidVisibilityChange(e=>setVisible(e.isVisible));return()=>listener.dispose();},[panelApi]);const {open}=useContext(WorkbenchContext);const {menu}=useContext(ShellContext);const resource={...params.resource,meta:{...params.resource.meta,viewId:panelApi.id,groupId:panelApi.group.id,panelVisible:visible}} as Resource;if(resource.kind==='file')return <ErrorBoundary key={panelApi.id}><FileViewer resource={resource} onNavigate={target=>{
 const existing=findOpenFile(containerApi.panels,target);
 if(existing&&existing.id!==panelApi.id){open(target,'tab');return;}
 panelApi.updateParameters({...params,resource:target});
 panelApi.setTitle(target.title||target.path?.split('/').at(-1)||'File');
 }}/></ErrorBoundary>;return <ErrorBoundary key={resourceId(resource)}>{resource.kind==='chat'?<Conversation resource={resource}/>:utilityKinds.has(resource.kind)?<UtilityPage resource={resource} visible={visible}/>:resource.kind==='project'?<ProjectMap resource={resource} panelApi={panelApi}/>:resource.kind==='overview'?<AgentOverview/>:resource.kind==='sessions'?<SessionsView/>:resource.kind==='url'?<WebPage resource={resource}/>:resource.kind==='files'?<FilesTab params={params} panelApi={panelApi} onContext={menu}/>:<Welcome/>}</ErrorBoundary>;}
function WebPage({resource}:{resource:Resource}){return <div className="workspace-web-page"><div className="workspace-web-address"><span title="Some sites block embedded views. Open externally if the page does not load.">{resource.url}</span><small>Page blank? This site may require an external browser.</small><button onClick={()=>window.open(resource.url,'_blank','noopener,noreferrer')}>Open externally</button></div><iframe title={resource.title||resource.url} src={resource.url} sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads" referrerPolicy="no-referrer"/></div>;}
// Reports the chats in front of her (the active tab of each pane) as seen, only while this window is visible and focused.
function SeenReporter({dock,active,groups}:{dock:any;active:any;groups:number}){useSeenReporter(()=>(dock.current?.groups||[]).map((g:any)=>g.activePanel?.params?.resource).filter((r:any)=>r?.kind==='chat').map((r:any)=>r.key||conversations.peek(conversationIdentity(r))?.nativeKey).filter(Boolean),[active,groups]);return null;}
function Tab(props:IDockviewPanelHeaderProps){const wb=useContext(WorkbenchContext);const {menu}=useContext(ShellContext);const r=props.params.resource as Resource;const documentState=useFileDocument(r),activity=useChatActivity(r);useEffect(()=>{if(r.kind==='file'&&documentState.dirty&&props.params.preview)props.api.updateParameters({...props.params,preview:false});},[documentState.dirty,props.params.preview]);const [title,setTitle]=useState(props.api.title);useEffect(()=>props.api.onDidTitleChange(e=>setTitle(e.title)).dispose,[props.api]);
 // Keep the resolved address with the saved tab so lazy restoration can focus an exact-file link.
 useEffect(()=>{
  const file=documentState.file;
  if(r.kind!=='file'||!file)return;
  const resolvedFor=documentKey(r),{path,root_id,host_id,file_id,relative_path}=file;
  const resolvedFile={path,root_id,host_id,file_id,relative_path};
  if(props.params.resolvedFor!==resolvedFor||JSON.stringify(props.params.resolvedFile)!==JSON.stringify(resolvedFile))
   props.api.updateParameters({...props.params,resolvedFor,resolvedFile});
 },[documentState.file,r.path,r.file_id,r.host_id,r.root_id]);
 const nativeKey=r.kind==='chat'?r.key||conversations.peek(conversationIdentity(r))?.nativeKey:'',listed=nativeKey?(wb.data?.chats||[]).find((c:any)=>c.key===nativeKey):null,fullTitle=listed?.title||title||(r.kind==='chat'?'New chat':''),shownTitle=r.kind==='chat'?cutTitle(fullTitle):title,status=rowStatus(activity.live,activity.unread,{...activity,failed:activity.failed||activity.recovery});
 // The chat's title from the state (the field the sidebar row shows) is the panel's title too, so pane lists follow a rename.
 useEffect(()=>{if(listed?.title&&listed.title!==props.api.title){
  props.api.setTitle(listed.title);
  if(props.api.isActive)document.title=listed.title+' · Library';
 }},[listed?.title]);
 return <div data-panel-id={props.api.id} className={'workbench-tab '+(props.params.preview?'preview ':'')+(status==='working'?'is-running ':'')} onContextMenu={e=>menu(e,r,props.api.id)} onDoubleClick={()=>props.api.updateParameters({...props.params,preview:false})} title={r.path||fullTitle}>{r.kind==='chat'?<StatusMark status={status} compact/>:<span className="tab-symbol">{r.kind==='settings'?<Settings2 size={14}/>:r.kind==='files'?<Folder size={14}/>:<FileText size={14}/>}</span>}<span className="tab-title">{shownTitle}</span>{r.kind==='file'&&documentState.dirty&&<span title="Unsaved changes" aria-label="Unsaved changes" style={{width:5,height:5,background:'currentColor',borderRadius:'var(--radius)',flexShrink:0}}/>}<button title="Close tab" aria-label={'Close '+fullTitle} onClick={e=>{e.preventDefault();e.stopPropagation();const row=e.currentTarget.closest('.dv-tabs-overflow-container .dv-tab');props.api.close();row?.remove();}}><X size={13}/></button></div>;}
// Tab titles and pane controls settle after Dockview restores the layout.
function useVisibleTabLabel(group:IDockviewHeaderActionsProps['group'],panelId?:string){
 useEffect(()=>{
  const strip=group.element.querySelector<HTMLElement>('.dv-tabs-container');
  if(!strip||!panelId)return;
  let frame=0;
  const reveal=()=>{
   cancelAnimationFrame(frame);
   frame=requestAnimationFrame(()=>{
    const tab=strip.querySelector<HTMLElement>(':scope > .dv-active-tab');
    if(!tab?.offsetWidth||!strip.clientWidth)return;
    const bounds=tab.getBoundingClientRect(),viewport=strip.getBoundingClientRect();
    if(bounds.left<viewport.left)strip.scrollLeft+=bounds.left-viewport.left;
    else if(bounds.right>viewport.right)strip.scrollLeft+=bounds.right-viewport.right;
   });
  };
  const sizes=new ResizeObserver(reveal);
  sizes.observe(strip);
  for(const tab of strip.children)sizes.observe(tab);
  return()=>{sizes.disconnect();cancelAnimationFrame(frame)};
 },[group,panelId]);
}
function GroupActions({containerApi,group,activePanel}:IDockviewHeaderActionsProps){const shell=useContext(ShellContext),corner=useCorner(group,containerApi,'right',[]);
 const [maximized,setMaximized]=useState(group.api.isMaximized());
 useEffect(()=>{const event=containerApi.onDidMaximizedGroupChange(e=>setMaximized(e.group.id===group.id&&e.isMaximized));return ()=>event.dispose()},[containerApi,group]);
 useVisibleTabLabel(group,activePanel?.id);
 return <div className="group-actions">
  <IconButton label="New chat" onClick={()=>shell.newChat(group.id,'tab',undefined,undefined,true)}><Plus size={16}/></IconButton>
  {maximized&&<IconButton label="Restore pane layout" onClick={()=>containerApi.exitMaximizedGroup()}><Minimize2 size={15}/></IconButton>}
  <IconButton label="Pane options" aria-haspopup="menu" onClick={e=>shell.menu(e,activePanel?.params?.resource,activePanel?.id,undefined,true)}><MoreHorizontal size={16}/></IconButton>
  <IconButton label="Close pane" onClick={()=>[...group.panels].forEach(panel=>panel.api.close())}><X size={15}/></IconButton>
  {corner&&<SecondaryToggle/>}
 </div>;
}
// True while this pane's tab bar touches the workspace's top-left (or top-right) corner.
function useCorner(group:any,containerApi:any,side:'left'|'right',deps:any[]){const [corner,setCorner]=useState(false);
 useEffect(()=>{const check=()=>{const canvas=group.element.closest('.workbench-canvas');if(!canvas)return;const a=group.element.getBoundingClientRect(),b=canvas.getBoundingClientRect();setCorner(a.width>0&&Math.abs(a[side]-b[side])<2&&Math.abs(a.top-b.top)<2);};check();const d=containerApi.onDidLayoutChange(check);addEventListener('resize',check);return()=>{d.dispose();removeEventListener('resize',check)};},[group,containerApi,...deps]);
 return corner;}
const shortcut=/Mac|iPhone|iPad/.test(navigator.platform)?'⌘L':'Ctrl+L';
// The secondary sidebar toggle, at the top right like VS Code's.
function SecondaryToggle({float}:{float?:boolean}){const open=usePanel();return <IconButton className={'icon-button secondary-toggle'+(float?' secondary-toggle-float':'')} label={(open?'Hide':'Show')+' secondary sidebar ('+shortcut+')'} aria-pressed={open} onClick={()=>setPanel(v=>!v)}><PanelRight size={16}/></IconButton>;}
function Welcome(){const {open}=useWorkbench();const {newChat,history,showGroups}=useContext(ShellContext);return <div className="welcome"><div className="welcome-symbol"><MessageSquare size={28} strokeWidth={1.4}/></div><h1>A place for your work.</h1><div className="welcome-actions"><button onClick={()=>newChat()}><Plus size={17}/>New chat</button><button onClick={()=>history()}><History size={17}/>Open a conversation</button><button onClick={()=>open({kind:'files',root_id:'all',title:'Workspace'},'tab')}><Folder size={17}/>Open workspace</button><button onClick={showGroups}>Tab groups</button></div></div>;}
class ErrorBoundary extends React.Component<any,{error:string}>{state={error:''};static getDerivedStateFromError(e:any){return {error:e.message};}render(){return this.state.error?<div className="viewer-error"><h2>This view could not load</h2><p>{this.state.error}</p><button onClick={()=>this.setState({error:''})}>Retry</button></div>:this.props.children;}}

export default function App(){
 useEffect(()=>{
  window.addEventListener('keydown',tabGroupKeyboardMenu,true);
  return ()=>window.removeEventListener('keydown',tabGroupKeyboardMenu,true);
 },[]);

 const [data,setData]=useState<any>(null),[accounts,setAccounts]=useState<any[]>([]),[hosts,setHosts]=useState<any[]>([]),[runs,setRuns]=useState<any[]>([]),[attention,setAttention]=useState<any[]>([]),[liveSessions,setLiveSessions]=useState<any[]>([]),[error,setError]=useState(''),[savedList,setSavedList]=useState<any>(null);
 useEffect(()=>{void loadSavedChats().then(setSavedList)},[]);useEffect(()=>saveChats(data),[data]);
 const [preferences,setPrefs]=useState<Preferences>(()=>(()=>{const p={...defaultPreferences,...load('workbench-preferences',{})};if(!p.interfaceScaleVersion){p.fontSize=14;p.interfaceScaleVersion=1;}else if(![12,13,14,16,18].includes(p.fontSize))p.fontSize=14;if(['preview','browser-tab','browser-window','browser-current','default-browser'].includes(p.openDefault))p.openDefault='tab';return p;})());
 useEffect(()=>{
  const update=(event:StorageEvent)=>{if(event.key==='workbench-preferences'&&event.newValue){
   try{const incoming=JSON.parse(event.newValue);setPrefs(current=>JSON.stringify(current)===event.newValue?current:{...defaultPreferences,...incoming});}catch{}
  }};
  window.addEventListener('storage',update);return()=>window.removeEventListener('storage',update);
 },[]);
 const [pendingNoticeAccounts,setPendingNoticeAccounts]=useState<any[]>([]);
 const accountsAt=useRef(0);
 const readAccounts=useCallback((value:any)=>{
  accountsAt.current=Date.now();
  setAccounts(previous=>reuseSnapshot(previous,value.accounts||[]));setPendingNoticeAccounts(previous=>reuseSnapshot(previous,value.pending_accounts||[]));
 },[]);
 const [sidebar,setSidebar]=useState(()=>load('workbench-sidebar-visible',true)),[mode,setMode]=useState(()=>load('workbench-sidebar-mode','chats')),[width,setWidth]=useState(()=>{const saved=Number(load('workbench-sidebar-width',0));return saved&&![270,272].includes(saved)?saved:320;});
 const [folderMention,setFolderMention]=useState<{id:string;host_id:string;path:string;label:string}|null>(null);
 useEffect(()=>{
  const reveal=(e:Event)=>{
   if(utilityWindow)return;
   setFolderMention({...((e as CustomEvent).detail)});
   setMode('files');setSidebar(true);
  };
  window.addEventListener('library-reveal-folder',reveal);
  return()=>window.removeEventListener('library-reveal-folder',reveal);
 },[utilityWindow]);
 const [toast,setToast]=useState<StatusPopup|null>(null),[menuState,setMenu]=useState<any>(null),[historyState,setHistory]=useState<any>(null),[historyQuery,setHistoryQuery]=useState(''),[active,setActive]=useState<any>(null),[groupCount,setGroupCount]=useState(1),[windows,setWindows]=useState<any[]>([]),[narrow,setNarrow]=useState(()=>matchMedia('(max-width:800px)').matches),[paneOptions,setPaneOptions]=useState<any[]>([]),[navRevision,setNavRevision]=useState(0);
 const [historyDragging,setHistoryDragging]=useState(false);
 const [historyProvider,setHistoryProvider]=useState(()=>load('workbench-history-provider',''));
 useEffect(()=>{localStorage.setItem('workbench-history-provider',JSON.stringify(historyProvider));},[historyProvider]);
 const dock=useRef<any>(null),closed=useRef<Resource[]>([]),channel=useRef<BroadcastChannel>(null),openRef=useRef<any>(null),dropReplaceRef=useRef<((r:Resource,e:any)=>boolean)|null>(null),latestData=useRef(data),attentionReply=useRef<any>(null),latestPrefs=useRef(preferences);latestPrefs.current=preferences;
 const [identity]=useState(()=>{
  const url=new URL(location.href),navigation=(performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming)?.type||'navigate';
  const requested=url.searchParams.get('window')||history.state?.libraryWindow;
  const value=windowIdentity(navigation,requested,()=>crypto.randomUUID());
  if(!requested&&!utilityWindow&&!url.hash)value.restoreId=load('workbench-last-window','main');
  url.searchParams.delete('window');
  history.replaceState({...history.state,libraryWindow:value.id},'',url);
  return value;
 });
 const windowId=useRef(identity.id),pendingWindows=useRef(new Map<string,{resource:Resource;panelId:string}>());
 const layoutKey=useRef('workbench-layout-'+identity.id);
 const nav=useRef(createPaneNavigation(load(layoutKey.current+'-history',{}))),walking=useRef(new Set<string>()),previewTargets=useRef<Record<string,string>>({}),transfers=useRef<ReturnType<typeof createWindowTransfers>>(null),narrowController=useRef<ReturnType<typeof createNarrowPaneController>>(null);
 const saveHistory=()=>{if(utilityWindow)return;try{localStorage.setItem(layoutKey.current+'-history',JSON.stringify(nav.current.serialize()))}catch{}setNavRevision(v=>v+1)};
 const syncPaneOptions=()=>setPaneOptions((dock.current?.groups||[]).map((g:any)=>({id:g.id,title:g.activePanel?.api.title||'Empty pane'})));
 useEffect(()=>{const media=matchMedia('(max-width:800px)'),update=()=>{setNarrow(media.matches);narrowController.current?.sync(media.matches)};update();media.addEventListener('change',update);return()=>media.removeEventListener('change',update)},[]);
 useEffect(()=>{const media=matchMedia('(max-width:640px)'),close=()=>{if(media.matches)setSidebar(!decodeResource(location.hash));};close();media.addEventListener('change',close);return()=>media.removeEventListener('change',close)},[]);
 latestData.current=data;
 useEffect(()=>{let stopped=false;const refreshLive=()=>api('/api/live').then(value=>{if(!stopped)setLiveSessions(previous=>reuseSnapshot(previous,value.sessions||[]))}).catch(()=>{});const stop=pollWhileVisible(refreshLive,15000);return()=>{stopped=true;stop()};},[]);
 const notify=useCallback((s:string)=>{setToast(prev=>({text:s,id:(prev?.id??0)+1}));},[]);
 const placeProblems=useRef(new Map<string,string>());
 const reportPlaceProblem=useCallback((hostId:string,message:string)=>{
  const problems=placeProblems.current;
  if(!message){
   if(problems.delete(hostId))setToast(prev=>prev?.hostId===hostId?null:prev);
   return;
  }
  if(problems.get(hostId)===message)return;
  problems.set(hostId,message);
  setToast(prev=>({text:message,id:(prev?.id??0)+1,hostId,action:{
   label:'Fix in Accounts',run:()=>openRef.current?.({kind:'settings',title:'Accounts',meta:{settingsTab:'Accounts'}},'tab')
  }}));
 },[]);
 useEffect(()=>{const media=matchMedia('(prefers-color-scheme: dark)'),changed=()=>setPrefs(p=>p.theme==='system'?{...p}:p);media.addEventListener('change',changed);return()=>media.removeEventListener('change',changed);},[]);
 const runsRevision=useRef<any>(undefined),runsLoadedAt=useRef(0);
 const refresh=useCallback(async()=>{
   const values=await Promise.allSettled([getState(),api('/api/accounts'),api('/api/hosts'),api('/api/runs'),api('/api/attention')]);
   if(values[0].status==='fulfilled'){setData(values[0].value);setError('');}else setError(values[0].reason.message);
   if(values[1].status==='fulfilled')readAccounts(values[1].value);
   if(values[2].status==='fulfilled'){const next=values[2].value.hosts||[];setHosts(previous=>reuseSnapshot(previous,next));}
   if(values[3].status==='fulfilled'){const next=values[3].value.runs||[];setRuns(previous=>reuseSnapshot(previous,next));runsLoadedAt.current=Date.now();}
   if(values[4].status==='fulfilled'){attentionReply.current=values[4].value;const next=values[4].value.items||[];setAttention(previous=>reuseSnapshot(previous,next));}
 },[]);
 useEffect(()=>{let stopped=false,busy=false,timer:ReturnType<typeof setTimeout>,stateAt=0;void refresh();const check=async()=>{if(stopped||busy)return;clearTimeout(timer);busy=true;try{const r=await api('/api/revision',undefined,AbortSignal.timeout(45000));if(!stopped&&Date.now()-accountsAt.current>=60000){accountsAt.current=Date.now();void api('/api/accounts').then(value=>{if(!stopped)readAccounts(value)},()=>{});}if(!stopped)setError(r.error?'Library could not refresh: '+r.error:'');if(!stopped&&!r.error&&r.revision!==latestData.current?.revision&&Date.now()-stateAt>=5000){stateAt=Date.now();const value=await getState();if(!stopped){latestData.current=value;setData(value)}}if((r.runs!==undefined&&r.runs!==runsRevision.current)||(r.runs===undefined&&Date.now()-runsLoadedAt.current>=15000)){const value=await api('/api/runs',undefined,AbortSignal.timeout(45000));if(!stopped){setRuns(previous=>reuseSnapshot(previous,value.runs||[]));runsRevision.current=r.runs;runsLoadedAt.current=Date.now()}}}catch(e){if(!stopped)setError((e as Error).message)}finally{busy=false;if(!stopped&&!document.hidden)timer=setTimeout(check,2000)}};const wake=()=>{if(!document.hidden)void check()};timer=setTimeout(check,2000);document.addEventListener('visibilitychange',wake);window.addEventListener('focus',wake);return()=>{stopped=true;clearTimeout(timer);document.removeEventListener('visibilitychange',wake);window.removeEventListener('focus',wake)}},[refresh]);
 useEffect(()=>{if(latestData.current)chimeForAttention(attention,soundEnabled(latestData.current.config,attentionReply.current))},[attention,Boolean(data)]);
 useEffect(()=>startFeed(),[]);
 useEffect(()=>{let canceled=false;const check=()=>api('/api/attention').then(d=>{if(!canceled){attentionReply.current=d;setAttention(previous=>reuseSnapshot(previous,d.items||[]));}}).catch(()=>{});const stop=pollWhileVisible(check,4000);return()=>{canceled=true;stop();};},[]);
 useEffect(()=>{const theme=preferences.theme==='system'?(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):preferences.theme;document.documentElement.dataset.theme=theme;document.documentElement.style.setProperty('--reading-size','14px');document.body.style.zoom=String(preferences.fontSize/14);document.documentElement.style.setProperty('--reading-line',String(preferences.lineHeight));document.documentElement.style.setProperty('--reading-width',preferences.readingWidth+'px');localStorage.setItem('workbench-preferences',JSON.stringify(preferences));},[preferences]);
 useEffect(()=>{if(utilityWindow)return;localStorage.setItem('workbench-sidebar-visible',JSON.stringify(sidebar));localStorage.setItem('workbench-sidebar-width',JSON.stringify(width));localStorage.setItem('workbench-sidebar-mode',JSON.stringify(mode));},[sidebar,width,mode]);
 useEffect(()=>{
  if(utilityWindow)return;
  const bc=new BroadcastChannel('library-workbench-windows');channel.current=bc;const peers=new Map(),movingChats=new Map<string,string>(),movingDocuments=new Map<string,{text:string;version?:string}>();
  const coordinator=createWindowTransfers(windowId.current,m=>{if(m.type==='open'&&m.move&&m.resource?.kind==='chat'){const draft=conversations.get(conversationIdentity(m.resource));movingChats.set(m.request_id,conversationTransferSnapshot(draft));setTimeout(()=>movingChats.delete(m.request_id),7000);m={...m,conversationDraft:structuredClone(draft)};}if(m.type==='open'&&m.move&&m.resource?.kind==='file'){const draft=snapshot(documentKey(m.resource));movingDocuments.set(m.request_id,{text:draft.text,version:draft.baseVersion});setTimeout(()=>movingDocuments.delete(m.request_id),7000);if(draft.dirty)m={...m,documentDraft:{text:draft.text,baseText:draft.baseText,version:draft.baseVersion}};}bc.postMessage(m)},transfer=>{
   if(!transfer.move)return;const chatSent=movingChats.get(transfer.request_id);movingChats.delete(transfer.request_id);if(chatSent&&conversationTransferSnapshot(conversations.get(conversationIdentity(transfer.resource)))!==chatSent){notify('The other window opened the tab. Newer conversation edits remain in this window.');return;}const sent=movingDocuments.get(transfer.request_id);movingDocuments.delete(transfer.request_id);if(sent){const current=snapshot(documentKey(transfer.resource));if(current.text!==sent.text||current.baseVersion!==sent.version){notify('The other window opened the tab. Newer edits remain in this window.');return;}}const source=transfer.panelId&&dock.current?.getPanel(transfer.panelId);
   if(source&&viewIdentity(source.params.resource)===viewIdentity(transfer.resource)){source.api.close();notify('Tab moved to the other window.')}else notify('The other window opened the tab. The source changed and was retained.');
  },notify);transfers.current=coordinator;
  const syncPeers=()=>setWindows(previous=>reuseSnapshot(previous,peerRoster(peers)));
  const announce=()=>{syncPeers();bc.postMessage({type:'hello',id:windowId.current,title:document.title,restoreId:identity.restoreId,at:Date.now()});};
  bc.onmessage=async e=>{const m=e.data;if(!m||m.id===windowId.current)return;if(m.type==='hello'){const pending=pendingWindows.current.get(m.restoreId);if(pending){pendingWindows.current.delete(m.restoreId);coordinator.offer(m.id,pending.resource,pending.panelId,true);}peers.set(m.id,{id:m.id,title:m.title,at:m.at});syncPeers();}
   if(m.type==='ack'){coordinator.ack(m);return;}
   if(m.type==='drop-request'&&m.target===windowId.current){const panel=dock.current?.getPanel(m.panelId);if(panel)coordinator.offer(m.id,panel.params.resource,panel.id,true,m.placement);return;}
   if(m.type==='open'&&m.target===windowId.current){try{const opened=openRef.current?.(m.resource,'tab');if(!opened)throw Error('The destination workspace is not ready.');if(m.conversationDraft)acceptTransferredConversation(m.resource,m.conversationDraft);if(m.documentDraft)await acceptTransferredDraft(m.resource,m.documentDraft);if(m.placement){const group=dock.current?.groups.find(g=>g.id===m.placement.groupId);opened.api.moveTo({group,position:m.placement.position,index:m.placement.index});}window.focus();bc.postMessage({type:'ack',id:windowId.current,target:m.id,request_id:m.request_id,ok:true});}catch(e){bc.postMessage({type:'ack',id:windowId.current,target:m.id,request_id:m.request_id,ok:false,error:(e as Error).message});}}
  };announce();const timer=setInterval(announce,5000);return()=>{clearInterval(timer);coordinator.dispose();bc.close();};
 },[notify]);
 useEffect(()=>{
  const openHash=()=>{const resource=decodeResource(location.hash);if(resource)openRef.current?.(resource,'tab');};
  window.addEventListener('hashchange',openHash);
  return()=>window.removeEventListener('hashchange',openHash);
 },[]);
 const open=useCallback((resource:Resource,destination?:Destination,groupId?:string,how?:LinkHow)=>{if(matchMedia('(max-width:640px)').matches)setSidebar(false);
   if(matchMedia('(max-width:640px)').matches)setSidebar(false);
   const r={...resource};if(r.kind==='url'&&!/^https?:\/\//i.test(r.url||'')){notify('Only HTTP and HTTPS web pages can be opened.');return;}if(r.kind==='chat'&&!r.key&&!r.draftId)r.draftId=r.runId?'run-'+r.runId:crypto.randomUUID();
   if(r.kind==='files'&&r.root_id===undefined){const current=dock.current?.activePanel?.params?.resource;r.root_id=preferences.filesTabWorkspace==='all'?'all':current?.root_id||localStorage.getItem('library.files.workspace')||'';if(current?.kind==='file')r.meta={...r.meta,filesPath:current.path,filesHost:current.host_id||'mac'};}
   const existingFile=findOpenFile(dock.current?.panels||[],r);
   const target=(!destination&&existingFile?'tab':destination)||(['file','url'].includes(r.kind)?preferences.openDefault:'tab');
   if(how)(window as any).LibraryCapture?.instance?.link(r,target,how);
   const requestedWindow=crypto.randomUUID();const url=r.kind==='url'?r.url:location.origin+location.pathname+'?window='+requestedWindow+encodeResource(r);
   if(['browser-tab','browser-window','browser-current'].includes(target)){
     if(target==='browser-current'){location.href=url;return;}
     const win=window.open(url,'_blank',target==='browser-window'?'popup,width=1280,height=900':'');if(!win)notify('Your browser blocked the window. Allow pop-ups for Library, then try again.');else{win.opener=null;const source=findOpenChat(dock.current?.panels||[],r)||(dock.current?.panels||[]).find(p=>viewIdentity(p.params.resource)===viewIdentity(r));if(target==='browser-window'&&r.kind!=='url'&&source){pendingWindows.current.set(requestedWindow,{resource:r,panelId:source.id});setTimeout(()=>{if(pendingWindows.current.delete(requestedWindow))notify('The new window did not confirm receipt. The source tab is retained.');},10000);}}return;
   }
   if(['default-browser','default-browser-window','system','editor'].includes(target)){
     void (async()=>{
      let payload:any={url};
      if(r.kind==='file'){
       const file=await resolveFile(r);
       // A remote file stays on its host. A separate window reads it through Workbench.
       if(target!=='default-browser-window'||!file.host_id||['mac','local'].includes(file.host_id))
        payload={host_id:file.host_id,root_id:file.root_id,file_id:file.file_id,path:file.relative_path||'',page:r.page,anchor:r.anchor};
      }
      try{await api('/api/open_destination',{resource:payload,destination:target.replaceAll('-','_')});}
      catch(error){
       if(target!=='default-browser-window'||!(error instanceof ApiError)||error.status!==400||error.code!=='invalid_destination')throw error;
       const popup=window.open(url,'_blank','popup,width=1280,height=900');
       if(popup)popup.opener=null;
       else notify('Your browser blocked the window. Allow pop-ups for Library, then try again.');
      }
     })().catch(e=>notify(e.message));return;
   }
   const apiDock=dock.current;if(!apiDock)return;
   const id=viewIdentity(r),group=apiDock.groups.find(g=>g.id===groupId)||apiDock.activeGroup;
   const unused=target==='tab'&&isPlainNewChat(r)&&group?unusedNewChat(group.panels,p=>conversations.get(conversationIdentity(p))):undefined;if(unused){unused.api.setActive();return unused;}
   const defaultPreview=!destination&&r.kind==='file'&&['right','below','preview'].includes(target);
   let destinationGroup=group,position:any=group?{referenceGroup:group.id,direction:'within'}:undefined;
   if(target==='background'&&group){
    const choice=fileTargetPane(apiDock.groups.map(g=>({id:g.id,rect:g.element.getBoundingClientRect()})),group.id);
    destinationGroup='group' in choice?apiDock.groups.find(g=>g.id===choice.group):undefined;
    position=destinationGroup?{referenceGroup:destinationGroup.id,direction:'within'}:{referenceGroup:group.id,direction:'right'};
   }else if(defaultPreview&&target==='right'&&group){
    const choice=fileTargetPane(apiDock.groups.map(g=>({id:g.id,rect:g.element.getBoundingClientRect()})),group.id);
    destinationGroup='group' in choice?apiDock.groups.find(g=>g.id===choice.group):undefined;
    position=destinationGroup?{referenceGroup:destinationGroup.id,direction:'within'}:{referenceGroup:group.id,direction:'right'};
    const from=group.activePanel?.params?.resource;if(from?.kind==='chat')r.meta={...r.meta,backTo:{kind:'chat',key:from.key,draftId:from.draftId,title:group.activePanel.api.title}};
   }else if(defaultPreview&&group&&['right','below'].includes(target)){
    const positions=apiDock.groups.map(g=>({id:g.id,rect:g.element.getBoundingClientRect()}));
    const reusable=preferences.maxAutoPanes>0&&positions.length>=preferences.maxAutoPanes?filePreviewGroup(positions,group.id,target as 'right'|'below',undefined,preferences.maxAutoPanes):group.activePanel?.params?.resource?.kind==='file'?group.id:filePreviewGroup(positions,group.id,target as 'right'|'below',previewTargets.current[group.id],preferences.maxAutoPanes);
    destinationGroup=reusable?apiDock.groups.find(g=>g.id===reusable):undefined;
    position=destinationGroup?{referenceGroup:destinationGroup.id,direction:'within'}:{referenceGroup:group.id,direction:target};
   }else if(target==='right'||target==='below'){destinationGroup=undefined;position=group?{referenceGroup:group.id,direction:target}:undefined;}
   const preview=target==='preview';
   const found=existingFile||findOpenChat(apiDock.panels,r)||(['project','settings','sessions','files','notifications'].includes(r.kind)?apiDock.panels.find(p=>viewIdentity(p.params.resource)===id):null)||(r.kind!=='file'&&destinationGroup?.panels.find(p=>viewIdentity(p.params.resource)===id));
   if(found){
    if(target==='background')return found;
    if(r.kind==='chat'&&(groupId||target==='right'||target==='below'))found.api.moveTo({group:destinationGroup||group,position:target==='right'?'right':target==='below'?'bottom':'center'});
    found.api.setActive();
    if(r.kind==='settings'&&r.title)found.api.setTitle(r.title);
    const state=found.params;
    const hasNavigation=r.line||r.page||r.anchor||r.meta?.searchQuery!==undefined||r.meta?.focusComposer!==undefined||r.meta?.settingsTab!==undefined||r.meta?.filesPath!==undefined||r.meta?.fileSequence!==undefined;
    if(hasNavigation||!preview&&state.preview){
     const navigation=r.kind==='file'?{line:r.line,page:r.page,anchor:r.anchor}:r;
     const next=hasNavigation?{...state.resource,...navigation,meta:{...state.resource.meta,...r.meta}}:state.resource;
     found.api.updateParameters({...state,resource:next,preview:preview&&state.preview});
    }
    return found;
   }
   const replaced:any[]=[];
   if(preview&&destinationGroup){for(const previous of [...destinationGroup.panels].filter(p=>p.params.preview&&p.params.resource.kind==='file')){if(snapshot(documentKey(previous.params.resource)).dirty)previous.api.updateParameters({...previous.params,preview:false});else replaced.push(previous);}}
   const title=r.title||r.url||r.path?.split('/').at(-1)||latestData.current?.chats?.find(c=>c.key===r.key)?.title||(r.kind==='chat'?'New chat':r.kind==='settings'?'Settings':r.kind==='notifications'?(r.mode==='history'?'History':'Notifications'):r.kind==='overview'?'Agent overview':r.kind==='files'?'Files':'Workspace');
   const added=apiDock.addPanel({id:id+':'+crypto.randomUUID().slice(0,8),component:'resource',inactive:target==='background',title:r.mode==='diff'?title+' · Changes':title,params:{resource:r,preview},position});
   for(const previous of replaced)previous.api.close();
   const welcome=r.kind!=='welcome'&&apiDock.getPanel('welcome');if(welcome&&welcome.group===added.group)welcome.api.close();
   if(defaultPreview&&group)previewTargets.current[group.id]=added.group.id;
   return added;
 },[preferences.openDefault,preferences.maxAutoPanes,preferences.filesTabWorkspace,notify]);openRef.current=open;
 // New chat: the active chat's provider, else the default provider setting, else a two-item picker.
 const newChat=(groupId?:string,destination:Destination='tab',anchor?:{x:number,y:number},provider?:string,immediate=false)=>{
  const group=dock.current?.groups.find((g:any)=>g.id===groupId)||dock.current?.activeGroup,r=group?.activePanel?.params?.resource,choice=latestPrefs.current.defaultProvider;
  provider||=r?.kind==='chat'?conversations.get(conversationIdentity(r)).provider:choice!=='ask'?choice:undefined;
  if(!provider&&!immediate)return setAdd({x:Math.max(12,Math.min(anchor?.x??innerWidth/2-120,innerWidth-252)),y:anchor?.y??80,groupId:group?.id,destination,pick:true});
  open({kind:'chat',draftId:crypto.randomUUID(),title:'New chat',meta:provider?{source:provider}:undefined},destination,group?.id);
 };
 const [addState,setAdd]=useState<{x:number,y:number,groupId:string,destination?:Destination,pick?:boolean}|null>(null);
 const addMenuRef=useRef<HTMLDivElement>(null),contextMenuRef=useRef<HTMLDivElement>(null),menuTrigger=useRef<HTMLElement|null>(null);
 React.useLayoutEffect(()=>{
  const menu=addMenuRef.current;
  if(!addState||!menu)return;
  menu.style.top=Math.max(8,Math.min(addState.y,innerHeight-menu.offsetHeight-8))+'px';
  menu.querySelector('button')?.focus({preventScroll:true});
 },[addState]);

 // An open file follows a move or rename; unsaved text moves with it.
 useEffect(()=>{const follow=(e:any)=>{for(const p of dock.current?.panels||[]){const r=p.params.resource,next=followMove(r,e.detail.moves);if(!next)continue;const title=next.path.split('/').at(-1)||next.path,moved={...r,...next,file_id:undefined,title};moveDocument(r,moved);p.api.updateParameters({...p.params,resource:moved});p.api.setTitle(r.mode==='diff'?title+' · Changes':title);}
  // Tabs of deleted files close; one with unsaved edits stays open and shows that its file is gone.
  for(const p of [...(dock.current?.panels||[])])if(deletedBy(p.params.resource,e.detail.deleted||[])&&!snapshot(documentKey(p.params.resource)).dirty)p.api.close();};window.addEventListener('library-files-moved',follow);return()=>window.removeEventListener('library-files-moved',follow);},[]);
 const showMenu=(e:any,resource:Resource,panelId?:string,actions?:{label:string,disabled?:boolean,run:()=>void}[],pane=false)=>{
  e.preventDefault?.();e.stopPropagation?.();
  const rect=e.currentTarget?.getBoundingClientRect();
  menuTrigger.current=pane?e.currentTarget:null;
  setMenu({x:pane&&rect?rect.right:(e.clientX||rect?.left||8),
   y:pane&&rect?rect.bottom+4:(e.clientY||rect?.bottom||8),resource,panelId,actions,pane});
 };
 React.useLayoutEffect(()=>{
  const menu=contextMenuRef.current;
  if(!menuState||!menu)return;
  const place=()=>{
   const anchor=menuState.pane&&menuTrigger.current?.getBoundingClientRect();
   const left=anchor?anchor.right-menu.offsetWidth:menuState.x;
   menu.style.left=Math.max(8,Math.min(left,innerWidth-menu.offsetWidth-8))+'px';
   menu.style.top=Math.max(8,Math.min(anchor?anchor.bottom+4:menuState.y,innerHeight-menu.offsetHeight-8))+'px';
  };
  place();
  if(menuState.pane)menu.querySelector('button')?.focus({preventScroll:true});
  const observer=new ResizeObserver(place);
  observer.observe(menu);
  window.addEventListener('resize',place);
  return()=>{observer.disconnect();window.removeEventListener('resize',place)};
 },[menuState]);
 const showHistory=(groupId?:string,panelId?:string)=>{setHistory({groupId,panelId});setHistoryQuery('');};
 // Load the picked chat into the tab that asked; keep that tab if it holds a draft or a running turn.
 const pickHistory=(c:any)=>{const r:Resource={kind:'chat',key:c.key,title:c.title,meta:c},panel=historyState?.panelId&&dock.current?.getPanel(historyState.panelId);setHistory(null);
  const found=findOpenChat(dock.current?.panels||[],r);if(!panel||found)return void open(r,'tab',historyState?.groupId);
  const current=panel.params.resource,draft=current.kind==='chat'?conversations.get(conversationIdentity(current)):null;
  if(draft&&(draft.text?.trim()||draft.attachments?.length||runs.some(run=>run.id===draft.runId&&!terminal(run.status))))return void open(r,'tab',panel.group.id);
  panel.api.updateParameters({...panel.params,resource:r,preview:false});panel.api.setTitle(c.title||'Conversation');panel.api.setActive();nav.current.visit(panel.group.id,r);saveHistory();};
 // A chat dropped on the middle of a pane or on its current tab replaces that tab's chat; edges and the tab bar keep Dockview's split and new tab. A chat open elsewhere is focused (one tab per chat).
 dropReplaceRef.current=(r,e)=>{
  const group=e.group,active=group?.activePanel;if(r.kind!=='chat'||e.position!=='center'||!active||active.params.resource.kind!=='chat')return false;
  const target=e.nativeEvent?.target as Element|null,tab=target?.closest?.('.dv-tab'),bar=target?.closest?.('.dv-tabs-and-actions-container');
  if(bar&&!(tab&&e.index===group.panels.indexOf(active)))return false;
  const found=findOpenChat(dock.current?.panels||[],r);if(found){found.api.setActive();return true;}
  active.api.updateParameters({...active.params,resource:r,preview:false});active.api.setTitle(r.title||'Conversation');active.api.setActive();nav.current.visit(group.id,r);saveHistory();return true;
 };
 // Agent tree "Open in current tab" and its back arrow: swap this tab's chat; an already open chat is focused instead.
 const replaceChat=(panelId:string|undefined,r:Resource)=>{const panel=panelId?dock.current?.getPanel(panelId):undefined,found=findOpenChat(dock.current?.panels||[],r);if(!panel||(found&&found!==panel))return void open(r,'tab',panel?.group.id);
  panel.api.updateParameters({...panel.params,resource:r,preview:false});panel.api.setTitle(r.title||'Conversation');panel.api.setActive();nav.current.visit(panel.group.id,r);saveHistory();};
 const groupTabs=async(mode:'provider'|'project',includeFiles=false)=>{
  const apiDock=dock.current;if(!apiDock)return;
  let projects:any[]=[];if(mode==='project'){try{projects=(await api('/api/project_catalog')).projects||[]}catch{notify('Project catalog is unavailable.');return;}}
  arrangeWorkspaceTabs(apiDock,mode,includeFiles,latestData.current||{},projects);
 };
 const [groupPicker,setGroupPicker]=useState<{paneId:string,initial:string[],name:string,color:string,wholePane?:boolean}|null>(null);
 const groupPaneTabs=(pane:IDockviewPanelHeaderProps['api']['group'],members=[...pane.panels],wholePane=false)=>{
  const apiDock=dock.current;
  if(!apiDock)return;

  const otherGroups=apiDock.groups.flatMap(p=>apiDock.getTabGroups({groupId:p.id}));
  const color=groupColors.find(color=>otherGroups.every(group=>group.color!==color.id))||groupColors[0];
  let index=1;
  while([...otherGroups,...archives()].some(group=>group.label==='Group '+index))index++;
  setGroupPicker({paneId:pane.id,initial:members.map(p=>p.id),name:'Group '+index,color:color.id,wholePane});
 };
 const [custom,setCustom]=useState<string|null>(null),[arranging,setArranging]=useState(false);
 const [catalog,setCatalog]=useState(false),[,refreshGroups]=useState(0),[arrangementError,setArrangementError]=useState('');
 const [workspace,setWorkspace]=useState('');
 const historyRows=(data?.chats||[]).filter(c=>!workspace||c.cwd===workspace);
 const filteredHistory=historyChats(historyRows,historyProvider,historyQuery);
 const archiveKey=layoutKey.current+'-closed-groups';
 const previousArchiveKey='workbench-layout-'+identity.restoreId+'-closed-groups';
 const [initialArchives]=useState<SavedGroup[]>(()=>load(archiveKey,utilityWindow||archiveKey===previousArchiveKey?[]:load(previousArchiveKey,[])));
 const archivedGroups=useRef(initialArchives);
 const archives=()=>archivedGroups.current;
 const liveGroups=():LiveGroup[]=>dock.current?.groups.flatMap(pane=>dock.current!.getTabGroups({groupId:pane.id}).map(group=>({pane,group})))||[];
 function saveArchives(groups:SavedGroup[]){
  try{localStorage.setItem(archiveKey,JSON.stringify(groups));archivedGroups.current=groups;refreshGroups(v=>v+1);return true}
  catch{notify('Could not save the tab group. Browser storage is full.');return false}
 }
 function forgetArchive(id:string){
  return !archives().some(group=>group.id===id)||saveArchives(archives().filter(group=>group.id!==id));
 }
 function closeGroup(paneId:string,id:string){
  const api:DockviewApi=dock.current!;
  const entry=liveGroups().find(e=>e.pane.id===paneId&&e.group.id===id);
  if(!entry)return;
  const {group,pane}=entry;
  const tabs=group.panelIds.map(id=>api.getPanel(id)).filter((tab):tab is IDockviewPanel=>Boolean(tab));
  if(!tabs.length)return;
  const saved:SavedGroup={id:tabGroupId(group),label:group.label,color:group.color,componentParams:group.componentParams,activeId:pane.activePanel?.id,tabs:tabs.map(p=>{
   const r=p.params.resource,key=r.kind==='chat'&&conversations.peek(conversationIdentity(r))?.nativeKey;
   return {id:p.id,title:p.api.title||'',resource:key?{...r,key}:r,params:p.params};
  })};
  if(saveArchives([...archives().filter(group=>group.id!==saved.id),saved]))for(const tab of tabs)tab.api.close();
 }
 function dissolveGroup(paneId:string,group:ITabGroup){
  if(forgetArchive(tabGroupId(group)))dock.current?.dissolveTabGroup({groupId:paneId,tabGroupId:group.id});
 }
 function focusGroup({pane,group}:LiveGroup,preferredId=pane.activePanel?.id){
  const api:DockviewApi=dock.current!;
  const panel=api.getPanel(preferredId&&group.containsPanel(preferredId)?preferredId:group.panelIds[0]);
  if(!panel)return;
  group.expand();
  if(api.hasMaximizedGroup()&&!pane.api.isMaximized()&&pane.api.location.type==='grid')api.maximizeGroup(panel);
  panel.api.setActive();
 }
 function openGroup(id:string,paneId?:string):LiveGroup|undefined{
  const api:DockviewApi=dock.current!;
  const alreadyOpen=liveGroups().find(entry=>tabGroupId(entry.group)===id);
  if(alreadyOpen){focusGroup(alreadyOpen);forgetArchive(id);return alreadyOpen;}
  const saved=archives().find(group=>group.id===id);
  if(!saved?.tabs.length)return;
  let pane=api.groups.find(pane=>pane.id===paneId)||api.activeGroup;
  let preferred:IDockviewPanel|undefined;
  const members=new Set<IDockviewPanel>();
  for(const tab of saved.tabs){
   const {resource,title,params}=tab;
   const resolved=resource.kind==='file'&&params?.resolvedFor===documentKey(resource)?params.resolvedFile:undefined;
   const existing=findOpenChat(api.panels,resource)||findOpenFile(api.panels,resource)||
    (resolved&&findOpenFile(api.panels,{kind:'file',...resolved}))||
    (resource.kind!=='chat'&&resource.kind!=='file'&&api.panels.find(p=>viewIdentity(p.params.resource)===viewIdentity(resource)));
   const panel:IDockviewPanel=existing||api.addPanel({id:tab.id&&!api.getPanel(tab.id)?tab.id:crypto.randomUUID(),component:'resource',title,params:{...params,resource,preview:false},position:pane?{referenceGroup:pane.id,direction:'within'}:undefined});
   pane||=panel.group;
   if(panel.group!==pane)panel.api.moveTo({group:pane,skipSetActive:true});
   if(tab.id&&tab.id===saved.activeId)preferred=panel;
   members.add(panel);
  }
  if(!pane)return;
  const group=api.createTabGroup({groupId:pane.id,label:saved.label,color:saved.color,componentParams:{...saved.componentParams,libraryGroupId:id}});
  for(const panel of members)api.addPanelToTabGroup({groupId:pane.id,tabGroupId:group.id,panelId:panel.id});
  focusGroup({pane,group},preferred?.id||group.panelIds[0]);
  forgetArchive(id);
  return {pane,group};
 }
 const closeMenu=()=>setMenu(null);
 useEffect(()=>{const dismiss=(e:KeyboardEvent|PointerEvent)=>{if(e instanceof KeyboardEvent&&e.key!=='Escape')return;const target=e.target as Element;if(e instanceof KeyboardEvent&&(addMenuRef.current?.contains(target)||contextMenuRef.current?.contains(target)))menuTrigger.current?.focus();if(e instanceof PointerEvent&&target?.closest('.context-menu,.history-dialog'))return;setMenu(null);setHistory(null);setAdd(null);};window.addEventListener('keydown',dismiss,true);window.addEventListener('pointerdown',dismiss,true);return()=>{window.removeEventListener('keydown',dismiss,true);window.removeEventListener('pointerdown',dismiss,true);};},[]);
 const updateTitle=useCallback((r:Resource,title:string)=>{for(const p of dock.current?.panels||[])if(viewIdentity(p.params.resource)===viewIdentity(r))p.api.setTitle(r.mode==='diff'?title+' · Changes':title);},[]);
 function ready({api:apiDock}:{api:DockviewApi}){
   dock.current=apiDock;
   apiDock.onWillDragPanel(e=>{if('dataTransfer' in e.nativeEvent&&e.nativeEvent.dataTransfer){e.nativeEvent.dataTransfer.setData('application/library-resource',JSON.stringify(e.panel.params.resource));e.nativeEvent.dataTransfer.setData('application/library-transfer',JSON.stringify({source:windowId.current,panelId:e.panel.id}));e.nativeEvent.dataTransfer.effectAllowed='move';}});
   apiDock.onWillDrop(e=>moveTabGroupToWorkspaceEdge(apiDock,e));
   apiDock.onUnhandledDragOver(e=>{const n=e.nativeEvent as DragEvent;if(n.dataTransfer?.types.includes('application/library-resource')&&!ignoresChatFileDrop(n)&&!document.elementsFromPoint(n.clientX,n.clientY).some(el=>el.closest('.files-tab')))e.accept();});
   apiDock.onDidDrop(e=>{
    if(ignoresChatFileDrop(e.nativeEvent as DragEvent))return;
    const transferData='dataTransfer' in e.nativeEvent?e.nativeEvent.dataTransfer:undefined;
    const raw=transferData?.getData('application/library-resource');
    if(!raw)return;
    try{
     const transferRaw=transferData?.getData('application/library-transfer');
     if(transferRaw){
      const {source,panelId}=JSON.parse(transferRaw);
      if(source!==windowId.current)channel.current?.postMessage({type:'drop-request',id:windowId.current,target:source,panelId,placement:{groupId:e.group?.id,position:e.position,index:e.index}});
      else{
       const panel=apiDock.getPanel(panelId);
       panel?.api.moveTo({group:e.group||panel.group,position:e.position,index:e.index});
      }
      e.nativeEvent.preventDefault();
      return;
     }
     const resource=JSON.parse(raw);
     if(!['chat','file','url','project'].includes(resource.kind))return;
     e.nativeEvent.preventDefault();
     if(!dropReplaceRef.current?.(resource,e))dropWorkspaceResource(apiDock,openRef.current,resource,e);
     setHistory(null);setHistoryDragging(false);
    }catch{notify('The dragged item could not be opened.');}
   });
   const saved=load(layoutKey.current,utilityWindow?null:load('workbench-layout-'+identity.restoreId,null));
   let restored=false;
   if(saved)try{
    apiDock.fromJSON(saved);
    const seen=new Set<string>();
    for(const panel of [...apiDock.panels]){
     if(panel.params.resource?.kind!=='chat')continue;
     const key=conversationIdentity(panel.params.resource);
     if(seen.has(key))panel.api.close();
     else seen.add(key);
    }
    const focused=apiDock.groups.find(group=>group.id===saved.activeGroup);
    focused?.activePanel?.api.setActive();
    restored=apiDock.panels.length>0;
   }catch{notify('The saved arrangement could not be restored. Your drafts are still available.');}
   const address = new URL(location.href);
   const chatKeys = address.searchParams.getAll('chat');
   const chatLink = chatKeys.length===1?chatResourceForKey(chatKeys[0]):null;
   const link=chatLink||decodeResource(location.hash);
   if(chatLink){
    address.searchParams.delete('chat');
    history.replaceState(history.state,'',address);
   }
   const reload=(performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming)?.type==='reload';
   if(link&&(chatLink||!restored||!reload)){openRef.current(link,'tab');if(utilityWindow)document.title=(link.title||'Workspace')+' · Library';}
   else if(!restored)apiDock.addPanel({id:'welcome',component:'resource',title:'Workspace',params:{resource:{kind:'welcome'}}});
   const entry=address.searchParams.get('command');
   if(entry==='new-note'||entry==='group-tabs'||entry==='open-tab-group'){
    address.searchParams.delete('command');history.replaceState(history.state,'',address);
    const pane=apiDock.activeGroup;
    if(pane&&entry==='group-tabs')groupPaneTabs(pane);
    if(entry==='open-tab-group')setCatalog(true);
    if(pane&&entry==='new-note'){const box=pane.element.getBoundingClientRect();setAdd({groupId:pane.id,x:Math.max(12,Math.min(box.right-250,innerWidth-252)),y:box.top+38})}
   }
   for(const {group} of liveGroups())initializeGroupId(group);
   if(initialArchives.length&&archiveKey!==previousArchiveKey)saveArchives(initialArchives);
   apiDock.onDidCreateTabGroup(({tabGroup})=>{initializeGroupId(tabGroup);refreshGroups(v=>v+1)});
   for(const event of [apiDock.onDidDestroyTabGroup,apiDock.onDidTabGroupChange])event(()=>refreshGroups(v=>v+1));
   setActive(apiDock.activePanel);setGroupCount(apiDock.groups.length);syncPaneOptions();
   for(const g of apiDock.groups)if(g.activePanel)nav.current.visit(g.id,g.activePanel.params.resource);saveHistory();
   narrowController.current=createNarrowPaneController(apiDock);narrowController.current.sync(matchMedia('(max-width:800px)').matches);
   const saveLayout=()=>{
    if(utilityWindow)return;
    try{localStorage.setItem(layoutKey.current,JSON.stringify(apiDock.toJSON()));if(!document.hidden)localStorage.setItem('workbench-last-window',JSON.stringify(windowId.current));}
    catch{notify('Layout storage is full. Close a few documents or free browser storage.');}
   };
   saveLayout();
   apiDock.onDidLayoutChange(()=>{saveLayout();setGroupCount(apiDock.groups.length);syncPaneOptions();});
   apiDock.onDidRemovePanel(p=>{queueMicrotask(()=>{if(!apiDock.getPanel(p.id)&&p.params.resource.kind!=='welcome')closed.current=[p.params.resource,...closed.current].slice(0,30);});});
   apiDock.onDidRemoveGroup(g=>{nav.current.remove(g.id);saveHistory();});
   apiDock.onDidActiveGroupChange(saveLayout);
   apiDock.onDidActivePanelChange(e=>{saveLayout();const p=e.panel;setActive(p);if(p){document.title=(p.api.title||'Workspace')+' · Library';if(!walking.current.has(p.group.id)){nav.current.visit(p.group.id,p.params.resource);saveHistory();}narrowController.current?.activate(p);syncPaneOptions();}});
 }
 function navigate(dir:number,groupId?:string){const group=dock.current?.groups.find(g=>g.id===groupId)||dock.current?.activeGroup;if(!group)return;const resource=nav.current.step(group.id,dir);if(!resource)return;walking.current.add(group.id);try{open(resource,'tab',group.id);}finally{walking.current.delete(group.id);saveHistory();}}
 const canNavigate=(groupId:string,dir:number)=>nav.current.can(groupId,dir);
 useEffect(()=>{const listener=(e:KeyboardEvent)=>{if(e.defaultPrevented||!(e.metaKey||e.ctrlKey)||e.isComposing||(e.target as Element)?.closest?.('.fv-rendered-edit [contenteditable]'))return;if(e.key.toLowerCase()==='b'){e.preventDefault();setSidebar(v=>!v);}if(e.key.toLowerCase()==='l'&&!e.shiftKey&&!e.altKey&&(shortcut==='⌘L'?e.metaKey&&!e.ctrlKey:e.ctrlKey&&!e.metaKey)){e.preventDefault();setPanel(v=>!v);}if(e.shiftKey&&e.key.toLowerCase()==='t'){e.preventDefault();const r=closed.current.shift();if(r)openRef.current(r,'tab');}if(e.shiftKey&&e.key.toLowerCase()==='e'){e.preventDefault();openRef.current({kind:'files',title:'Files'},'tab');}if(e.key==='\\'){e.preventDefault();newChat(undefined,e.shiftKey?'below':'right');}if(e.shiftKey&&!e.altKey&&e.key.toLowerCase()==='g'){e.preventDefault();setSidebar(true);setMode('search');setTimeout(()=>window.dispatchEvent(new Event('library-search')),0);}if(e.altKey&&e.key.toLowerCase()==='g'){e.preventDefault();void groupTabs('project',e.shiftKey);}};window.addEventListener('keydown',listener);return()=>window.removeEventListener('keydown',listener);},[]);
 function resize(e:React.PointerEvent){e.preventDefault();const start=e.clientX,original=width;const move=(event:PointerEvent)=>setWidth(Math.min(430,Math.max(210,original+event.clientX-start)));const up=()=>{window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',up);};window.addEventListener('pointermove',move);window.addEventListener('pointerup',up);}
 const menuAction=(fn:()=>void)=>()=>{closeMenu();fn();};
 const panel=menuState?.panelId&&dock.current?.getPanel(menuState.panelId);
 const openGroups=liveGroups().filter(({group})=>!group.isEmpty);
 const liveIds=new Set(openGroups.map(({group})=>tabGroupId(group)));
 const savedGroups=archives().filter(group=>!liveIds.has(group.id));
 const groupChoices=[
  ...openGroups.map(({group})=>({id:tabGroupId(group),label:group.label,saved:false})),
  ...savedGroups.map(({id,label})=>({id,label,saved:true}))
 ].map(choice=>({...choice,select:()=>openGroup(choice.id)}));
 const {openPage,tabGroups:utilityGroups,popup,closePopup}=useUtilityWindows(open,groupChoices,utilityPlacement(preferences),identity.id,notify);
 function command(id:string,label:string,action:()=>void,{disabled=false,separator=false,icon}:{
  disabled?:boolean,separator?:boolean,icon?:React.ReactNode
 }={}):MenuItem{
  return {id,separator,content:<button role="menuitem" disabled={disabled} onClick={action}>{icon}{label}</button>};
 }
 const directions=[['right','Open beside'],['below','Open below']] as const;
 async function createNote(groupId:string){
  setAdd(null);
  try{
   const {roots}=await api('/api/files/roots');
   const current=dock.current?.groups.find(p=>p.id===groupId)?.activePanel?.params.resource;
   const folder=current?.kind==='file'&&current.path?.startsWith('/')?current.path.slice(0,current.path.lastIndexOf('/')):current?.meta?.cwd;
   const preferred=localStorage.getItem('library.files.workspace');
   const writable=roots.filter((r:any)=>r.host_id==='mac'&&r.access==='write');
   const covers=(r:any)=>typeof folder==='string'&&(r.path===folder||folder.startsWith(r.path.replace(/\/$/,'')+'/'));
   let root=writable.find((r:any)=>r.id===current?.root_id)||writable.filter(covers).sort((a:any,b:any)=>b.path.length-a.path.length)[0]||writable.find((r:any)=>r.id===preferred)||writable[0];
   if(!root){
    const path=window.prompt('Folder for your new note');if(!path?.trim())return;
    root=(await api('/api/files/roots',{path:path.trim(),host_id:'mac',access:'write'})).root;
   }
   const directory=covers(root)?folder.slice(root.path.length).replace(/^\//,''):'';
   for(let index=1;;index++){
    const title=index===1?'New note.md':'New note '+index+'.md';
    const path=[directory,title].filter(Boolean).join('/');
    try{await api('/api/files/create',{root_id:root.id,path,type:'file'})}
    catch(error){if(error instanceof ApiError&&error.code==='destination_exists')continue;throw error}
    window.dispatchEvent(new CustomEvent('library-files-moved',{detail:{moves:[],touched:[root.id+'\n'+directory],deleted:[]}}));
    open({kind:'file',host_id:'mac',root_id:root.id,path:root.path.replace(/\/$/,'')+'/'+path,title},'tab',groupId);break;
   }
  }catch(error){notify((error as Error).message)}
 }
 const paneOpenItems=(groupId:string,x:number,y:number,dismiss:()=>void):MenuItem[]=>[
  {id:'open-group',content:<MenuFlyout label="Open tab group">
   {groupChoices.length?groupChoices.map(({id,label,saved})=><button role="menuitem" key={id} onClick={()=>{dismiss();openGroup(id,groupId)}}>{label}{saved&&<small>Closed</small>}</button>):<span className="empty-note">No tab groups yet</span>}
  </MenuFlyout>},
  command('note','Create new note',()=>{dismiss();void createNote(groupId)},{icon:<FileText size={14}/>}),
  command('group','Create tab group',()=>{const pane=dock.current?.groups.find(g=>g.id===groupId);dismiss();if(pane)groupPaneTabs(pane)}),
  ...directions.map(([destination,label])=>command(destination,label,()=>{dismiss();newChat(groupId,destination,{x,y})})),
  command('history','Open chat…',()=>{dismiss();showHistory(groupId)}),
  command('files','Files',()=>{dismiss();open({kind:'files',title:'Files'},'tab',groupId)}),
  command('file','Open file',()=>{
   dismiss();
   dock.current?.groups.find(pane=>pane.id===groupId)?.api.setActive();
   setMode('files');setSidebar(true);
   requestAnimationFrame(()=>document.querySelector<HTMLInputElement>('.sidebar input[aria-label="Open file or folder path"]')?.focus());
  }),
  command('folder','Add folder to Files',()=>{
   dismiss();
   dock.current?.groups.find(pane=>pane.id===groupId)?.api.setActive();
   setMode('files');setSidebar(true);
   requestAnimationFrame(()=>document.querySelector<HTMLInputElement>('.sidebar input[aria-label="Open file or folder path"]')?.focus());
  },{icon:<Folder size={14}/>})
 ];
 const addItems:MenuItem[]=addState?.pick?[
  command('claude','Claude Code',()=>{setAdd(null);newChat(addState.groupId,addState.destination,undefined,'claude')},{icon:<MessageSquare size={14}/>}),
  command('codex','Codex',()=>{setAdd(null);newChat(addState.groupId,addState.destination,undefined,'codex')},{icon:<MessageSquare size={14}/>})
 ]:addState?paneOpenItems(addState.groupId,addState.x,addState.y,()=>setAdd(null)):[];
 const paneItems:MenuItem[]=menuState?.pane&&panel?[
  ...paneOpenItems(panel.group.id,menuState.x,menuState.y,closeMenu),
  command('group-pane','Create group from all tabs in pane',menuAction(()=>groupPaneTabs(panel.group,[...panel.group.panels],true)),{separator:true}),
  command('tab-groups','Tab groups',menuAction(()=>setCatalog(true))),
  command('maximize',dock.current!.hasMaximizedGroup()?'Restore pane':'Maximize pane',
   menuAction(()=>dock.current!.hasMaximizedGroup()?dock.current!.exitMaximizedGroup():dock.current!.maximizeGroup(panel)),
   {icon:dock.current!.hasMaximizedGroup()?<Minimize2 size={14}/>:<Maximize2 size={14}/>}),
  {id:'arrange',content:<MenuFlyout label="Arrange automatically"><OrderedMenu name="arrange" items={[
   command('provider','By agent and files',menuAction(()=>{void groupTabs('provider')})),
   command('project','Chats by project',menuAction(()=>{void groupTabs('project')})),
   command('project-files','Chats and files by project',menuAction(()=>{void groupTabs('project',true)})),
   command('custom','Custom…',menuAction(()=>{setArrangementError('');setCustom('')}),{disabled:arranging})
  ]}/></MenuFlyout>}
 ]:[];
 const tabItems:MenuItem[]=[];
 if(menuState&&!menuState.pane&&menuState.resource){
  const resource=menuState.resource as Resource;
  if(panel){
   tabItems.push(
    command('group-tab','New group with this tab',menuAction(()=>groupPaneTabs(panel.group,[panel]))),
    command('group-pane','New tab group from pane',menuAction(()=>groupPaneTabs(panel.group)))
   );
   if(groupChoices.length)tabItems.push({id:'add-group',content:<MenuFlyout label="Add tab to group">
    {groupChoices.map(item=>
      <button role="menuitem" key={item.id} onClick={menuAction(()=>{
       const target=openGroup(item.id,panel.group.id);
       if(!target)return;
       const {pane,group}=target;
       if(panel.group!==pane)panel.api.moveTo({group:pane});
       dock.current!.addPanelToTabGroup({groupId:pane.id,tabGroupId:group.id,panelId:panel.id});
      })}>{item.label}</button>)}
   </MenuFlyout>});
   if(dock.current!.getTabGroupForPanel({groupId:panel.group.id,panelId:panel.id}))
    tabItems.push(command('ungroup','Remove tab from group',menuAction(()=>dock.current!.removePanelFromTabGroup({groupId:panel.group.id,panelId:panel.id}))));
  }
  const otherPanes=dock.current?.groups.filter(g=>g.id!==panel?.group.id)||[];
  if(otherPanes.length>Number(!panel))tabItems.push({id:'move-pane',content:<MenuFlyout label="Move to pane">
   {otherPanes.map(g=><button role="menuitem" key={g.id} onClick={menuAction(()=>panel?panel.api.moveTo({group:g}):open(resource,'tab',g.id))}>{g.activePanel?.api.title||'Empty pane'}</button>)}
  </MenuFlyout>});
  if(resource.kind==='chat'&&resource.key){
   const key=resource.key;
   tabItems.unshift(
    command('copy-path','Copy chat path',menuAction(()=>{void copySessionReference('transcript_path',key,notify);})),
    command('copy-id','Copy session ID',menuAction(()=>{void copySessionReference('session_id',key,notify);})),
    command('copy-link','Copy chat link',menuAction(()=>{void copySessionReference('chat_link',key,notify);}))
   );
  }
  if(resource.kind==='file')tabItems.unshift(command('copy-path','Copy Path',menuAction(()=>{
   void (async()=>{
    const path=resource.path||(await resolveFile(resource)).path;
    if(!path)throw Error('The selected tab has no file path.');
    await navigator.clipboard.writeText(path);notify('Path copied');
   })().catch(error=>notify(error.message||'Clipboard is unavailable'));
  })));
  for(const item of menuState.actions||[])tabItems.push(command('action:'+item.label,item.label,menuAction(item.run),{disabled:item.disabled}));
  for(const [dest,label] of directions)tabItems.push(command(dest,label,menuAction(()=>open(resource,dest,panel?.group.id)),{separator:dest==='right'&&!!tabItems.length}));
  if(resource.kind==='url'||resource.kind==='file')tabItems.push(command('external','Open in Default Browser',menuAction(()=>open(resource,'default-browser-window',panel?.group.id))));
  if(resource.kind!=='url')tabItems.push(command('new-window','Open in new window',menuAction(()=>open(resource,'browser-window',panel?.group.id)),{separator:true}));
  if(windows.length)for(const move of panel?[false,true]:[false]){
   const label=move?'Move to existing window':'Open in existing window';
   tabItems.push({id:move?'move-window':'existing-window',content:<MenuFlyout label={label}>
    {windows.map(w=><button role="menuitem" key={w.id} onClick={menuAction(()=>transfers.current?.offer(w.id,resource,menuState.panelId,move||resource.kind==='chat'&&!!panel))}>{w.title}</button>)}
   </MenuFlyout>});
  }
 }
 return <WorkbenchContext.Provider value={{data:data??savedList??null,stateError:error,accounts,pendingNoticeAccounts,hosts,runs,attention,liveSessions,preferences,open:openPage,notify,reportPlaceProblem,refresh,setPreferences:patch=>setPrefs(p=>({...p,...patch})),updateTitle,history:(panelId:string)=>showHistory(undefined,panelId),replace:replaceChat,renameChat:async(key:string,title:string)=>{const value=await api('/api/chat_state',{action:'rename',key,title});await refresh();return value.title}}}><ShellContext.Provider value={{showGroups:()=>setCatalog(true),groupChoices:utilityGroups,menu:showMenu,newChat,history:showHistory,navigate,canNavigate,navRevision}}>
 <FloatingCommandCenter/><PathContextMenu/><SeenReporter dock={dock} active={active} groups={groupCount}/><div className={'app '+(utilityWindow?'utility-window sidebar-hidden':!sidebar?'sidebar-hidden':'')} style={{'--sidebar-width':width+'px'} as any}>
  {!utilityWindow&&<ActivityRail mode={mode} sidebar={sidebar} onSelect={next=>{if(next==='search'){setSidebar(true);setMode('search');setTimeout(()=>window.dispatchEvent(new Event('library-search')),0);return;}setSidebar(!(sidebar&&(mode===next||next==='chats'&&mode==='search')));setMode(next)}}/>}
  {sidebar&&!utilityWindow&&<><Sidebar mode={mode} setMode={setMode} folderMention={folderMention} onContext={showMenu} onDismiss={()=>setSidebar(false)}/><button className="sidebar-scrim" aria-label="Dismiss navigation overlay" onClick={()=>setSidebar(false)}/></>}
  {sidebar&&!utilityWindow&&<div role="separator" aria-label="Resize navigation" aria-orientation="vertical" className="sidebar-resizer" onPointerDown={resize} tabIndex={0} onKeyDown={e=>{if(e.key==='ArrowLeft')setWidth(w=>Math.max(210,w-20));if(e.key==='ArrowRight')setWidth(w=>Math.min(430,w+20));}}/>}
  <main className="workspace">
   {error&&!sidebar&&<DismissibleError key={error} className="connection-error" message={error}><button onClick={refresh}>Retry connection</button></DismissibleError>}
   {narrow&&paneOptions.length>1&&<div className="narrow-pane-selector"><label>Pane <select aria-label="Active pane" value={active?.group?.id||''} onChange={e=>{const group=dock.current?.groups.find(g=>g.id===e.target.value);if(group?.activePanel){group.activePanel.api.setActive();narrowController.current?.activate(group.activePanel);}}}>{paneOptions.map((g,i)=><option value={g.id} key={g.id}>{i+1} · {g.title}</option>)}</select></label></div>}
   <div className="workbench-canvas" onDoubleClickCapture={e=>{
    const chip=(e.target as HTMLElement).closest('.dv-tab-group-chip');
    chip?.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:e.clientX,clientY:e.clientY}));
   }} onDragOverCapture={e=>{
    if(e.dataTransfer.types.includes('application/library-resource')&&(e.target as HTMLElement).closest('.dv-tab-group-chip,.dv-tab--grouped'))e.preventDefault()
   }} onDropCapture={e=>{
    const target=(e.target as HTMLElement).closest('.dv-tab-group-chip,.dv-tab--grouped');
    const raw=e.dataTransfer.getData('application/library-resource');
    if(!target||!raw)return;
    const transfer=e.dataTransfer.getData('application/library-transfer');
    let r:Resource,panelId:string|undefined;
    try{
     if(transfer){
      const dragged=JSON.parse(transfer);
      if(dragged.source!==windowId.current)return;
      panelId=dragged.panelId;
     }
     r=JSON.parse(raw);if(!panelId&&!['chat','file','url'].includes(r?.kind))return;
    }catch{return}
    const chip=target.matches('.dv-tab-group-chip');
    const tab=chip?target.nextElementSibling:target;
    const member=dock.current?.getPanel(tab?.querySelector<HTMLElement>('[data-panel-id]')?.dataset.panelId||'');
    if(!member)return;
    const pane=member.group,group=dock.current!.getTabGroupForPanel({groupId:pane.id,panelId:member.id});
    if(!group||(!chip&&panelId&&group.containsPanel(panelId)))return;
    e.preventDefault();e.stopPropagation();
    const panel=panelId?dock.current!.getPanel(panelId):open(r,'tab',pane.id);
    if(!panel)return;
    if(panel.group!==pane)panel.api.moveTo({group:pane});
    const bounds=target.getBoundingClientRect();
    const index=chip?undefined:group.panelIds.indexOf(member.id)+Number(e.clientX>bounds.left+bounds.width/2);
    dock.current!.addPanelToTabGroup({groupId:pane.id,tabGroupId:group.id,panelId:panel.id,index});
    group.expand();panel.api.setActive();setHistory(null);setHistoryDragging(false);
   }}>
    {!groupCount&&<SecondaryToggle float/>}
    <DockviewReact tabGroupColors={groupColors} className="dockview-theme-workbench" components={{resource:Panel}} defaultTabComponent={Tab} rightHeaderActionsComponent={GroupActions} onReady={ready} getTabGroupChipContextMenuItems={({tabGroup,group,event})=>[{component:({close})=><TabGroupEditor group={tabGroup} colors={groupColors} close={()=>{
     close();
     const target=event.target as HTMLElement|null;
     target?.closest<HTMLElement>('.dv-tab-group-chip')?.focus({preventScroll:true});
    }} onDissolve={()=>dissolveGroup(group.id,tabGroup)} onCloseGroup={()=>closeGroup(group.id,tabGroup.id)}/> }]} watermarkComponent={Welcome} disableFloatingGroups={false}/>
   </div>
  </main>
  <NotificationsPanel/>
 </div>
 {popup&&<UtilityPopup resource={popup} dismiss={closePopup}/>}
 <NotificationHost status={toast} dismissStatus={()=>setToast(null)} openPane={()=>openPage({kind:'notifications',title:'Notifications'},'tab')}/>
 {addState&&<><div className="menu-backdrop" onPointerDown={()=>setAdd(null)}/><div ref={addMenuRef} className="context-menu reorderable-menu" role="menu" aria-label={addState.pick?'New chat':'Open in this pane'} style={{left:addState.x,top:addState.y}}><OrderedMenu key={String(!!addState.pick)} name={addState.pick?'provider':'plus'} first={addState.pick?undefined:'open-group'} items={addItems}/></div></>}
 {menuState&&<><div className="menu-backdrop" onPointerDown={closeMenu}/><div ref={contextMenuRef} className="context-menu reorderable-menu" role="menu" aria-label={menuState.pane?'Pane options':'Tab actions'} style={{left:menuState.x,top:Math.max(12,menuState.y)}}>
  <OrderedMenu key={String(menuState.pane)} name={menuState.pane?'pane':panel?'tab':'resource'} first={menuState.pane?'open-group':'copy-path'} items={menuState.pane?paneItems:tabItems}/>
 </div></>}
 {custom!==null&&<div className="dialog-backdrop arrangement-backdrop" onPointerDown={()=>{if(!arranging)setCustom(null)}}><form className="arrangement-dialog" aria-labelledby="arrangement-title" aria-modal="true" role="dialog" onPointerDown={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()} onKeyDown={e=>{if(e.key==='Escape'&&!arranging)setCustom(null)}} onSubmit={async e=>{
  e.preventDefault();if(arranging||!custom.trim())return;setArrangementError('');setArranging(true);
  try{await arrangeByRequest(dock.current!,custom,latestData.current,groupColors.map(c=>c.id));setCustom(null)}
  catch(error){setArrangementError((error as Error).message)}finally{setArranging(false)}
 }}>
  <h2 id="arrangement-title">Arrange open tabs</h2>
  <label htmlFor="arrangement-request">How should the tabs be grouped?</label>
  <textarea id="arrangement-request" autoFocus required value={custom} disabled={arranging} onChange={e=>setCustom(e.target.value)} placeholder="Keep each project task in one pane."/>
  <small>{paneBudget(dock.current!)===1?'Sonnet will use one pane.':`Sonnet will use up to ${paneBudget(dock.current!)} panes at this window size.`}</small>
  {arrangementError&&<p className="arrangement-error" role="alert">{arrangementError}</p>}
  <footer><button type="button" disabled={arranging} onClick={()=>setCustom(null)}>Cancel</button><button type="submit" className="primary" disabled={arranging||!custom.trim()}>{arranging?'Arranging…':'Arrange tabs'}</button></footer>
 </form></div>}
 {groupPicker&&dock.current&&<GroupPicker api={dock.current} {...groupPicker} colors={[...groupColors].sort((a,b)=>Number(b.id===groupPicker.color)-Number(a.id===groupPicker.color))} onClose={()=>setGroupPicker(null)}/>}
 {catalog&&<div className="dialog-backdrop" onPointerDown={()=>setCatalog(false)}><div className="history-dialog" role="dialog" aria-label="Tab groups" onPointerDown={e=>e.stopPropagation()} onKeyDown={e=>{if(e.key==='Escape')setCatalog(false)}}>
  <div className="history-search"><strong>Tab groups</strong><button autoFocus onClick={()=>setCatalog(false)}>Done</button></div>
  <div className="group-directory">{openGroups.map(({pane,group})=><div key={tabGroupId(group)}><details><summary>{group.label} · {group.size} open tabs</summary><ul>{group.panelIds.map(id=><li key={id}>{dock.current?.getPanel(id)?.api.title}</li>)}</ul></details><button onClick={()=>{openGroup(tabGroupId(group));setCatalog(false)}}>Show</button><button onClick={()=>closeGroup(pane.id,group.id)}>Close group</button></div>)}
  {savedGroups.map(saved=><div key={saved.id}><details><summary>{saved.label} · {saved.tabs.length} saved tabs</summary><ul>{saved.tabs.map((tab,i)=><li key={i}>{tab.title}</li>)}</ul></details><button onClick={()=>{openGroup(saved.id);setCatalog(false)}}>Reopen</button><button onClick={()=>forgetArchive(saved.id)}>Delete group</button></div>)}
  {!groupChoices.length&&<p>No tab groups yet.</p>}</div>
 </div></div>}

 {historyState&&<div className="dialog-backdrop" style={historyDragging?{opacity:0,pointerEvents:'none'}:undefined} onPointerDown={()=>setHistory(null)}><div className="history-dialog" role="dialog" aria-modal="true" aria-label="Conversation history" onPointerDown={e=>e.stopPropagation()}><div className="history-search"><Search size={18}/><input autoFocus placeholder="Find a conversation…" aria-label="Find a conversation" value={historyQuery} onChange={e=>setHistoryQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Escape')setHistory(null);}}/><IconButton label="Close history" onClick={()=>setHistory(null)}><X size={17}/></IconButton></div><div className="history-providers" role="group" aria-label="Filter history by agent">{[['','All agents'],['codex','Codex'],['claude','Claude']].map(([value,label])=><button key={value} aria-pressed={historyProvider===value} onClick={()=>setHistoryProvider(value)}>{label}</button>) }<select aria-label="Filter by workspace" value={workspace} onChange={e=>setWorkspace(e.target.value)}><option value="">All workspaces</option>{Array.from(new Set<string>((data?.chats||[]).map(c=>c.cwd).filter(Boolean))).sort().map(path=><option key={path} value={path}>{path}</option>)}</select></div><div className="history-list">{filteredHistory.length===0&&<p className="empty-note" role="status">No matching conversations.</p>}{filteredHistory.map(c=><button key={c.key} draggable onDragStart={e=>{e.dataTransfer.setData('application/library-resource',JSON.stringify({kind:'chat',key:c.key,title:c.title,meta:c}));e.dataTransfer.effectAllowed='copyMove';setHistoryDragging(true);}} onDragEnd={()=>setHistoryDragging(false)} onClick={()=>pickHistory(c)}><MessageSquare size={16}/><span>{c.title}<small>{providerLabel(c)}{c.cwd?' · '+c.cwd:''}</small></span><time>{relativeDate(c.ts_last)}</time></button>)}</div></div></div>}
 </ShellContext.Provider></WorkbenchContext.Provider>;
}
