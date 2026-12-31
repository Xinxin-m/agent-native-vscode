import type {Resource} from '../state/types';
import type {ConversationState} from '../state/conversations';

// A plain new chat that has not started a run. "New chat" focuses it in the current pane instead of opening another.
export const isPlainNewChat=(r:Resource)=>r.kind==='chat'&&!!r.draftId&&!r.key&&!r.runId&&Object.keys(r.meta||{}).every(k=>k==='source');
export const hasRun=(state:Pick<ConversationState,'runId'|'nativeKey'|'sent'|'pending'|'waiting'>)=>Boolean(state.runId||state.nativeKey||state.pending||state.waiting||state.sent.length);
export function unusedNewChat<T extends {params?:any}=any>(panels:readonly T[],stateOf:(r:Resource)=>Pick<ConversationState,'runId'|'nativeKey'|'sent'|'pending'|'waiting'> & Partial<Pick<ConversationState,'text'|'attachments'>>){
  return panels.find(panel=>{
    const resource:Resource|undefined=panel.params?.resource;
    if(!resource||!isPlainNewChat(resource))return false;
    const draft=stateOf(resource);
    return !hasRun(draft)&&!draft.text&&!draft.attachments?.length;
  });
}
