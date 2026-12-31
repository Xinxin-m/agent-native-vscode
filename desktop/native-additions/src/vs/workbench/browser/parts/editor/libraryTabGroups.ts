import { DropdownMenuActionViewItem } from '../../../../base/browser/ui/dropdown/dropdownActionViewItem.js';
import { IContextMenuService, IContextViewService } from '../../../../platform/contextview/browser/contextView.js';
import { localize } from '../../../../nls.js';
import { showSelectTabs } from './librarySelectTabs.js';
import { IAction, Separator, SubmenuAction, toAction } from '../../../../base/common/actions.js';
/* Named groups within the native editor tab strip. */
import { Emitter } from '../../../../base/common/event.js';
import { generateUuid } from '../../../../base/common/uuid.js';
import { CommandsRegistry, ICommandService } from '../../../../platform/commands/common/commands.js';
import { IInstantiationService } from '../../../../platform/instantiation/common/instantiation.js';
import { INotificationService } from '../../../../platform/notification/common/notification.js';
import { IQuickInputService, IQuickPickSeparator } from '../../../../platform/quickinput/common/quickInput.js';
import { Registry } from '../../../../platform/registry/common/platform.js';
import { IStorageService, StorageScope, StorageTarget } from '../../../../platform/storage/common/storage.js';
import { EditorInputCapabilities, EditorsOrder, EditorExtensions, IEditorFactoryRegistry, isEditorCommandsContext } from '../../../common/editor.js';
import { EditorInput } from '../../../common/editor/editorInput.js';
import { CustomEditorInput } from '../../../contrib/customEditor/browser/customEditorInput.js';
import { WebviewInput } from '../../../contrib/webviewPanel/browser/webviewEditorInput.js';
import { IEditorGroupsService, IEditorGroup, GroupsOrder } from '../../../services/editor/common/editorGroupsService.js';
import { libraryChatIdentity } from './libraryChatIdentity.js';
import { LibraryTabGroup, SavedLibraryTabGroup, SavedTabGroupMember, TabGroupModel } from './libraryTabGroupModel.js';
import { planPaneArrangement } from './libraryPaneArrangement.js';
import { getEditorsTransferVeto, IEditorTransferVeto } from './editorTransferVeto.js';

const STORAGE_KEY = 'library.namedTabGroups';
let model: TabGroupModel | undefined;
let modelStorage: IStorageService | undefined;
const changed = new Emitter<void>();
export const onDidChangeLibraryTabGroups = changed.event;
export function tabGroups(storage: IStorageService): TabGroupModel {
 if (modelStorage !== storage) { model = undefined; modelStorage = storage; }
 return model ??= new TabGroupModel(storage.get(STORAGE_KEY, StorageScope.WORKSPACE));
}
export function saveTabGroups(storage: IStorageService): void {
 storage.store(STORAGE_KEY, tabGroups(storage).serialize(), StorageScope.WORKSPACE, StorageTarget.MACHINE); changed.fire();
}
export function tabIdentity(editor: EditorInput): string | undefined {
 const chat = libraryChatIdentity(editor);
 if (chat.key) return `chat:${chat.key}`;
 if (editor instanceof CustomEditorInput) {
  // An official Codex panel is a chat, keyed like the Library chat of the same thread.
  if (editor.resource.scheme === 'openai-codex') { const thread = /^\/local\/([\w-]+)$/.exec(editor.resource.path)?.[1]; return thread ? `chat:codex-${thread}` : undefined; }
  return `file:${editor.resource.toString()}`;
 }
 if (editor instanceof WebviewInput) {
  try {
   const state = JSON.parse(editor.webview.state ?? '{}');
   if (editor.providerId === 'claudeVSCodePanel') return typeof state.sessionID === 'string' && state.sessionID ? `chat:claude-${state.sessionID}` : undefined;
   const resource = state.resource;
   if (resource?.kind === 'chat') return resource.key ? `chat:${resource.key}` : resource.draftId ? `draft:${resource.draftId}` : undefined;
  } catch { return undefined; }
  return undefined;
 }
 return editor.resource ? `file:${editor.resource.toString()}` : undefined;
}
export function nativeChatAlias(editor: EditorInput): string | undefined {
 if (!(editor instanceof WebviewInput)) return undefined;
 try {
  const resource = JSON.parse(editor.webview.state ?? '{}').resource;
  const key = resource?.kind === 'chat' && resource.meta?.nativeKey;
  return typeof key === 'string' && key ? `chat:${key}` : undefined;
 } catch { return undefined; }
}
// Panels without a persisted session ID can still participate while they are open.
const temporaryKeys = new WeakMap<EditorInput, string>();
export function membershipKey(editor: EditorInput): string {
 const stable = tabIdentity(editor);
 let temporary = temporaryKeys.get(editor);
 if (stable) {
  if (temporary && model) {
   temporaryKeys.delete(editor);
   if (model.replaceKey(temporary, stable)) modelStorage?.store(STORAGE_KEY, model.serialize(), StorageScope.WORKSPACE, StorageTarget.MACHINE);
  }
  return stable;
 }
 if (!temporary) { temporary = 'open-tab:' + generateUuid(); temporaryKeys.set(editor, temporary); }
 return temporary;
}
let arranging = false;
export function transferTabMembership(storage: IStorageService, source: number, target: number, editor: EditorInput): void {
 if (arranging || source === target) return;
 const key = membershipKey(editor);
 const model = tabGroups(storage);
 if (!model.groupFor(String(source), key)) return;
 model.transfer(String(source), String(target), key);
 saveTabGroups(storage);
}
export function reconcileTabMove(storage: IStorageService, group: IEditorGroup, editor: EditorInput, allowRemove = true): void {
 if (arranging) return;
 const key = membershipKey(editor);
 if (key && tabGroups(storage).reconcileMove(String(group.id), key, group.getEditors(EditorsOrder.SEQUENTIAL).map(membershipKey), allowRemove)) saveTabGroups(storage);
}

