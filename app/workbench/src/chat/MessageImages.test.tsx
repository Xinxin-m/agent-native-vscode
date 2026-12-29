import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {describe,expect,it} from 'vitest';
import {MessageImages,imagePath,isImage} from './MessageImages';

const stored={name:'Image',mime:'image/png',image:'u-1',n:1},sent={name:'Shot.png',mime:'image/png',id:'a1'};
describe('images in a message',()=>{
 it('reads a stored image from the chat and a just-sent one from its attachment',()=>{
  expect(imagePath(stored,'claude-x')).toBe('/api/chat/image?key=claude-x&id=u-1&n=1');
  expect(imagePath(sent)).toBe('/api/attachment?id=a1');
 });
 it('shows pictures only, each as a button that can enlarge it',()=>{
  expect([stored,sent,{mime:'text/plain',id:'a2'},{mime:'image/svg+xml',id:'a3'},{mime:'image/png'}].map(isImage)).toEqual([true,true,false,false,false]);
  const html=renderToStaticMarkup(<MessageImages files={[stored,{mime:'text/plain',id:'a2'},sent]} chatKey="claude-x"/>);
  expect(html.match(/<button/g)).toHaveLength(2);
  expect(html).toContain('Show full size: Shot.png');
  expect(renderToStaticMarkup(<MessageImages files={[]}/>)).toBe('');
  expect(renderToStaticMarkup(<MessageImages/>)).toBe('');
 });
});
