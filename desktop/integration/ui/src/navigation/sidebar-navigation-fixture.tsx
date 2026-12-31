// @ts-nocheck
import React,{useState} from "react";import{createRoot}from"react-dom/client";import{Sidebar}from"./Sidebar";import{WorkbenchContext}from"../state/context";import"../theme.css";import"../native/native.css";
const chats=Array.from({length:6},(_,i)=>({key:`c${i}`,title:`Chat ${i}`,source:i<3?"codex":"claude",ts_last:new Date(Date.now()-i*1000).toISOString()}));
import {NotificationsSidebar} from '../notifications/NotificationsPage';
import {noteServerState} from '../api/client';import {startFeed,poll} from '../notifications/feed';
const bell=location.search.includes('bell');
const approval={id:'broker:r1:17',source:'agent',kind:'approval',title:'Allow this command?',body:'npm test',chat_title:'Test chat',chat_key:'codex-test',run_id:'r1',state:'open',options:['Allow','Deny'],needs_answer:true,seen:true,at:Date.now()/1000};
window.reloadFeed=()=>poll(true);
const nested=location.search.includes('nested');
const data={chats,projects:{projects:[{id:"p",name:"Project"}],assignments:Object.fromEntries(chats.map(c=>[c.key,"p"]))}};
window.calls=[];window.liveCalls=0;window.holdLive=false;window.confirm=()=>true;
window.libraryRpc=async(action,args)=>{if(action!=="api")return;window.calls.push([args.path,args.body]);
if(args.path==='/api/notifications'){
 if(window.offline)throw Error('offline');
 return {revision:String(window.done),items:window.done?[]:[approval,{...approval,id:'notice:other'},{...approval,id:'broker:old:1',state:'answered'}]};
}
if(args.path==='/api/notifications/act'){window.done=true;return {ok:true,item:{...approval,state:'answered'}};}
if(args.path==="/api/live"){window.liveCalls++;if(window.holdLive)return new Promise(()=>{});return {sessions:[{id:"live1",alive:true,observed_at:Date.now()/1000,chat_key:"c0",name:"Live fixture",status:"working"}],nodes:[]}};if(args.path==="/api/tasks")return {tasks:[],managed_projects:nested?[{id:"root",name:"Agent Setup"},{id:"p",name:"Library Code",parent_id:"root"}]:[{id:"p",name:"Project"}]};if(args.path==="/api/delete_chat")return new Promise((resolve,reject)=>window.rejectDelete=reject);if(args.path==="/api/project_catalog"&&args.body.preview)return{ok:true,revision:"r1",preview:{destinations:{Unassigned:6}}};return {ok:true};};
function Fixture(){const [mode,setMode]=useState("chats");const value={data,preferences:{},runs:[],attention:[],liveSessions:[],hosts:[],open:r=>window.opened=r,refresh:async()=>{},notify:s=>window.notice=s};return <WorkbenchContext.Provider value={value}>{bell?<NotificationsSidebar/>:<Sidebar mode={mode} setMode={setMode} onContext={()=>{}} hideFiles/>}</WorkbenchContext.Provider>};if(bell){noteServerState({chats:[]});startFeed();}if(!nested)localStorage.setItem("workbench-projects",JSON.stringify({p:true}));createRoot(document.getElementById("root")).render(<Fixture/>);
