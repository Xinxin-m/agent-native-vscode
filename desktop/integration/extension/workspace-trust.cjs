"use strict";

const manageTrust = 'Manage Workspace Trust';
const warning = 'This window is in Restricted Mode. Open Manage Workspace Trust, then retry your request.';

function createWorkspaceTrustGuard(vscode, reportError) {
 let prompt;
 return function requireTrust(offerAction = false) {
  if (vscode.workspace.isTrusted) return;
  if (offerAction && !prompt) {
   prompt = Promise.resolve().then(() => vscode.window.showWarningMessage(warning, manageTrust))
    .then(choice => {
     if (choice === manageTrust) return vscode.commands.executeCommand('workbench.trust.manage');
    }).catch(reportError).finally(() => { prompt = undefined; });
  }
  throw Error(warning);
 };
}

module.exports = {createWorkspaceTrustGuard};
