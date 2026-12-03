/* Persistent membership for named groups inside an editor pane. */
export const libraryGroupColors = {Blue:'#8ab4f8', Green:'#81c995', Purple:'#c58af9', Orange:'#fcad70', Pink:'#f28bcb', Cyan:'#78d9ec', Red:'#f28b82', Yellow:'#fdd663', Grey:'#bdc1c6'};
export type LibraryGroupColor = keyof typeof libraryGroupColors;
export interface LibraryTabGroup { id: string; name: string; collapsed: boolean; color?: LibraryGroupColor; keys: string[] }
export interface SavedTabGroupMember { key: string; alias?: string; typeId: string; value: string }
export interface SavedLibraryTabGroup extends LibraryTabGroup { tabs: SavedTabGroupMember[] }
export class TabGroupModel {
 private panes: Record<string, LibraryTabGroup[]> = {};
 private saved = new Map<string, SavedLibraryTabGroup>();
 constructor(serialized?: string) {
  if (serialized) { try {
   const value: unknown = JSON.parse(serialized);
   if (value && typeof value === 'object' && !Array.isArray(value)) {
    const panes = 'panes' in value && value.panes && typeof value.panes === 'object' ? value.panes : value;
    const groupsById = new Map<string, LibraryTabGroup>();
    for (const [pane, groups] of Object.entries(panes)) {
     if (!Array.isArray(groups)) continue;
     for (const g of groups) {
      if (!g || typeof g.id !== 'string' || typeof g.name !== 'string' || !Array.isArray(g.keys)) continue;
      const keys = g.keys.filter((key: unknown): key is string => typeof key === 'string');
      if (!keys.length) continue;
      const previous = groupsById.get(g.id);
      if (previous) {
       previous.keys = [...new Set([...previous.keys, ...keys])];
       continue;
      }
      const group: LibraryTabGroup = {id:g.id,name:g.name,color:Object.hasOwn(libraryGroupColors,g.color)?g.color:undefined,collapsed:!!g.collapsed,keys:[...new Set<string>(keys)]};
      (this.panes[pane] ||= []).push(group);
      groupsById.set(group.id, group);
     }
    }
    if ('saved' in value && Array.isArray(value.saved)) {
     for (const group of value.saved) {
      if (!group || typeof group.id !== 'string' || typeof group.name !== 'string' || !Array.isArray(group.tabs) || groupsById.has(group.id)) continue;
      const tabs: SavedTabGroupMember[] = group.tabs.filter((tab: SavedTabGroupMember) => tab && typeof tab.key === 'string' && typeof tab.typeId === 'string' && typeof tab.value === 'string');
      if (tabs.length) this.saved.set(group.id, {id:group.id,name:group.name,color:Object.hasOwn(libraryGroupColors,group.color)?group.color:undefined,collapsed:!!group.collapsed,keys:tabs.map(tab => tab.key),tabs});
     }
    }
   }
  } catch { /* Ignore corrupt saved state. */ } }
 }
 replaceKey(previous: string, next: string): boolean {
  let changed = false;
  for (const [pane, groups] of Object.entries(this.panes)) {
   const group = groups.find(candidate => candidate.keys.includes(previous));
   if (!group) continue;
   const keys = [...new Set(group.keys.map(key => key === previous ? next : key))];
   group.keys.splice(0, group.keys.length, ...keys);
   for (const other of groups) {
    if (other !== group) other.keys = other.keys.filter(key => key !== next);
   }
   this.panes[pane] = groups.filter(group => group.keys.length);
   changed = true;
  }
  return changed;
 }
 serialize(): string {
  // A renderer-only identity cannot resolve to a tab after a restart.
  return JSON.stringify({panes:this.panes,saved:this.savedGroups()}, (key, value) => key === 'keys' ? value.filter((member: string) => !member.startsWith('open-tab:')) : value);
 }
 groups(pane: string): readonly LibraryTabGroup[] { return this.panes[pane] || []; }
 savedGroups(): readonly SavedLibraryTabGroup[] { return [...this.saved.values()]; }
 groupFor(pane: string, key: string): LibraryTabGroup | undefined { return this.groups(pane).find(group => group.keys.includes(key)); }
 dissolve(pane: string, id: string): void {
  this.panes[pane] = this.groups(pane).filter(group => group.id !== id);
  this.saved.delete(id);
 }
 closeGroup(pane: string, id: string, tabs: SavedTabGroupMember[]): void {
  const group = this.groups(pane).find(candidate => candidate.id === id);
  if (!group || !tabs.length) return;
  this.dissolve(pane, id);
  this.saved.set(id, {...group,keys:tabs.map(tab => tab.key),tabs});
 }
 restoreGroup(pane: string, group: SavedLibraryTabGroup, keys: string[]): void {
  if (!keys.length) return;
  this.assign(pane, group.id, group.name, keys);
  this.update(pane, group.id, {color:group.color});
 }
 remove(pane: string, keys: readonly string[]): void {
  const selected = new Set(keys); this.panes[pane] = this.groups(pane).map(g => ({...g,keys:g.keys.filter(key => !selected.has(key))})).filter(g => g.keys.length);
 }
 assign(pane: string, id: string, name: string, keys: readonly string[]): void {
  if (!keys.length) return;
  const existing = this.groups(pane).find(g => g.id === id); const collapsed = existing?.collapsed || false;
  const combined = [...new Set([...(existing?.keys || []),...keys])];
  for (const owner of Object.keys(this.panes)) {
   if (owner !== pane) this.panes[owner] = this.groups(owner).filter(group => group.id !== id);
  }
  this.saved.delete(id);
  this.remove(pane, combined);
  (this.panes[pane] ||= []).push({id,name,collapsed,color:existing?.color,keys:combined});
 }
 reconcileMove(pane: string, key: string, order: readonly (string | undefined)[], allowRemove = true): boolean {
  const index = order.indexOf(key); if (index < 0) return false;
  const own = this.groupFor(pane, key);
  const before = index > 0 && order[index - 1] ? this.groupFor(pane, order[index - 1]!) : undefined;
  const after = index + 1 < order.length && order[index + 1] ? this.groupFor(pane, order[index + 1]!) : undefined;
  if (before && after && before.id === after.id && own?.id !== before.id) {
   this.assign(pane, before.id, before.name, [key]); return true;
  }
  if (allowRemove && own && own.keys.length > 1 && before?.id !== own.id && after?.id !== own.id) {
   this.remove(pane, [key]); return true;
  }
  return false;
 }
 transfer(source: string, target: string, key: string): void {
  if (source === target) return;
  const group = this.groupFor(source, key); if (!group) return;
  if (group.keys.length > 1) this.remove(source, [key]);
  else this.moveGroup(source, target, group.id);
 }
 moveGroup(source: string, target: string, id: string): void {
  if (source === target) return;
  const group = this.groups(source).find(candidate => candidate.id === id);
  if (!group) return;
  this.assign(target, id, group.name, group.keys);
  this.update(target, id, {color:group.color});
  if (group.collapsed) this.toggle(target, id);
 }
 replaceAutomatic(pane: string, groups: readonly {id: string; name: string; keys: string[]}[]): void {
  const previous = new Map(this.groups(pane).filter(group => group.id.startsWith('project:')).map(group => [group.id, group]));
  this.panes[pane] = this.groups(pane).filter(group => !group.id.startsWith('project:'));
  const manual = new Set(this.groups(pane).flatMap(group=>group.keys));
  for (const group of groups) {
   const old=previous.get(group.id),keys=group.keys.filter(key=>!manual.has(key));
   if(!keys.length)continue;
   this.assign(pane, group.id, old?.name||group.name, keys);
   if (old?.color) this.update(pane, group.id, {color:old.color});
   if (old?.collapsed) this.toggle(pane, group.id);
  }
 }
 update(pane: string, id: string, changes: {name?: string; color?: LibraryGroupColor}): void {
  const group = this.groups(pane).find(g => g.id === id);
  if (group) Object.assign(group,changes);
 }
 toggle(pane: string, id: string): void { const group = this.groups(pane).find(g => g.id === id); if (group) group.collapsed = !group.collapsed; }
}
