import React,{useState} from 'react';
import {Flag} from 'lucide-react';
import {api} from '../api/client';
import {useWorkbench} from '../state/context';

/** A server older than 2026-12-03 sends no `flagged` on its rows; its flag controls stay hidden until it restarts. */
export function flagsAvailable(data:any){return Boolean(data?.chats?.some((chat:any)=>'flagged' in chat));}

/** Flag state is the server's (data/chat_flags.json via /api/chat_state); a click shows the new state at once and the next state read confirms it. */
export function useFlags(){
 const wb=useWorkbench(),[pending,setPending]=useState<Record<string,boolean>>({});
 const isFlagged=(chat:any)=>chat.key in pending?pending[chat.key]:Boolean(chat.flagged);
 async function toggle(chat:any){
  const next=!isFlagged(chat);setPending(v=>({...v,[chat.key]:next}));
  try{await api('/api/chat_state',{keys:[chat.key],action:next?'flag':'unflag'});await wb.refresh();}
  catch(error){wb.notify(error instanceof Error?error.message:String(error));}
  finally{setPending(({[chat.key]:_,...rest})=>rest);}
 }
 return {isFlagged,toggle};
}

export function FlagIcon({on,size=14}:{on:boolean;size?:number}){return <Flag size={size} fill={on?'currentColor':'none'} aria-hidden="true"/>;}