function groupEditors(pane: IEditorGroup, group: LibraryTabGroup): EditorInput[] {
 return pane.getEditors(EditorsOrder.SEQUENTIAL).filter(editor => group.keys.includes(membershipKey(editor)));
}

export function moveNamedTabGroup(storage: IStorageService, source: IEditorGroup, target: IEditorGroup, id: string, showVeto: (veto: IEditorTransferVeto) => void, index = target.count): boolean {
 const model = tabGroups(storage);
 const group = model.groups(String(source.id)).find(group => group.id === id);
 if (!group) return false;
 const editors = groupEditors(source, group);
 if (!editors.length) return false;
 const veto = source === target ? undefined : getEditorsTransferVeto(editors, source.id, target.id);
 if (veto) { showVeto(veto); return false; }
 const active = source.activeEditor && editors.includes(source.activeEditor) ? source.activeEditor : editors[0];
 const targetEditors = target.getEditors(EditorsOrder.SEQUENTIAL);
 // A whole group inserted beside another group stays separate.
 const previous = targetEditors[index - 1];
 const next = targetEditors[index];
 const neighbor = previous && model.groupFor(String(target.id), membershipKey(previous));
 if (neighbor && neighbor.id !== id && next && neighbor.keys.includes(membershipKey(next))) {
  index = targetEditors.findIndex(editor => neighbor.keys.includes(membershipKey(editor)));
 }

 arranging = true;
 try {
  if (source === target) {
   const start = index - targetEditors.slice(0,index).filter(editor => editors.includes(editor)).length;
   const move = editors.map((editor, offset) => ({editor, options:{index:start+offset,preserveFocus:true}}));
   if (start > targetEditors.indexOf(editors[0])) move.reverse();
   source.moveEditors(move, target);
  } else {
   const moved = source.moveEditors(editors.map((editor, offset) => ({editor, options:{index:index+offset,pinned:true,preserveFocus:true}})), target);
   if (!moved) return false;
   model.moveGroup(String(source.id), String(target.id), id);
  }
 } finally { arranging = false; }
 saveTabGroups(storage);
 void target.openEditor(active);
 target.focus();
 return true;
}

