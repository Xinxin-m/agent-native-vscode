/** One list of accounts for the Accounts tab: signed in, signed out (used before) and, apart, unfinished setups. */
export function accountRows(value:any){
 const accounts=(value?.accounts||[]).filter((a:any)=>!a.duplicate_of);
 const pending=(value?.pending_accounts||[]).filter((a:any)=>!a.duplicate_of);
 const order=(a:any,b:any)=>Number(!!b.is_default)-Number(!!a.is_default)||String(a.id).localeCompare(String(b.id));
 const group=(tool:string)=>[...accounts,...pending.filter((a:any)=>a.previously_used)].filter((a:any)=>a.tool===tool).sort(order);
 return {claude:group('claude'),codex:group('codex'),incomplete:pending.filter((a:any)=>!a.previously_used)};
}
/** The name she gave, else the email; the email is shown beside a name so a wrong name is visible. */
export const displayName=(a:any)=>a.label||a.email||a.id;
export const secondaryEmail=(a:any)=>a.label&&a.email&&a.label!==a.email?a.email:'';
/** A usage bar turns red at 90 percent and above. */
export const barHot=(percent:number)=>percent>=90;
export const cleanPercent=(percent:number)=>Math.max(0,Math.min(100,percent));

/** A native session can still exist while Library cannot read its credentials. */
export function needsAccountSignIn(account:{logged_in?:boolean;error?:string}){
 return account.logged_in===true&&account.error==='usage unavailable: credential lookup failed';
}

export type Place={id:string;label:string;accounts:any[]|null;phase?:string};
export type TagState='signed-in'|'active'|'attention'|'signed-out'|'unchecked';
export type PlaceTag={place:Place;state:TagState;title:string;account?:any};
export type PlaceRow={key:string;tool:string;account?:any;name:string;email:string;tags:PlaceTag[]};

const live=(run:any)=>!['completed','failed','interrupted','cancelled'].includes(run.status);
const sameEmail=(a:any,b:any)=>!!a?.email&&!!b?.email&&String(a.email).toLowerCase()===String(b.email).toLowerCase();

function macTag(place:Place,a:any,runs:any[]):PlaceTag{
 if(needsAccountSignIn(a))return {place,account:a,state:'attention',title:'Signed in, but Library cannot read this login. Sign in again.'};
 if(!(a.logged_in&&a.email))return a.previously_used?{place,account:a,state:'attention',title:'Sign-in expired. Click to sign in again.'}:signedOut(place,a);
 return activeTag(place,a,runs);
}
function activeTag(place:Place,a:any,runs:any[]):PlaceTag{
 const n=runs.filter(r=>live(r)&&r.account_id===a.id&&(r.host_id||'mac')===place.id).length;
 return n?{place,account:a,state:'active',title:'In use by '+n+' running chat'+(n===1?'':'s')}:{place,account:a,state:'signed-in',title:'Signed in on '+place.label+(a.email?' as '+a.email:'')};
}
const signedOut=(place:Place,account?:any):PlaceTag=>({place,...(account?{account}:{}),state:'signed-out',title:'Not signed in on '+place.label+'. Click to sign in.'});
function remoteTag(place:Place,a:any|undefined,runs:any[]):PlaceTag{
 if(!place.accounts)return {place,state:'unchecked',title:place.phase==='unavailable'?place.label+' is not connected, so sign-in there is unknown':'Checking…'};
 if(!a)return signedOut(place);
 if(a.logged_in==null)return {place,account:a,state:'unchecked',title:'Sign-in on '+place.label+' not checked yet'};
 if(a.logged_in===false)return signedOut(place,a);
 return activeTag(place,a,runs);
}

export const emailProfileId=(tool:string,email:string)=>tool+'-'+email.toLowerCase().replace(/[^a-z0-9_-]+/g,'-').replace(/^-+|-+$/g,'');

