import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {describe,expect,it} from 'vitest';
import {carriesImage,useImageDrop} from './imageDrop';

const shot={name:'Screenshot.png'},png={kind:'file',type:'image/png',getAsFile:()=>shot},pdf={kind:'file',type:'application/pdf'},folder={kind:'file',type:'',getAsFile:()=>({name:'folder'}),webkitGetAsEntry:()=>({isDirectory:true})},text={kind:'string',type:'text/plain'};
const handlers=(attach:(files:File[])=>void=()=>{})=>{
 let value:any;
 const Probe=()=>{value=useImageDrop(attach);return null};
 renderToStaticMarkup(<Probe/>);
 return value.handlers;
};
const drag=(items:any[])=>{
 const seen:string[]=[];
 return {seen,event:{dataTransfer:{items,dropEffect:'none'},preventDefault:()=>seen.push('prevent'),stopPropagation:()=>seen.push('stop')} as any};
};

describe('image drop',()=>{
 it('takes files from outside the app when one is an image',()=>{
  expect([[png],[png,pdf]].map(items=>carriesImage({items}))).toEqual([true,true]);
 });
 it('leaves other files, folders, and drags that carry text alone',()=>{
  expect([[pdf],[folder],[],[png,text]].map(items=>carriesImage({items}))).toEqual([false,false,false,false]);
  expect(carriesImage(null)).toBe(false);
 });
 it('attaches the dropped files once and keeps them from the page behind the chat',()=>{
  const attached:any[]=[],on=handlers(files=>attached.push(files));
  const enter=drag([png]),over=drag([png]),drop=drag([folder,png]);
  on.onDragEnter(enter.event);on.onDragOver(over.event);
  expect(attached).toEqual([]);
  on.onDrop(drop.event);
  expect(attached).toEqual([[shot]]);
  expect(over.event.dataTransfer.dropEffect).toBe('copy');
  expect([enter,over,drop].map(d=>d.seen)).toEqual([['prevent','stop'],['prevent','stop'],['prevent','stop']]);
 });
 it('lets every other drag through',()=>{
  const attached:any[]=[],on=handlers(files=>attached.push(files)),over=drag([pdf]),drop=drag([pdf]);
  on.onDragOver(over.event);on.onDrop(drop.event);
  expect([over.seen,drop.seen,attached]).toEqual([[],[],[]]);
 });
});