const pendingGroups = new Set<string>();
CommandsRegistry.registerCommand('_library.closeTabGroup', async (accessor, paneId: number, id: string) => {
 const groups = accessor.get(IEditorGroupsService);
 const storage = accessor.get(IStorageService);
 const notification = accessor.get(INotificationService);
 const pane = groups.getGroup(paneId);
 const model = tabGroups(storage);
 const group = model.groups(String(paneId)).find(group => group.id === id);
 if (!pane || !group || pendingGroups.has(id)) return;
 const editors = groupEditors(pane, group);
 if (!editors.length) return;
 const registry = Registry.as<IEditorFactoryRegistry>(EditorExtensions.EditorFactory);
 const tabs: SavedTabGroupMember[] = [];
 for (const editor of editors) {
  const serializer = registry.getEditorSerializer(editor);
  const value = serializer?.canSerialize(editor) ? serializer.serialize(editor) : undefined;
  if (typeof value !== 'string' || editor.hasCapability(EditorInputCapabilities.CannotClose)) {
   notification.warn(`“${editor.getName()}” cannot be saved in a closed tab group.`);
   return;
  }
  tabs.push({key:membershipKey(editor),alias:nativeChatAlias(editor),typeId:editor.typeId,value});
 }
 pendingGroups.add(id);
 try {
  if (await pane.closeEditors(editors) && editors.every(editor => !pane.contains(editor))) {
   model.closeGroup(String(paneId), id, tabs);
   saveTabGroups(storage);
  }
 } finally { pendingGroups.delete(id); }
});

CommandsRegistry.registerCommand('_library.focusUnusedChat', async (accessor, column: number) => {
 const pane = accessor.get(IEditorGroupsService).getGroups(GroupsOrder.GRID_APPEARANCE)[column - 1];
 if (!pane) return false;
 for (const editor of pane.getEditors(EditorsOrder.SEQUENTIAL)) {
  if (!(editor instanceof WebviewInput) || editor.providerId !== 'library.conversation') continue;
  try {
   const {resource,storage} = JSON.parse(editor.webview.state ?? '{}');
   if (resource?.kind !== 'chat' || !resource.draftId || resource.key || resource.runId || !storage ||
       Object.keys(resource.meta ?? {}).some(key => key !== 'source' && (key !== 'nativeKey' || resource.meta.nativeKey))) continue;
   const value = storage['library.workbench.conversation.draft:' + resource.draftId];
   const draft = value ? JSON.parse(value).record : {};
   if (!draft || draft.text || draft.attachments?.length || draft.pending || draft.sent?.length || draft.runId || draft.nativeKey) continue;
   await pane.openEditor(editor);
   pane.focus();
   return true;
  } catch { continue; }
 }
 return false;
});

function groupChoices(model: TabGroupModel, panes: readonly IEditorGroup[]) {
 const open = panes.flatMap((pane, index) => model.groups(String(pane.id))
  .filter(group => groupEditors(pane, group).length)
  .map(group => ({label:group.name,description:`Pane ${index+1}`,id:group.id})));
 const closed = model.savedGroups().map(group => ({label:group.name,description:'Closed',id:group.id}));
 return [...open, ...closed];
}

// Actions other contributions put in the pane's overflow that this menu leaves to the Command Palette.
const LEFT_TO_PALETTE = new Set(['workbench.action.closeEditorsInGroup', 'workbench.action.closeUnmodifiedEditors', 'workbench.action.closeFinishedLibrarySessions',
 'workbench.action.showEditorsInGroup', 'workbench.action.toggleKeepEditors', 'workbench.action.toggleMaximizeEditorGroup', 'workbench.action.toggleEditorGroupLock',
 'workbench.action.lockEditorGroup', 'workbench.action.unlockEditorGroup', 'workbench.action.configureEditor', 'editor.reopenWith', 'library.arrange', '_library.createGroupFromPane']);

export function createLibraryPaneMenu(action: IAction, target: IEditorGroup, services: IInstantiationService, menus: IContextMenuService, menuAsChild = false, extra: () => IAction[] = () => []) {
 const item: DropdownMenuActionViewItem = new DropdownMenuActionViewItem(action, {
  getActions: () => {
   const actions = services.invokeFunction(accessor => libraryPaneActions(accessor.get(IStorageService), accessor.get(IEditorGroupsService), accessor.get(IContextViewService), services, target, accessor.get(ICommandService), () => item.element!));
   // What the active editor itself adds (diff view, terminal actions) stays; splitting is on the tab menu, drag and keys.
   const additional = extra().filter(a => !LEFT_TO_PALETTE.has(a.id) && !a.id.startsWith('workbench.action.splitEditor') && a.id !== Separator.ID);
   return additional.length ? [...actions, new Separator(), ...additional] : actions;
  }
 }, menus, {classNames:'codicon codicon-ellipsis', menuAsChild});
 return item;
}

