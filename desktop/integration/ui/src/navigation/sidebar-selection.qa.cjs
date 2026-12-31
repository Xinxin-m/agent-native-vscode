const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');const path=require('node:path');
const {chromium}=require('../../../../vscode/node_modules/playwright');
(async()=>{
 const root=path.resolve(__dirname,'../..');const {createServer}=await import(pathToFileURL(path.join(root,'node_modules/vite/dist/node/index.js')).href);
 const server=await createServer({root,configFile:path.join(root,'vite.config.ts'),server:{host:'127.0.0.1',port:0},logLevel:'error',plugins:[{name:'sidebar-fixture',configureServer(s){s.middlewares.use((req,res,next)=>{if(req.url==='/selection-fixture'){res.setHeader('Content-Type','text/html');res.end('<div id="root"></div><script type="module">import R from "/@react-refresh";R.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true;await import("/src/navigation/sidebar-selection-fixture.tsx");</script>');return}next()})}}]});
 await server.listen();const browser=await chromium.launch({headless:true});const page=await browser.newPage({viewport:{width:500,height:800}});page.setDefaultTimeout(5000);page.on('pageerror',e=>console.error('PAGE ERROR',e.message));page.on('console',m=>{if(m.type()==='error')console.error('CONSOLE',m.text())});
 try{
  await page.goto('http://127.0.0.1:'+server.httpServer.address().port+'/selection-fixture');await page.locator('[data-chat-key="a"] .chat-row').first().waitFor();
  const chat=k=>page.locator('[data-chat-key="'+k+'"] .chat-row');
  await chat('a').first().click();assert.deepEqual(await page.evaluate(()=>window.opened),['a']);
  await chat('a').first().click({modifiers:['Meta']});await chat('c').first().click({modifiers:['Shift']});assert.match(await page.getByRole('toolbar',{name:'Selected conversations'}).innerText(),/3 selected/);assert.equal(await chat('a').last().getAttribute('aria-pressed'),'true');
  await page.evaluate(()=>window.failB=true);await page.getByRole('button',{name:'Archive',exact:true}).click();await page.getByText('1 selected',{exact:true}).waitFor();assert.match(await page.evaluate(()=>window.notice),/2 completed; 1 failed/);assert.equal(await chat('b').last().getAttribute('aria-pressed'),'true');
  await page.getByRole('button',{name:'Clear selection'}).click();await page.evaluate(()=>window.failB=false);await chat('a').first().click({modifiers:['Meta']});await chat('b').first().click({modifiers:['Meta']});await page.getByRole('button',{name:'Move',exact:true}).click();await page.keyboard.press('Escape');await page.getByLabel('Move to project').waitFor({state:'detached'});await page.getByRole('button',{name:'Move',exact:true}).click();await page.getByLabel('Move to project').selectOption('p');await page.waitForFunction(()=>window.calls.filter(c=>c[0]==='/api/assign').length===2);await page.getByRole('toolbar',{name:'Selected conversations'}).waitFor({state:'detached'});
  // The picker lists managed projects only. It must not offer an unmanaged destination.
  await chat('a').first().click({modifiers:['Meta']});await page.getByRole('button',{name:'Move',exact:true}).click();
  assert.deepEqual(await page.getByLabel('Move to project').locator('option').allTextContents(),['Choose project…','Project']);
  await page.getByRole('button',{name:'Clear selection'}).click();
  await chat('a').first().click({modifiers:['Meta']});await page.evaluate(()=>window.confirmed=false);await page.getByRole('button',{name:'Delete…'}).click();assert.equal(await page.evaluate(()=>window.confirmCount),1);assert.equal(await page.evaluate(()=>window.calls.filter(c=>c[0]==='/api/delete_chat').length),0);await page.evaluate(()=>window.confirmed=true);await page.getByRole('button',{name:'Delete…'}).click();await page.waitForFunction(()=>window.calls.some(c=>c[0]==='/api/delete_chat'));
  await chat('b').first().click({modifiers:['Meta']});await page.getByRole('textbox',{name:'Search conversations'}).fill('Chat b');await page.getByRole('toolbar',{name:'Selected conversations'}).waitFor({state:'detached'});
  console.log('PASS synthetic sidebar: single open; duplicate identities; modifier/range selection; partial failure; managed project list; one confirmation per deletion; filter reset');
 }finally{await browser.close();await server.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
