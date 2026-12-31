const providerName=(p:string)=>p==='codex'?'Codex':'Claude';

// A move to another account of the same provider says nothing: the composer already names the account.
// A switch to another provider starts a linked chat, marked once inside its transcript at the switch point.
export function providerSwitchDivider(run:any,chat:any):string {
 const provider=chat?.source||run?.provider;
 const from=chat?.source_provider||run?.provider_switch_from?.provider||(run?.continuation?.reason==='provider'?run.continuation.from_provider:'');
 return from&&provider&&from!==provider?`Switched from ${providerName(from)} to ${providerName(provider)}`:'';
}

// What still needs her eye while or after a usage limit: shown at the end of the transcript.
export function switchStatusNotice(run:any):string {
 const p=run?.provider_switch;
 if(p?.status==='offered') return p.automatic?`${p.reason} Continuing this chat in ${providerName(p.to)}.`:`${p.reason} Use Continue in ${providerName(p.to)} below to keep going in this chat.`;
 if(p?.status==='blocked') return `Could not continue in ${providerName(p.to)}: ${p.reason}`;
 const q=run?.quota_failover;
 if(q?.status==='switching') return q.to_account_id?`Switching accounts after the usage limit: ${q.from_account_id||'Claude'} → ${q.to_account_id}.`:'Checking whether an account switch is safe after the usage limit.';
 if(q?.status==='blocked') return `Account switch stopped: ${q.reason||'No safe continuation is available.'}`;
 return '';
}

export function showPreviousConversation(chat:any):boolean {
 return Boolean(chat?.quota_failover_from && chat.quota_failover_from.mode !== 'native_resume' && chat.source_key && chat.source_key !== chat.key);
}