function libraryPaneActions(storage: IStorageService, groups: IEditorGroupsService, views: IContextViewService, services: IInstantiationService, target: IEditorGroup, commands: ICommandService, anchor: () => HTMLElement) {
 const panes = groups.getGroups(GroupsOrder.GRID_APPEARANCE).filter(pane => pane.windowId === target.windowId);
 const count = target.getEditors(EditorsOrder.SEQUENTIAL).length;
 const live = () => groups.getGroup(target.id) === target;
 const chat = target.activeEditor && libraryChatIdentity(target.activeEditor).isChat ? target.activeEditor : undefined;
 const inPane = (id: string, label: string, enabled = true) => toAction({id, label, enabled, run: () => {
  if (!live()) return;
  target.focus();
  return commands.executeCommand(id, {groupId: target.id});
 }});
 const tabGroupActions: IAction[] = groupChoices(tabGroups(storage), panes).map(({id,label}) => toAction({
  id: 'library.openTabGroup', label: localize('library.openGroup', "Open {0}", label), run: () => commands.executeCommand('_library.openTabGroup', target.id, id)
 }));
 if (tabGroupActions.length) tabGroupActions.push(new Separator());
 tabGroupActions.push(
  toAction({id:'_library.createTabGroup',label:localize('library.groupThisTab', "Group This Tab…"),enabled:!!target.activeEditor,run:()=>{
   if (!target.activeEditor || !live()) return;
   return commands.executeCommand('_library.createTabGroup',{groupId:target.id,editorIndex:target.getIndexOfEditor(target.activeEditor)});
  }}),
  inPane('_library.createGroupFromPane', localize('library.groupAllTabs', "Group All Tabs in Pane…"), count > 0)
 );
 const maximized = groups.getPart(target).hasMaximizedGroup();
 return [
  toAction({id:'_library.selectTabs',label:localize('library.selectTabsMenu', "Select Tabs…"),enabled:count>0,run:()=>{
   // The menu closes and restores focus first, so the list keeps it.
   setTimeout(() => { if (live()) showSelectTabs(views, services, target, anchor()); }, 0);
  }}),
  inPane('workbench.action.closeFinishedLibrarySessions',localize('library.closeFinished', "Close Finished Sessions"),count>0),
  new Separator(),
  inPane('library.newNote',localize('library.newNoteMenu', "New Note")),
  new SubmenuAction('library.tabGroups',localize('library.tabGroupsMenu', "Tab Groups"),tabGroupActions),
  new Separator(),
  ...(groups.getPart(target).count > 1 || maximized ? [toAction({id:'library.maximize',label:maximized?localize('library.restorePanes', "Restore Pane Layout"):localize('library.maximize', "Maximize Pane"),run:()=>{
   if (!live()) return;
   target.focus();
   return commands.executeCommand('workbench.action.toggleMaximizeEditorGroup');
  }})] : []),
  toAction({id:'library.newWindow',label:localize('library.openNewWindow', "Open New Window"),run:()=>commands.executeCommand('_library.newWindow')}),
  toAction({id:'library.chatToNewWindow',label:localize('library.chatToNewWindow', "Open Current Chat in a New Window"),enabled:!!chat,run:()=>{
   if (!chat || !live() || !target.contains(chat)) return;
   return commands.executeCommand('workbench.action.moveEditorToNewWindow', {groupId: target.id, editorIndex: target.getIndexOfEditor(chat)});
  }})
 ];
}

// An editor window that shares this renderer; File > New Window opens a separate one. Tabs drag between both kinds.
CommandsRegistry.registerCommand('_library.newWindow', async accessor => {
 const commands = accessor.get(ICommandService);
 const part = await accessor.get(IEditorGroupsService).createAuxiliaryEditorPart();
 return commands.executeCommand('_library.paneAdd', {groupId: part.activeGroup.id});
});

CommandsRegistry.registerCommand('_library.selectTabs', accessor => {
 const group = accessor.get(IEditorGroupsService).activeGroup as IEditorGroup & { element?: HTMLElement };
 if (group.element) showSelectTabs(accessor.get(IContextViewService), accessor.get(IInstantiationService), group, group.element);
});

