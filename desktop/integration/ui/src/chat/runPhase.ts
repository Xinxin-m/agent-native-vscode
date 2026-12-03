export function runPhase(run:any,events:any[]=[],awaiting=false,fallback='Ready'){
 const done=[...events].reverse().find(e=>e.event==='done');const status=done?.data?.status||(done&&!['completed','complete','failed','error','interrupted','cancelled','canceled','stopped'].includes(run?.status)?undefined:run?.status);
 const compacted=events.some(e=>e.event==='compacted'||(e.event==='provider_event'&&e.data?.event?.type==='system'&&e.data.event.subtype==='compact_boundary'));
 if(['failed','error'].includes(status))return 'Failed';if(['interrupted','cancelled','canceled','stopped'].includes(status))return 'Stopped';
 if(['completed','complete'].includes(status))return compacted&&!events.some(e=>e.event==='auto_compact')?'Compacted':'Finished';
 if(awaiting||['awaiting_approval','awaiting_input','waiting_approval','waiting_input'].includes(status))return 'Waiting for you';
 if(status==='remote_idle')return 'Remote Control connected';if(status==='interrupting')return 'Stopping';if(status==='queued')return 'Queued';
 const stall=[...events].reverse().find(e=>e.event==='state'&&typeof e.data?.stalled==='boolean');
 if((stall&&(!Number.isFinite(run?.last_seq)||stall.seq>run.last_seq)?stall.data.stalled:run?.stalled)===true)return 'Stalled';
 const native=[...events].reverse().find(e=>e.event==='provider_event'&&e.data?.event?.type==='system'&&e.data.event.subtype==='status')?.data?.event;
 const phaseEvent=[...events].reverse().find(e=>e.event==='state'&&e.data?.phase);
 // A snapshot's journal cursor can advance even when its phase has not changed.
 const useEvent=phaseEvent&&(!run?.phase||phaseEvent.data.phase===run.phase||!Number.isFinite(run.last_seq)||phaseEvent.seq>=run.last_seq);
 const phase=useEvent?phaseEvent.data:run;
 if(phase?.phase==='background'){
  const count=phase.background?.length||0;
  return count>1?count+' background tasks running':'Background task running';
 }
 if(phase?.phase==='idle'){
  const cutoff=useEvent?phaseEvent.seq:run.last_seq;
  const phaseIndex=phaseEvent?events.lastIndexOf(phaseEvent):-1;
  const hasNewWork=events.some((event,index)=>{
   const newer=Number.isFinite(cutoff)&&Number.isFinite(event.seq)?event.seq>cutoff:
    phaseIndex>=0&&index>phaseIndex;
   if(!newer)return false;
   if(['start','steered','delta','tool'].includes(event.event))return true;
   if(event.event!=='provider_event')return false;
   const provider=event.data?.event;
   return provider?.method==='turn/started'||(provider?.type==='stream_event'&&!provider.parent_tool_use_id&&
    ['message_start','content_block_start','content_block_delta'].includes(provider.event?.type));
  });
  if(!hasNewWork)return 'Finished';
 }
 if(native?.status==='compacting'||(run?.operation==='compact'&&!compacted))return 'Compacting';
 if(['running','starting','waiting'].includes(status))return 'Thinking';
 return fallback;
}
