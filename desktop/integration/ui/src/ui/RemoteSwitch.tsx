import './remote-switch.css';

/** Remote Control on/off. While connecting or disconnecting the thumb rests mid-track and the switch takes no second click. */
export function RemoteSwitch({on,pending,disabled,label,title,onToggle}:{on:boolean;pending?:boolean;disabled?:boolean;label:string;title?:string;onToggle:()=>void}){
 return <button type="button" role="switch" aria-checked={on} aria-busy={pending||undefined} className={'remote-switch'+(pending?' is-pending':'')} disabled={disabled||pending} aria-label={label} title={title||label} onClick={onToggle}><span/></button>;
}
