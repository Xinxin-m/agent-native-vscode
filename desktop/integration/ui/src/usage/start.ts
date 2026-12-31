import './capture.js';
import labels from 'virtual:ui-labels';

export function startCapture(send:(events:unknown[])=>void,kind:string){
 const scope=globalThis as any;
 const capture=scope.LibraryCapture.create({send,labels,surface:()=>kind});
 scope.LibraryCapture.instance=capture;
 return capture;
}
