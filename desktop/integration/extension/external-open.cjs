"use strict";
const {execFile}=require('node:child_process');
const {homedir}=require('node:os');
const {join}=require('node:path');
const {promisify}=require('node:util');
const run=promisify(execFile);
async function defaultBrowser(run){
 try {
  const preferences=join(homedir(),'Library/Preferences/com.apple.LaunchServices/com.apple.launchservices.secure.plist');
  const {stdout}=await run('/usr/bin/plutil',['-convert','json','-o','-',preferences],{timeout:5000});
  const handlers=JSON.parse(stdout).LSHandlers||[];
  for(const scheme of ['https','http']){
   const bundle=handlers.find(record=>record.LSHandlerURLScheme===scheme&&record.LSHandlerRoleAll)?.LSHandlerRoleAll;
   if(bundle)return bundle;
  }
 }catch{}
 const script='ObjC.import("AppKit"); var app=$.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL($.NSURL.URLWithString("https://example.com")); ObjC.unwrap($.NSBundle.bundleWithURL(app).bundleIdentifier)';
 const {stdout}=await run('/usr/bin/osascript',['-l','JavaScript','-e',script],{timeout:5000});
 const bundle=stdout.trim();
 if(!/^[a-z\d.-]+$/i.test(bundle))throw Error('Default browser could not be resolved');
 return bundle;
}

const CHROME_TAB=`on run argv
 tell application "Google Chrome"
  set normals to (windows whose mode is "normal")
  if (count of normals) is 0 then
   make new window
   set normals to (windows whose mode is "normal")
  end if
  set w to item 1 of normals
  set keep to active tab index of w
  tell w to make new tab at end of tabs with properties {URL:item 1 of argv}
  set active tab index of w to keep
 end tell
end run`;

async function frontBundle(run){
 const {stdout:asn}=await run('/usr/bin/lsappinfo',['front'],{timeout:3000});
 const {stdout}=await run('/usr/bin/lsappinfo',['info','-only','bundleid',asn.trim()],{timeout:3000});
 return /"CFBundleIdentifier"="([^"]+)"/.exec(stdout)?.[1];
}

// Chrome raises itself when a tab is made, so the active tab and the front app are put back. Needs the Automation grant for Chrome.
async function openChromeTab(uri,run){
 await run('/usr/bin/pgrep',['-x','Google Chrome'],{timeout:3000});
 const before=await frontBundle(run);
 await run('/usr/bin/osascript',['-e',CHROME_TAB,uri],{timeout:15000});
 if(before&&await frontBundle(run)!==before)await run('/usr/bin/open',['-b',before],{timeout:5000});
}

function openArgs(uri,bundle){
 return bundle?['-g','-b',bundle,uri]:['-g',uri];
}

async function openExternal(uri,browser=true,exec=run){
 if(process.platform!=='darwin')return false;
 const url=new URL(uri);
 if(!['http:','https:','file:'].includes(url.protocol)||url.username||url.password)throw Error('Unsupported external link');
 const web=url.protocol!=='file:';
 const bundle=browser?await defaultBrowser(exec).catch(error=>{if(!web)throw error;}):undefined;
 if(web&&bundle?.toLowerCase()==='com.google.chrome'&&await openChromeTab(uri,exec).then(()=>true,()=>false))return true;
 await exec('/usr/bin/open',openArgs(uri,web?undefined:bundle),{timeout:10000});return true;
}
module.exports={openExternal,openArgs};