CommandsRegistry.registerCommand('_library.openTabGroup', async (accessor, paneId?: number, groupId?: string) => {
 const groups = accessor.get(IEditorGroupsService);
 const storage = accessor.get(IStorageService);
 const quick = accessor.get(IQuickInputService);
 const instantiation = accessor.get(IInstantiationService);
 const notification = accessor.get(INotificationService);
 const target = paneId === undefined ? groups.activeGroup : groups.getGroup(paneId);
 if (!target) return;
 const panes = () => groups.getGroups(GroupsOrder.GRID_APPEARANCE).filter(pane => pane.windowId === target.windowId);
 const model = tabGroups(storage);
 const chosen = groupId ? {id:groupId} : await quick.pick(groupChoices(model, panes()), {title:'Open tab group'});
 if (!chosen || pendingGroups.has(chosen.id)) return;
 for (const pane of panes()) {
  const group = model.groups(String(pane.id)).find(group => group.id === chosen.id);
  if (!group) continue;
  const editors = groupEditors(pane, group);
  if (!editors.length) continue;
  if (group.collapsed) {
   model.toggle(String(pane.id), group.id);
   saveTabGroups(storage);
  }
  await pane.openEditor(pane.activeEditor && editors.includes(pane.activeEditor) ? pane.activeEditor : editors[0]);
  pane.focus();
  return;
 }
 const saved = model.savedGroups().find(group => group.id === chosen.id);
 if (!saved || groups.getGroup(target.id) !== target) return;
 pendingGroups.add(saved.id);
 try {
  await restoreTabGroup(storage, saved, target, panes(), instantiation);
 } catch {
  notification.warn(`Could not open “${saved.name}”.`);
 } finally { pendingGroups.delete(saved.id); }
});

