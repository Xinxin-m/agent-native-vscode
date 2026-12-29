import {useState,type DragEvent} from 'react';

type Items=ArrayLike<{kind:string;type:string}>;
// Files from outside the app with an image among them, such as a screenshot. A drag that starts in the app or on a
// page carries text too, such as a path or a resource, and keeps its own meaning.
export const carriesImage=(data:{items:Items}|null)=>{const items=Array.from(data?.items||[]);return items.every(item=>item.kind==='file')&&items.some(item=>item.type.startsWith('image/'))};

// A folder dropped with the image cannot be attached.
const droppedFiles=(data:DataTransfer)=>Array.from(data.items).filter(item=>!item.webkitGetAsEntry?.()?.isDirectory).map(item=>item.getAsFile()).filter((file):file is File=>!!file);

// An image dropped anywhere on the chat joins its message, like one pasted into it.
export function useImageDrop(attach:(files:File[])=>void){
 const [over,setOver]=useState(false);
 // In the desktop app a drag that leaves this handler reaches the editor area, which opens the files instead.
 const take=(event:DragEvent)=>{const image=carriesImage(event.dataTransfer);if(image){event.preventDefault();event.stopPropagation()}setOver(image);return image};
 return {over,handlers:{
  onDragEnter:(event:DragEvent)=>{take(event)},
  onDragOver:(event:DragEvent)=>{if(take(event))event.dataTransfer.dropEffect='copy'},
  onDragLeave:(event:DragEvent)=>{if(!event.currentTarget.contains(event.relatedTarget as Node|null))setOver(false)},
  onDrop:(event:DragEvent)=>{if(take(event))attach(droppedFiles(event.dataTransfer));setOver(false)},
  // A chat shown inside this one, such as a subagent's, takes the drag for itself.
  onDragOverCapture:(event:DragEvent)=>{if((event.target as Element).closest('.wb-conversation')!==event.currentTarget)setOver(false)}
 }};
}