export function localProfileForEmail(tool:string,email:string,profiles:any[]){
 if(!email)return undefined;
 const local=profiles.filter(a=>a.tool===tool);
 const identity={email};
 return local.find(a=>sameEmail(a,identity)&&a.logged_in&&!a.duplicate_of)
  ?? local.find(a=>!a.is_default&&!a.global&&(!a.logged_in||a.duplicate_of)
   &&(a.expected_email?sameEmail({email:a.expected_email},identity):sameEmail({email:a.label},identity)||a.id===emailProfileId(tool,email)));
}

/** Use the provider and email to match accounts. A remote-only account can also be signed in on another host. */
export function placeRows(tool:string,mac:any[],places:Place[],runs:any[],localProfiles=mac):PlaceRow[]{
 const macPlace=places.find(p=>p.id==='mac')!,remotes=places.filter(p=>p.id!=='mac');
 const rows:PlaceRow[]=mac.map(a=>({key:a.id,tool,account:a,name:displayName(a),email:a.email||'',tags:[macTag(macPlace,a,runs)]}));
 const remoteRows:{row:PlaceRow;place:Place;account:any}[]=[];
 const accountsAt=(place:Place)=>(place.accounts||[]).filter(a=>(a.tool||a.provider)===tool);
 for(const place of remotes){
  for(const account of accountsAt(place)){
   if(rows.some(row=>sameEmail(row,account)))continue;
   const row:PlaceRow={key:place.id+':'+account.id,tool,name:displayName(account),email:account.email||'',tags:[]};
   rows.push(row);
   remoteRows.push({row,place,account});
  }
 }
 for(const row of rows){
  const source=remoteRows.find(entry=>entry.row===row);
  if(source&&!row.email){
   row.tags.push(remoteTag(source.place,source.account,runs));
   continue;
  }
  if(source){
   const local=localProfileForEmail(tool,row.email,localProfiles);
   row.tags.push(local?.duplicate_of?signedOut(macPlace,local):local?macTag(macPlace,local,runs):signedOut(macPlace));
  }
  for(const place of remotes){
   const accounts=accountsAt(place);
   const matching=accounts.filter(a=>sameEmail(a,row));
   const match=matching.find(a=>a.logged_in===true)||matching[0];
   if(match){row.tags.push(remoteTag(place,match,runs));continue;}
   if(!place.accounts){row.tags.push(remoteTag(place,undefined,runs));continue;}
   const unnamed=accounts.some(a=>a.logged_in===true&&!a.email),unchecked=accounts.some(a=>a.logged_in==null);
   if(unnamed||unchecked){
    row.tags.push({place,state:'unchecked',title:unchecked?'Checking…':'A login on '+place.label+' has no readable email, so it cannot be matched to this account'});
    continue;
   }
   const named=accounts.find(a=>sameEmail({email:a.label},row));
   if(named?.logged_in){
    row.tags.push({place,state:'unchecked',title:'A different login on '+place.label+' already uses this name'});
    continue;
   }
   row.tags.push(signedOut(place,named));
  }
 }
 return rows;
}

/** A saved remote place for the tags: the finished check when there is one; while a check is in flight, the accounts the hosts list last reported. */
export function placeFromHost(host:any,check:{hostId?:string;phase:string;host?:any;error?:string}|undefined):Place{
 const phase=check?.phase||'checking';
 const accounts=phase==='ready'?check!.host.accounts||[]:phase==='checking'&&host.accounts?.length?host.accounts:null;
 return {id:host.id,label:host.label||host.id,accounts,phase};
}

/** The one-line problem of a remote place, or '' when it is connected and every account there is signed in. */
export function placeProblem(label:string,phase:string,accounts:any[]){
 if(phase==='unavailable')return label+': not connected';
 const out=accounts.filter(a=>a.logged_in===false&&!a.disabled&&a.eligible!==false);
 return out.length===1?label+': '+(out[0].label||out[0].id)+' signed out':out.length?label+': '+out.length+' accounts signed out':'';
}
