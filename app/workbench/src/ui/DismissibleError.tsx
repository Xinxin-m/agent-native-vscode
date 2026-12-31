import {useState,type ReactNode} from 'react';
import {X} from 'lucide-react';

// Mounted only for the current failure. A successful refresh or a different
// error resets dismissal. Never clear the actual request or mark it resolved.
// `actions` are the ways to retry: they stay after the notice is dismissed.
export function DismissibleError({message,className,children,actions}:{message:ReactNode;className:string;children?:ReactNode;actions?:ReactNode}){
 const [hidden,setHidden]=useState(false);
 if(hidden)return actions?<div className={className}>{actions}</div>:null;
 return <div className={className} role="alert">{message} {children}{actions}
  <button type="button" title="Dismiss" aria-label="Dismiss error" onClick={()=>setHidden(true)} style={{marginLeft:'auto',display:'inline-flex',alignItems:'center',padding:5}}><X size={14}/></button>
 </div>;
}
