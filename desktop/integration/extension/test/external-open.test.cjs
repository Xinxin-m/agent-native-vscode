const {test}=require('node:test'),assert=require('node:assert/strict');
const {openExternal}=require('../external-open.cjs');
const PLIST=JSON.stringify({LSHandlers:[{LSHandlerURLScheme:'https',LSHandlerRoleAll:'com.google.chrome'}]});
function system({chromeRunning=true,automation=true,front=['local.library.code','com.google.Chrome']}={}){
 const calls=[],fronts=[...front];
 const exec=async(cmd,args)=>{
  calls.push([cmd,...args]);
  if(cmd.endsWith('plutil'))return {stdout:PLIST};
  if(cmd.endsWith('pgrep')){if(!chromeRunning)throw Error('none');return {stdout:'639'};}
  if(cmd.endsWith('lsappinfo'))return {stdout:args[0]==='front'?'ASN:1':`"CFBundleIdentifier"="${fronts.shift()}"`};
  if(cmd.endsWith('osascript')&&!automation)throw Error('Not authorized to send Apple events (-1743)');
  return {stdout:''};
 };
 return {calls,exec};
}
const opened=calls=>calls.filter(c=>c[0]==='/usr/bin/open');
test('a web link becomes a tab through Chrome, passing the URL as an argument',async()=>{
 const {calls,exec}=system({front:['local.library.code','local.library.code']});
 await openExternal('https://example.com/a?b=1',true,exec);
 const script=calls.find(c=>c[0]==='/usr/bin/osascript');
 assert.equal(script.at(-1),'https://example.com/a?b=1');
 assert.match(script[2],/make new tab/);
 assert.deepEqual(opened(calls),[]);
});
test('the app that was in front is brought back when Chrome raised itself',async()=>{
 const {calls,exec}=system();
 await openExternal('https://example.com/',true,exec);
 assert.deepEqual(opened(calls),[['/usr/bin/open','-b','local.library.code']]);
});
test('without Automation permission the link still opens through open -g',async()=>{
 const {calls,exec}=system({automation:false});
 await openExternal('https://example.com/',true,exec);
 assert.deepEqual(opened(calls),[['/usr/bin/open','-g','https://example.com/']]);
});
test('with Chrome not running the link opens through open -g',async()=>{
 const {calls,exec}=system({chromeRunning:false});
 await openExternal('https://example.com/',true,exec);
 assert.equal(calls.some(c=>c[0].endsWith('osascript')),false);
 assert.deepEqual(opened(calls),[['/usr/bin/open','-g','https://example.com/']]);
});
test('a file link goes to the default browser by bundle id without Apple events',async()=>{
 const {calls,exec}=system();
 await openExternal('file:///r/report.html',true,exec);
 assert.equal(calls.some(c=>c[0].endsWith('osascript')),false);
 assert.deepEqual(opened(calls),[['/usr/bin/open','-g','-b','com.google.chrome','file:///r/report.html']]);
});
test('a link with credentials is refused',async()=>{
 await assert.rejects(openExternal('https://u:p@example.com/',true,system().exec),/Unsupported/);
});
