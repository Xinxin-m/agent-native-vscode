'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createWorkspaceTrustGuard}=require('../workspace-trust.cjs');

function fixture(choice){
 const calls=[],errors=[];
 const vscode={workspace:{isTrusted:false},window:{showWarningMessage:(text,action)=>{calls.push([text,action]);return choice;}},commands:{executeCommand:async command=>calls.push(command)}};
 return {vscode,calls,errors,requireTrust:createWorkspaceTrustGuard(vscode,error=>errors.push(error))};
}

test('restricted send stays blocked and offers the native trust controls once',async()=>{
 let choose;
 const f=fixture(new Promise(resolve=>{choose=resolve;}));
 assert.throws(()=>f.requireTrust(true),/Restricted Mode.*retry/);
 assert.throws(()=>f.requireTrust(true),/Restricted Mode/);
 await new Promise(setImmediate);
 assert.equal(f.calls.length,1);
 assert.equal(f.calls[0][1],'Manage Workspace Trust');
 choose('Manage Workspace Trust');
 await new Promise(setImmediate);
 assert.deepEqual(f.calls.slice(1),['workbench.trust.manage']);
 assert.equal(f.vscode.workspace.isTrusted,false);
 assert.throws(()=>f.requireTrust(),/Restricted Mode/);
 assert.equal(f.calls.length,2);
 f.vscode.workspace.isTrusted=true;
 assert.doesNotThrow(()=>f.requireTrust(true));
 assert.deepEqual(f.errors,[]);
});

test('dismissing the warning does not open or grant trust',async()=>{
 const f=fixture(undefined);
 assert.throws(()=>f.requireTrust(true),/Restricted Mode/);
 await new Promise(setImmediate);
 assert.equal(f.calls.length,1);
 assert.equal(f.vscode.workspace.isTrusted,false);
 assert.throws(()=>f.requireTrust(true),/Restricted Mode/);
 await new Promise(setImmediate);
 assert.equal(f.calls.length,2);
});