async function restoreTabGroup(storage: IStorageService, saved: SavedLibraryTabGroup, target: IEditorGroup, panes: readonly IEditorGroup[], instantiation: IInstantiationService): Promise<void> {
 const registry = Registry.as<IEditorFactoryRegistry>(EditorExtensions.EditorFactory);
 const existing = new Map<string, {pane: IEditorGroup; editor: EditorInput}>();
 for (const pane of [target, ...panes.filter(pane => pane !== target)]) {
  for (const editor of pane.getEditors(EditorsOrder.SEQUENTIAL)) {
   const key = membershipKey(editor);
   if (!existing.has(key)) existing.set(key, {pane,editor});
  }
 }
 for (const entry of [...existing.values()]) {
  const alias = nativeChatAlias(entry.editor);
  if (alias && !existing.has(alias)) existing.set(alias, entry);
 }
 const created: EditorInput[] = [];
 try {
  const members = saved.tabs.map(tab => {
   const open = existing.get(tab.key) ?? (tab.alias ? existing.get(tab.alias) : undefined);
   if (open) {
    if (open.pane !== target && typeof open.editor.canMove(open.pane.id, target.id) === 'string') throw new Error('Editor cannot move');
    return open;
   }
   const editor = registry.getEditorSerializer(tab.typeId)?.deserialize(instantiation,tab.value);
   if (!editor) throw new Error('Editor cannot be restored');
   created.push(editor);
   return {pane:undefined,editor};
  });
  for (const {pane, editor} of members) {
   if (pane && pane !== target) pane.moveEditor(editor,target,{pinned:true,preserveFocus:true});
  }
  await target.openEditors(created.map(editor => ({editor,options:{pinned:true,preserveFocus:true,inactive:true}})));
  const editors = members.map(member => member.editor);
  if (!editors.every(editor => target.contains(editor))) throw new Error('Group could not be restored');
  tabGroups(storage).restoreGroup(String(target.id), saved, editors.map(membershipKey));
  makeContiguous(target, editors, true);
  saveTabGroups(storage);
  await target.openEditor(editors[0]);
  target.focus();
 } finally {
  for (const editor of created) if (!target.contains(editor)) editor.dispose();
 }
}
function makeContiguous(group: IEditorGroup, editors: EditorInput[], inOrder = false): void {
 const all = group.getEditors(EditorsOrder.SEQUENTIAL);
 const current = all.filter(editor => editors.includes(editor));
 const selected = inOrder ? editors : current;
 if (!selected.length) return;
 const start = all.indexOf(current[0]);
 arranging = true;
 try { for (let offset = 0; offset < selected.length; offset++) group.moveEditor(selected[offset], group, {index:start + offset, preserveFocus:true}); }
 finally { arranging = false; }
}
CommandsRegistry.registerCommand('_library.refreshTabGroups', accessor => {
 const groups = accessor.get(IEditorGroupsService); const storage = accessor.get(IStorageService); const model = tabGroups(storage); let modified = false;
 for (const pane of groups.groups) {
  const keys = pane.getEditors(EditorsOrder.SEQUENTIAL).map(membershipKey);
  for (const key of keys) if (key && model.reconcileMove(String(pane.id), key, keys, false)) modified = true;
 }
 if (modified) saveTabGroups(storage); else changed.fire();
});
interface TabContext {groupId:number; editorIndex:number}
function groupSelection(groups: IEditorGroupsService, context?: TabContext) {
 const group=context ? groups.getGroup(context.groupId) : groups.activeGroup;
 if (!group) return;
 const clicked=context && group.getEditorByIndex(context.editorIndex);
 if (context && !clicked) return;
 return {group,editors:clicked && !group.selectedEditors.includes(clicked) ? [clicked] : [...group.selectedEditors]};
}
interface OpenTabPick { label: string; description?: string; editor: EditorInput; pane: IEditorGroup }
async function pickOpenTabs(quick: IQuickInputService, panes: readonly IEditorGroup[], target: IEditorGroup, preselected: EditorInput[]) {
 const picker = quick.createQuickPick<OpenTabPick>({useSeparators:true});
 picker.title = 'Select tabs for a new group';
 picker.placeholder = 'Search open tabs';
 picker.canSelectMany = true;
 picker.matchOnDescription = true;
 const items: (OpenTabPick | IQuickPickSeparator)[] = [];
 const prechecked: OpenTabPick[] = [];
 const activeTabs: OpenTabPick[] = [];
 for (const pane of [target, ...panes.filter(other => other !== target)]) {
  const label = 'Pane ' + (panes.indexOf(pane) + 1) + (pane === target ? ' (current)' : '');
  const editors = pane.getEditors(EditorsOrder.SEQUENTIAL);
  if (!editors.length) continue;
  items.push({type:'separator', id:String(pane.id), label, buttons:[{iconClass:'codicon codicon-check-all',alwaysVisible:true, tooltip:'Select or clear all tabs in this pane'}]});
  for (const editor of editors) {
   const active = pane.activeEditor === editor;
   const description = [active ? 'Active' : undefined, editor.getDescription()].filter(Boolean).join(' · ');
   const item = {label:editor.getName(),description,editor,pane};
   if (active) activeTabs.push(item);
   items.push(item);
   if (pane === target && preselected.includes(editor)) prechecked.push(item);
  }
 }
 picker.items = items;
 picker.selectedItems = prechecked;
 picker.buttons = [{iconClass:'codicon codicon-eye', tooltip:'Select active tabs in all panes'}];
 picker.onDidTriggerButton(() => { picker.selectedItems = activeTabs; });
 picker.onDidTriggerSeparatorButton(({separator}) => {
  const paneItems = items.filter((item): item is OpenTabPick => 'pane' in item && String(item.pane.id) === separator.id);
  const current = new Set(picker.selectedItems);
  const clear = paneItems.every(item => current.has(item));
  for (const item of paneItems) { if (clear) current.delete(item); else current.add(item); }
  picker.selectedItems = [...current];
 });
 try {
  return await new Promise<readonly OpenTabPick[] | undefined>(resolve => {
   picker.onDidAccept(() => { resolve([...picker.selectedItems]); picker.hide(); });
   picker.onDidHide(() => resolve(undefined));
   picker.show();
  });
 } finally { picker.dispose(); }
}

export function addGroupMembers(storage: IStorageService, target: IEditorGroup, id: string, name: string, editors: readonly EditorInput[]): void {
 const chosen = editors.filter(editor => target.contains(editor)).map(membershipKey);
 if (!chosen.length) return;
 const model = tabGroups(storage);
 model.assign(String(target.id), id, name, chosen);
 const members = new Set(model.groups(String(target.id)).find(group => group.id === id)!.keys);
 makeContiguous(target, target.getEditors(EditorsOrder.SEQUENTIAL).filter(editor => members.has(membershipKey(editor))));
 saveTabGroups(storage);
}
function askGroupName(quick: IQuickInputService): Promise<string | undefined> {
 return quick.input({title:'Name tab group', validateInput:async value => value.trim() ? undefined : 'Enter a name'})
  .then(value => value?.trim());
}

