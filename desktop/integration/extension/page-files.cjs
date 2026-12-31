"use strict";
// The address of a file a Library page loads. The editor keeps one stored copy of each address,
// so it changes with the build and not with every page opened.
let build='dev';try{build=require('./build-info.json').id}catch{}
module.exports=(vscode,webview,folder)=>name=>webview.asWebviewUri(vscode.Uri.joinPath(folder,name)).with({query:'v='+build}).toString();
