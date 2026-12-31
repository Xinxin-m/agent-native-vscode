import {useLayoutEffect} from 'react';
import type {RefObject} from 'react';

export function menuPosition(x:number,y:number,width:number,height:number,viewportWidth:number,viewportHeight:number){
 const left=x+width>viewportWidth-8?x-width:x,top=y+height>viewportHeight-8?y-height:y;
 return {left:Math.max(8,Math.min(left,viewportWidth-width-8)),top:Math.max(8,Math.min(top,viewportHeight-height-8))};
}
export function menuAnchor(event:{clientX:number;clientY:number;type:string;currentTarget:EventTarget & Element}){
 const rect=event.currentTarget.getBoundingClientRect();
 return event.type==='contextmenu'&&(event.clientX||event.clientY)?{x:event.clientX,y:event.clientY}:{x:rect.right,y:rect.bottom};
}
export function useMenuPosition(ref:RefObject<HTMLElement|null>,anchor:{x:number;y:number}|null){
 useLayoutEffect(()=>{
  const element=ref.current;if(!element||!anchor)return;
  const place=()=>{element.style.maxWidth='calc(100vw - 16px)';element.style.maxHeight='calc(100vh - 16px)';element.style.overflow='auto';const rect=element.getBoundingClientRect(),position=menuPosition(anchor.x,anchor.y,rect.width,rect.height,innerWidth,innerHeight);element.style.left=position.left+'px';element.style.top=position.top+'px';};
  place();const observer=new ResizeObserver(place);observer.observe(element);window.addEventListener('resize',place);
  return()=>{observer.disconnect();window.removeEventListener('resize',place);};
 },[ref,anchor?.x,anchor?.y,!!anchor]);
}