async function createWholePaneGroup(groups: IEditorGroupsService, quick: IQuickInputService, storage: IStorageService, pane: IEditorGroup) {
 if (!pane.getEditors(EditorsOrder.SEQUENTIAL).length) return;
 const name = await askGroupName(quick);
 if (name && groups.getGroup(pane.id) === pane) {
  addGroupMembers(storage, pane, generateUuid(), name, pane.getEditors(EditorsOrder.SEQUENTIAL));
 }
}

CommandsRegistry.registerCommand('_library.createGroupFromPane', async (accessor, ...args: unknown[]) => {
 const context = args.find(isEditorCommandsContext);
 const groups = accessor.get(IEditorGroupsService);
 const pane = context ? groups.getGroup(context.groupId) : groups.activeGroup;
 if (pane) await createWholePaneGroup(groups, accessor.get(IQuickInputService), accessor.get(IStorageService), pane);
});

CommandsRegistry.registerCommand('_library.createTabGroup', async (accessor, context?: TabContext) => {
 const groups = accessor.get(IEditorGroupsService);
 const selection = groupSelection(groups, context);
 if (!selection) return;
 const target = selection.group;
 const quick = accessor.get(IQuickInputService);
 const storage = accessor.get(IStorageService);
 const panes = groups.getPart(target).getGroups(GroupsOrder.GRID_APPEARANCE);
 if (!context) {
  const paneChoices = [target, ...panes.filter(pane => pane !== target)].flatMap(pane => {
   const count = pane.getEditors(EditorsOrder.SEQUENTIAL).length;
   return count ? [{
    label: 'Pane ' + (panes.indexOf(pane) + 1) + (pane === target ? ' (current)' : ''),
    description: count === 1 ? 'All tabs · 1 tab' : 'All tabs · ' + count + ' tabs',
    pane
   }] : [];
  });
  if (!paneChoices.length) return;
  const choice = await quick.pick([...paneChoices, {label:'Select individual tabs…', description:'', pane:undefined}],
   {title:'Create named tab group', placeHolder:'Choose a whole pane or select individual tabs'});
  if (!choice) return;
  if (choice.pane) {
   await createWholePaneGroup(groups, quick, storage, choice.pane);
   return;
  }
 }
 const selected = await pickOpenTabs(quick, panes, target, selection.editors);
 if (!selected?.length) return;
 const name = await askGroupName(quick);
 if (!name || groups.getGroup(target.id) !== target) return;
 const options = groups.enforcePartOptions({closeEmptyGroups:false});
 try {
  for (const {pane, editor} of selected) {
   if (pane !== target && groups.getGroup(pane.id)?.contains(editor)) pane.moveEditor(editor,target,{pinned:true,preserveFocus:true});
  }
  addGroupMembers(storage, target, generateUuid(), name, selected.map(item => item.editor));
 } finally { options.dispose(); }
});
CommandsRegistry.registerCommand('_library.addTabToGroup', async (accessor, context?: TabContext) => {
 const groups = accessor.get(IEditorGroupsService);
 const quick = accessor.get(IQuickInputService);
 const storage = accessor.get(IStorageService);
 const selection = groupSelection(groups, context);
 if (!selection) return;
 const model = tabGroups(storage);
 const options = groups.getPart(selection.group).getGroups(GroupsOrder.GRID_APPEARANCE).flatMap((pane,index) =>
  model.groups(String(pane.id)).map(group => ({label:group.name,description:`Pane ${index+1}`,group,pane})));
 const selected = await quick.pick(options, {title:'Add selected tabs to a group'});
 if (!selected) return;
 const source = selection.group, target = selected.pane;
 for (const editor of [...selection.editors]) {
  if (source !== target && source.contains(editor)) await source.moveEditor(editor,target,{pinned:true,preserveFocus:true});
 }
 addGroupMembers(storage, target, selected.group.id, selected.group.name, selection.editors);
});
CommandsRegistry.registerCommand('_library.removeTabFromGroup', (accessor, context?: TabContext) => {
 const selection=groupSelection(accessor.get(IEditorGroupsService), context);
 if (!selection) return;
 const group = selection.group; const storage = accessor.get(IStorageService);
 const keys = selection.editors.map(membershipKey);
 tabGroups(storage).remove(String(group.id), keys); saveTabGroups(storage);
});

