'use strict';

// Only close tabs with a healthy, freshly fetched inventory. Closing a tab never
// controls its provider process. A missing observation is idle only for a known
// indexed chat and only when the caller has verified the inventories are complete.
const terminal = new Set(['complete','completed','failed','error','interrupted','cancelled','canceled','stopped']);
const safeLive = new Set(['idle','complete','completed','stopped','finished']);
function eligible(resource, state) {
 if (!state?.healthy || resource?.kind !== 'chat' || !resource.key || resource.draftId) return false;
 const {key} = resource;
 const {runs, attention, liveSessions, chats} = state;
 if (![runs, attention, liveSessions, chats].every(Array.isArray) || runs.length >= 100) return false;
 const chat = chats.find(row => row.key === key);
 if (!chat) return false;
 if (chat.live_status && !safeLive.has(chat.live_status)) return false;
 const matchesRun = row => row.key === key || row.conversation_key === key || (resource.runId && row.id === resource.runId);
 const relevantRuns = runs.filter(matchesRun);
 if (relevantRuns.some(row => !terminal.has(row.status))) return false;
 if (attention.some(row => row.key === key || row.conversation_key === key || relevantRuns.some(run => run.id && run.id === row.run_id))) return false;
 const provider = key.split('-', 1)[0];
 const sessionId = key.includes('-') ? key.slice(key.indexOf('-') + 1) : '';
 const relevantLive = liveSessions.filter(row => row.alive !== false && (row.chat_key === key || (sessionId && row.session_id === sessionId && (!row.tool || row.tool === provider))));
 const now = state.now ?? Date.now();
 for (const row of relevantLive) {
  const observed = Number(row.observed_at) * 1000;
  const status = row.live_status || row.status;
  if (!observed || observed > now + 5000 || now - observed > 150000 || !safeLive.has(status)) return false;
 }
 return true;
}
module.exports={eligible};
