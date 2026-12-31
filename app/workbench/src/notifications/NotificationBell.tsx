import {Bell} from 'lucide-react';
import {approvals,useFeed,usePanel,setPanel} from './feed';
import './notifications.css';

// Beside Chats and Tasks in the activity bar (or in the sidebar footer when the bar is hidden): shows and hides the Notifications sidebar, like Cmd+L.
export function NotificationBell({rail=false}:{rail?:boolean}){
 const n=approvals(useFeed()).length,open=usePanel();
 return <button type="button" className="notification-bell-button" aria-label={n?`Notifications (${n} open)`:'Notifications'} title="Notifications" aria-pressed={open} onClick={()=>setPanel(v=>!v)}>
  <Bell size={rail?18:16}/>{n>0&&<span className="notification-bell-badge">{n>99?'99+':n}</span>}
 </button>;
}
