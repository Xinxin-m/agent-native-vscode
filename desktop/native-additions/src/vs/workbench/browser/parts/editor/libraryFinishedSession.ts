/* Only a webview with readable state and no pending user content is safe to close. */
export function safeFinishedSessionKey(raw: string | undefined, existingKey: string | undefined): string | undefined {
 try {
  const state = JSON.parse(raw ?? 'null');
  if (!state || !state.storage || state.resource?.kind !== 'chat') { return; }
  let key = existingKey;
  for (const [name, value] of Object.entries(state.storage)) {
   if (!name.startsWith('library.workbench.conversation.')) { continue; }
   const item = JSON.parse(String(value)); const record = item?.record;
   if (!record || item.version !== 1 || record.storageError || record.pending || record.remotePending || record.steering || record.waiting?.length || record.text?.trim() || record.attachments?.length || record.conflicts?.length || Object.values(record.answerDrafts || {}).some(Boolean)) { return; }
   if (state.resource.draftId && record.id === 'draft:' + state.resource.draftId && typeof record.nativeKey === 'string') { key = record.nativeKey; }
  }
  return key;
 } catch { return; }
}
