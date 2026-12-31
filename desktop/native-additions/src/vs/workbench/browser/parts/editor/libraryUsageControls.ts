/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Parts of the window that respond to a click without running an action. Names are fixed text, never what they show.
const CLICKS: readonly [string, string][] = [
	['.library-workspace-tab .workspace-close', 'workspace-close'],
	['.library-workspace-tab [role=tab]', 'workspace-select'],
	['.library-workspace-strip .workspace-all', 'workspace-show-all'],
	['.library-workspace-strip .workspace-add.codicon-new-file', 'workspace-new-file'],
	['.library-workspace-strip .workspace-add.codicon-new-folder', 'workspace-new-folder'],
	['.library-workspace-strip .workspace-add.codicon-add', 'workspace-add'],
	['.library-select-all', 'select-tabs-all'],
	['.library-select-row', 'select-tabs-row'],
	['.library-select-keep', 'select-tabs-keep'],
	['.library-select-close', 'select-tabs-close'],
	['.library-tab-group', 'tab-group'],
	['.tabs-container .tab', 'tab'],
	['.library-tabs-overflow', 'open-tabs-list'],
	['.monaco-breadcrumb-item', 'breadcrumb'],
	['.explorer-viewlet .monaco-list-row', 'explorer-row'],
	['.quick-input-list .monaco-list-row', 'quick-pick-row'],
	['.monaco-dialog-box .monaco-button', 'dialog-button'],
	['.pane > .pane-header', 'view-header'],
	['.monaco-list-row', 'list-row'],
];

export function libraryClickName(target: Element): string | undefined {
	// Buttons run actions, which report themselves.
	if (target.closest('.action-item')) { return undefined; }
	return CLICKS.find(([selector]) => target.closest(selector))?.[1];
}

/** A button that only opens a menu, named by its icon. */
export function libraryDropdownName(target: Element): string | undefined {
	const menu = target.closest('.action-item .monaco-dropdown, .action-item.monaco-dropdown');
	if (!menu) { return undefined; }
	const icon = [...menu.querySelectorAll('.codicon'), menu].map(node => /\bcodicon-([a-z-]+)/.exec(node.className)?.[1]).find(Boolean);
	return 'open-menu:' + (icon ?? 'text');
}

export function selectTabsKey(target: Element, key: string): string | undefined {
	if (key === ' ' && target.closest('.library-select-row')) {
		return libraryClickName(target);
	}
	if (key === 'Enter' && target.closest('.library-select-tabs') && !target.closest('button')) {
		return 'select-tabs-keep';
	}
	return undefined;
}

export function menuOrigin(input: string, age: number): string {
	return age >= 1000 ? 'menu' : input;
}
