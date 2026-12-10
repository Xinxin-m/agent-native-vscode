import {useLayoutEffect,useRef,useState,type CSSProperties} from 'react';
import {Check} from 'lucide-react';
import type {ITabGroup} from 'dockview-react';
import './tab-group-editor.css';

type Color={id:string;value:string;label:string};
export function TabGroupEditor({group,colors,close,onDissolve,onCloseGroup}:{
 group:ITabGroup;colors:Color[];close:()=>void;onDissolve:()=>void;onCloseGroup:()=>void;
}){
 const input=useRef<HTMLInputElement>(null);
 const [name,setName]=useState(group.label);
 const [color,setColor]=useState(group.color||colors[0]?.id);
 useLayoutEffect(()=>{input.current?.focus();input.current?.select()},[]);
 return <form aria-label="Edit tab group" role="dialog" className="tab-group-editor"
  onSubmit={event=>{event.preventDefault();if(!name.trim()){input.current?.focus();return}group.setLabel(name.trim());close()}}
  onKeyDown={event=>{event.stopPropagation();if(event.key==='Escape'){event.preventDefault();close()}}}>
  <input ref={input} aria-label="Group name" value={name}
   onChange={event=>setName(event.target.value)}/>
  <button className="tab-group-save" type="submit" title="Save name" aria-label="Save name" disabled={!name.trim()}><Check size={14}/></button>
  <div className="tab-group-palette" role="group" aria-label="Group color">
   {colors.map(choice=><button key={choice.id} type="button" aria-label={choice.label} title={choice.label}
    aria-pressed={choice.id===color} style={{'--group-swatch':choice.value} as CSSProperties}
    onClick={()=>{group.setColor(choice.id);setColor(choice.id)}}/>)}
  </div>
  <button type="button" title="Keep the tabs open" onClick={()=>{close();onDissolve()}}>Dissolve group</button>
  <button type="button" title="Save the group and close its tabs" onClick={()=>{close();onCloseGroup()}}>Close group</button>
 </form>;
}

export function tabGroupKeyboardMenu(event:KeyboardEvent){
 const target=event.target;
 if(!(target instanceof HTMLElement)||!target.classList.contains('dv-tab-group-chip')||
  (event.key!=='ContextMenu'&&!(event.shiftKey&&event.key==='F10')))return;
 event.preventDefault();
 event.stopPropagation();
 const bounds=target.getBoundingClientRect();
 target.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:bounds.left,clientY:bounds.bottom}));
}
