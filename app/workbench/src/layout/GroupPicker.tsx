import {useState} from 'react';
import type {DockviewApi} from 'dockview-react';

export function GroupPicker({api,paneId,initial,name,colors,onClose,wholePane=false}:{api:DockviewApi,paneId:string,initial:string[],name:string,wholePane?:boolean,colors:{id:string,label:string,value:string}[],onClose:()=>void}){
 const [label,setLabel]=useState(name),[color,setColor]=useState(colors[0].id),[selected,setSelected]=useState(new Set(initial));
 const panes=[...api.groups].sort((a,b)=>Number(b.id===paneId)-Number(a.id===paneId));
 function toggle(ids:string[],add:boolean){setSelected(previous=>{const next=new Set(previous);for(const id of ids){if(add)next.add(id);else next.delete(id)}return next})}
 function create(){
  const pane=api.groups.find(g=>g.id===paneId),members=wholePane?[...(pane?.panels||[])]:panes.flatMap(p=>p.panels).filter(p=>selected.has(p.id));
  if(!pane||!members.length||!label.trim())return;
  const group=api.createTabGroup({groupId:pane.id,label:label.trim(),color});
  for(const panel of members){
   if(panel.group!==pane)panel.api.moveTo({group:pane});
   api.addPanelToTabGroup({groupId:pane.id,tabGroupId:group.id,panelId:panel.id});
  }
  members[0].api.setActive();onClose();
 }
 return <div className="dialog-backdrop" onPointerDown={onClose}><form className="history-dialog tab-group-picker" role="dialog" aria-modal="true" aria-label="Create tab group" onPointerDown={e=>e.stopPropagation()} onKeyDown={e=>{if(e.key==='Escape')onClose()}} onSubmit={e=>{e.preventDefault();create()}}>
 <input aria-label="Group name" value={label} onChange={e=>setLabel(e.target.value)} autoFocus onFocus={e=>e.target.select()}/>
 <div className="group-palette">{colors.map(c=><button key={c.id} type="button" aria-label={c.label} title={c.label} aria-pressed={color===c.id} style={{background:c.value}} onClick={()=>setColor(c.id)}/>)}</div>
 {!wholePane&&<><button type="button" className="select-active-tabs" onClick={()=>setSelected(new Set(panes.flatMap(p=>p.activePanel?[p.activePanel.id]:[])))}>Select active tabs</button>
 <div className="group-pane-list">{panes.map(pane=><fieldset key={pane.id}><legend><label><input type="checkbox" checked={pane.panels.every(p=>selected.has(p.id))} ref={el=>{if(el)el.indeterminate=pane.panels.some(p=>selected.has(p.id))&&!pane.panels.every(p=>selected.has(p.id))}} onChange={e=>toggle(pane.panels.map(p=>p.id),e.target.checked)}/>{pane.id===paneId?'Current pane':'Pane '+(api.groups.indexOf(pane)+1)}</label></legend>
 {pane.panels.map(panel=><label key={panel.id}><input type="checkbox" checked={selected.has(panel.id)} onChange={e=>toggle([panel.id],e.target.checked)}/>{panel.api.title}{panel===pane.activePanel&&<small>Active</small>}</label>)}</fieldset>)}</div></>}
 <footer><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={!selected.size||!label.trim()}>Create group</button></footer></form></div>
}