interface ProjectGrouping { assignments: Record<string, string>; projects: { id: string; name: string; prefixes: string[] }[]; providers?: Record<string,string>; includeFiles: boolean }
CommandsRegistry.registerCommand('_library.groupTabsByProject', async (accessor, data: ProjectGrouping) => {
 if (!data || !Array.isArray(data.projects) || !data.assignments) return;
 const groups = accessor.get(IEditorGroupsService); const storage = accessor.get(IStorageService); const model = tabGroups(storage);
 const panes = groups.getGroups(GroupsOrder.GRID_APPEARANCE); // Grid appearance keeps routing stable across reruns.
 const records: {editor:EditorInput; pane:number; bucket:string; label:string}[] = [];
 for (const pane of panes) for (const editor of pane.getEditors(EditorsOrder.SEQUENTIAL)) {
  const key=tabIdentity(editor);if(!key)continue;
  const own=model.groupFor(String(pane.id),key);if(own&&!own.id.startsWith('project:'))continue;
  let projectId:string|undefined, provider:string|undefined;
  if(editor instanceof WebviewInput){try{const resource=JSON.parse(editor.webview.state ?? '{}').resource;const chatKey=resource?.key||resource?.meta?.nativeKey;projectId=data.assignments[chatKey];provider=data.providers?.[chatKey]||resource?.meta?.source||resource?.meta?.provider||chatKey?.split('-')[0];}catch{/* Unrestored webviews are left in place. */}}
  if(!projectId&&!provider&&key.startsWith('chat:')){const chatKey=key.slice(5);projectId=data.assignments[chatKey];provider=data.providers?.[chatKey]||chatKey.split('-')[0];}
  if(data.includeFiles&&key.startsWith('file:')){const uri=key.slice(5);let longest=-1;for(const project of data.projects)for(const prefix of project.prefixes||[]){const root=prefix.replace(/\/$/,'');if((uri===root||uri.startsWith(root+'/'))&&root.length>longest){projectId=project.id;longest=root.length;}}}
  const project=data.projects.find(item=>item.id===projectId);
  if(project)records.push({editor,pane:pane.id,bucket:project.id,label:project.name});
  else if(key.startsWith('chat:')||key.startsWith('draft:'))records.push({editor,pane:pane.id,bucket:`provider:${provider||'other'}`,label:provider==='codex'?'Codex':provider==='claude'?'Claude':'Other chats'});
  else if(data.includeFiles&&key.startsWith('file:'))records.push({editor,pane:pane.id,bucket:'files',label:'Files'});
 }
 const targets=planPaneArrangement(panes.map(pane=>pane.id),records),active=groups.activeGroup,options=groups.enforcePartOptions({closeEmptyGroups:false});
 arranging=true;
 try{
  for(const record of records){const source=groups.groups.find(pane=>pane.contains(record.editor)),target=groups.getGroup(targets.get(record.bucket)!);if(source&&target&&source!==target){const moved=await source.moveEditor(record.editor,target,{preserveFocus:true,pinned:true});if(moved){const key=tabIdentity(record.editor);if(key)model.transfer(String(source.id),String(target.id),key);}}}
  for(const pane of panes){
   const buckets=new Map<string,{name:string;editors:EditorInput[]}>();for(const record of records)if(targets.get(record.bucket)===pane.id&&pane.contains(record.editor)){const bucket=buckets.get(record.bucket)||{name:record.label,editors:[]};bucket.editors.push(record.editor);buckets.set(record.bucket,bucket);}
   const replacements:{id:string;name:string;keys:string[]}[]=[];
   for(const [id,bucket]of buckets){const all=pane.getEditors(EditorsOrder.SEQUENTIAL),selected=all.filter(editor=>bucket.editors.includes(editor)),start=all.indexOf(selected[0]);for(let index=0;index<selected.length;index++)pane.moveEditor(selected[index],pane,{index:start+index,preserveFocus:true});replacements.push({id:`project:${id}`,name:bucket.name,keys:bucket.editors.map(editor=>tabIdentity(editor)!).filter(Boolean)});}
   model.replaceAutomatic(String(pane.id),replacements);
  }
  active.focus();saveTabGroups(storage);
 }finally{arranging=false;options.dispose();}
});
