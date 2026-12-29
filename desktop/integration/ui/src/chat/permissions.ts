// Permission choices, as the server lists them in its capabilities. The names follow Claude Code and Codex.
export type Permission={id:string;name:string;hint:string};
const choices:Record<string,Permission[]>={
 claude:[
  {id:'ask',name:'Ask me',hint:'Asks before edits and most commands.'},
  {id:'edits',name:'Accept edits',hint:'Edits files without asking. Still asks for most commands.'},
  {id:'auto',name:'Auto',hint:'Works without asking. A safety check stops risky steps.'},
  {id:'plan',name:'Plan',hint:'Makes a plan and asks before changing anything.'},
  {id:'full',name:'Full access',hint:'Never asks.'},
 ],
 codex:[
  {id:'ask',name:'Ask me',hint:'Works in this folder. Asks before going outside it or online.'},
  {id:'auto',name:'Auto',hint:'Works in this folder. A safety check decides anything beyond it.'},
  {id:'full',name:'Full access',hint:'Never asks. Can change anything on this computer.'},
  {id:'read',name:'Read only',hint:'Reads files. Asks before any change.'},
 ],
};
export const permissionName=(provider:string,id:string)=>choices[provider]?.find(choice=>choice.id===id)?.name||'';
export const permissionChoices=(provider:string,offered:unknown):Permission[]=>
 Array.isArray(offered)?(choices[provider]||[]).filter(choice=>offered.includes(choice.id)):[];

// The default from Settings, unless the folder has its own approval rule. Same rule as Broker.policy on the server,
// which also resolves the folder; a path that starts with ~ is left to it when folders have rules.
export function defaultPermission(config:any,provider:string,cwd=''):string{
 const rules=(config?.workspace_rules||[]).filter((rule:any)=>rule?.path&&typeof rule.auto_approve_tools==='boolean');
 const ruled=rules.some((rule:any)=>{const path=String(rule.path).replace(/\/+$/,'');return path&&(cwd===path||cwd.startsWith(path+'/')||cwd.startsWith('~'))});
 const value=ruled?'':config?.default_permissions?.[provider];
 return (choices[provider]||[]).some(choice=>choice.id===value)?value:'';
}

export type Rules={permissions:string;permissions_choice:string;message:string};
// The rules a run is under and the chat's own choice, from its record or a newer event. Undefined for a server without them.
export function runRules(state:{run:any;events:{seq:number;event:string;data:any}[]}):Rules|undefined{
 const event=state.events.filter(e=>e.event==='permissions').at(-1),record=event&&event.seq>(state.run?.last_seq??0)?event.data:state.run;
 if(typeof record?.permissions!=='string'||typeof record.permissions_choice!=='string')return undefined;
 return {permissions:record.permissions,permissions_choice:record.permissions_choice,message:event?.data.message||''};
}
