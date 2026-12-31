type ReplyTurn = {role: string; text?: string; channel?: string; ts?: string; error?: boolean};

const compact = (text: string) => text.replace(/\s/g, '');
const paragraphs = /\r?\n[^\S\r\n]*\r?\n/;

// Older harnesses copied internal thread-routing forms into assistant replies.
export function displayAssistantText(text: string) {
 return text.replace(/^(?:New-thread|Thread) question \([0-9a-f]{8}\):[^\r\n]*(?:\r?\n|$)/gm, '');
}

export const displayedTurnText = (turn: ReplyTurn) => turn.role === 'assistant'
 ? displayAssistantText(turn.text || '') : turn.text || '';

export function unrecordedOutput(turns: ReplyTurn[], output: string, since = NaN) {
 output = displayAssistantText(output);
 if (!output) return '';
 let lastUser = turns.length - 1;
 while (lastUser >= 0 && turns[lastUser].role !== 'user') lastUser--;
 const replies = turns.filter((turn, i) =>
  turn.role === 'assistant' && turn.channel !== 'analysis' && !turn.error &&
  (Number.isFinite(since) ? !(Date.parse(turn.ts || '') < since - 1000) : i > lastUser)
 );

 // Track offsets in the original text to keep Markdown indentation and line breaks intact.
 const chars = [...output.matchAll(/\S/g)];
 const text = chars.map(char => char[0]).join('');
 const remaining: string[] = [];
 let consumed = 0;
 for (const reply of replies) {
  const saved = displayAssistantText(reply.text || '').split(paragraphs).map(compact).filter(Boolean);
  const before = consumed;
  for (const paragraph of saved) {
   const tail = text.slice(consumed);
   if (tail.startsWith(paragraph)) consumed += paragraph.length;
   // The transcript can already have the completed version of a streaming paragraph.
   else if (paragraph.startsWith(tail)) return '';
  }
  if (consumed > before) remaining.length = 0;
  else if (saved.length) remaining.push(saved.join(''));
 }
 if (consumed === text.length) return '';

 // A broker snapshot can contain progress the transcript never records. Past a gap,
 // remove only whole saved replies at paragraph boundaries, in order and once each.
 const boundaries = new Set([0]);
 let offset = 0;
 for (const paragraph of output.split(paragraphs)) {
  offset += compact(paragraph).length;
  boundaries.add(offset);
 }
 const after = (index: number) => index ? chars[index - 1].index + 1 : 0;
 let kept = '', next = consumed;
 for (const reply of remaining) {
  let start = text.indexOf(reply, next);
  while (start !== -1 && (!boundaries.has(start) || !boundaries.has(start + reply.length))) {
   start = text.indexOf(reply, start + 1);
  }
  if (start === -1) continue;
  kept += output.slice(after(next), after(start));
  next = start + reply.length;
 }
 return kept + output.slice(after(next));
}
