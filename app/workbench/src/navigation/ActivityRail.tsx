import {useEffect,useRef,useState} from 'react';
import {Activity,ChevronRight,Files,ListTodo,Search,MessageSquare,Settings,UserRound} from 'lucide-react';
import {useWorkbench} from '../state/context';
import {NotificationBell} from '../notifications/NotificationBell';
import './activity-rail.css';
import {CommandCenterButton} from './CommandCenter';

const views=[{id:'chats',label:'Chats',Icon:MessageSquare},{id:'files',label:'Explorer',Icon:Files},{id:'live',label:'Live',Icon:Activity},{id:'search',label:'Search chats',Icon:Search},{id:'tasks',label:'Tasks',Icon:ListTodo}];

export function ActivityRail({mode,sidebar,onSelect}:{mode:string;sidebar:boolean;onSelect:(id:string)=>void}){
 const {open,preferences}=useWorkbench();
 const visibility=preferences.iconBar||'visible';
 const shell=useRef<HTMLDivElement>(null);
 const [touchOpen,setTouchOpen]=useState(false);
 useEffect(()=>{
  if(!touchOpen)return;
  const dismiss=()=>setTouchOpen(false);
  const outside=(event:MouseEvent)=>{
   if(!shell.current?.contains(event.target as Node))dismiss();
  };
  window.addEventListener('click',outside,true);
  window.addEventListener('blur',dismiss);
  return ()=>{
   window.removeEventListener('click',outside,true);
   window.removeEventListener('blur',dismiss);
  };
 },[touchOpen]);
 if(visibility==='hidden')return <CommandCenterButton hideTrigger/>;
 const autoHide=visibility==='autoHide';
 return <div ref={shell} className={'activity-rail-shell'+(autoHide?' auto-hide':'')+(touchOpen?' touch-open':'')}>
  {autoHide&&<>
   <span className="activity-rail-edge" aria-hidden="true"/>
   <button type="button" className="activity-rail-reveal" aria-label="Show activity bar" onClick={()=>setTouchOpen(true)}><ChevronRight size={16}/></button>
  </>}
  <nav aria-label="Activity bar" className="activity-rail" onClickCapture={event=>{
   if(touchOpen&&(event.target as Element).closest('button'))setTouchOpen(false);
  }}>
  {views.map(({id,label,Icon})=><button key={id} aria-label={label} title={label} aria-pressed={sidebar&&(mode===id||id==='chats'&&mode==='search')} onClick={()=>onSelect(id)}><Icon size={18}/></button>)}
  <CommandCenterButton/>
  <span className="rail-spacer"/>
  <NotificationBell/>
  <button aria-label="Profile and connected accounts" title="Profile and connected accounts" onClick={()=>open({kind:'settings',title:'Accounts',meta:{settingsTab:'Accounts'}},'tab')}><UserRound size={18}/></button>
  <button aria-label="Settings" title="Settings" onClick={()=>open({kind:'settings',title:'Settings',meta:{settingsTab:'Appearance'}},'tab')}><Settings size={18}/></button>
  </nav>
 </div>;
}
