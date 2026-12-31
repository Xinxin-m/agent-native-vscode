'use strict';
// The app's own shortcuts. package.json binds the keys; the core delivers a key pressed in any Library page to that binding.
// A key pressed inside an HTML report never leaves the report's frame, so the report names it and the host runs it from this list.
const commands={
 b:['workbench.action.toggleSidebarVisibility'],
 l:['library.toggleChatPanel'],
 t:['library.newTerminal'],
 n:['library.new',{immediate:true}],
 j:['workbench.action.togglePanel'],
 w:['workbench.action.closeActiveEditor'],
 p:['workbench.action.quickOpen'],
 'shift+p':['workbench.action.showCommands'],
};
const run=(vscode,name)=>Object.hasOwn(commands,name)?vscode.commands.executeCommand(...commands[name]):undefined;
// The chat a shortcut means: the focused one, else the one used last if it is still on screen, else the only one on screen.
function currentChat(panels,last){
 const shown=[...panels].filter(([key,panel])=>key.startsWith('chat:')&&panel.visible).map(([,panel])=>panel);
 return shown.find(panel=>panel.active)||(shown.includes(last)?last:shown.length===1?shown[0]:null);
}
// The built-in New Terminal asks for a folder in a window with several; start in the open file's folder, else in the first one.
function newTerminal(vscode){
 const file=vscode.window.tabGroups.activeTabGroup.activeTab?.input?.uri;
 const folder=(file&&vscode.workspace.getWorkspaceFolder(file))||vscode.workspace.workspaceFolders?.[0];
 vscode.window.createTerminal(folder?{cwd:folder.uri}:{}).show();
}
module.exports={commands,run,currentChat,newTerminal};
