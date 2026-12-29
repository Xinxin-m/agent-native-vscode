import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {describe,expect,it} from 'vitest';
import {MessageImages,displaySize,imagePath,isImage} from './MessageImages';

const stored={name:'Image',mime:'image/png',image:'u-1',n:1},sent={name:'Shot.png',mime:'image/png',id:'a1'};
describe('images in a message',()=>{
 it('reads a stored image from the chat and a just-sent one from its attachment',()=>{
  expect(imagePath(stored,'claude-x')).toBe('/api/chat/image?key=claude-x&id=u-1&n=1');
  expect(imagePath(sent)).toBe('/api/attachment?id=a1');
 });
 it('fits an image to its place without enlarging it, and holds the place before it loads',()=>{
  expect(displaySize({width:978,height:1086})).toEqual({width:324,aspectRatio:'978 / 1086'});
  expect(displaySize({width:1944,height:710})).toEqual({width:480,aspectRatio:'1944 / 710'});
  expect(displaySize({width:1944,height:710},3)!.width).toBe(260);
  expect(displaySize({width:40,height:40})!.width).toBe(40);
  expect(displaySize({})).toBeUndefined();
 });
 it('shows pictures only, each as a button that opens it',()=>{
  expect([stored,sent,{mime:'text/plain',id:'a2'},{mime:'image/svg+xml',id:'a3'},{mime:'image/png'}].map(isImage)).toEqual([true,true,false,false,false]);
  const html=renderToStaticMarkup(<MessageImages files={[stored,{mime:'text/plain',id:'a2'},sent]} chatKey="claude-x" onOpen={()=>{}}/>);
  expect(html.match(/<button/g)).toHaveLength(2);
  expect(html).toContain('Open image: Shot.png');
  expect(renderToStaticMarkup(<MessageImages files={[]} onOpen={()=>{}}/>)).toBe('');
  expect(renderToStaticMarkup(<MessageImages onOpen={()=>{}}/>)).toBe('');
 });
});
