import {useEffect,useState} from 'react';
import {api} from '../api/client';
import {isSafePreviewUrl,previewLocation} from '../viewers/helpers';

// Resolve only through an existing Mac workspace. Never register a private folder on a page load.
export function HarnessMap(){
 const [url,setUrl]=useState(''),[error,setError]=useState(''),[attempt,retry]=useState(0);
 useEffect(()=>{
  let active=true;
  async function load(){
   const {roots}=await api('/api/files/roots?host_id=mac');
   const root=roots.find((r:any)=>r.host_id==='mac'&&r.path.endsWith('/Research'));
   if(!root)throw Error('The Research workspace is unavailable on this Mac.');
   const path=root.path+'/GitHub/agent-harness/.local/design/harness-map-workboard.html';
   const data=await api('/api/previews',{host_id:'mac',root_id:root.id||root.root_id,...previewLocation(path),allow_network:false});
   const target=new URL(data.url);
   if(!isSafePreviewUrl(target.href,location.origin)||target.hostname!=='127.0.0.1'||target.protocol!=='http:'||target.port==='8744')throw Error('Map preview unavailable.');
   target.searchParams.set('theme',document.documentElement.dataset.theme==='dark'?'dark':'light');
   target.hash='map=harness%2Fexample-project';
   if(active)setUrl(target.href);
  }
  void load().catch(e=>{if(active)setError(e.message)});
  return()=>{active=false};
 },[attempt]);
 if(error)return <p role="alert">{error} <button onClick={()=>{setError('');retry(n=>n+1)}}>Retry</button></p>;
 return url?<iframe title="Harness map" sandbox="allow-scripts allow-same-origin" referrerPolicy="no-referrer" src={url} style={{border:0,width:'100%',flex:1,minHeight:0}}/>:<p role="status">Opening harness map…</p>;
}
