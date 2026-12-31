/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { addDisposableListener, onDidRegisterWindow } from '../../../../base/browser/dom.js';
import { mainWindow } from '../../../../base/browser/window.js';
import { LibraryActionReports, onLibraryActivity } from '../../../../base/common/libraryActions.js';
import { Event } from '../../../../base/common/event.js';
import { Disposable, DisposableStore } from '../../../../base/common/lifecycle.js';
import { CommandsRegistry, ICommandService } from '../../../../platform/commands/common/commands.js';
import { IContextMenuService } from '../../../../platform/contextview/browser/contextView.js';
import { IWorkbenchContribution, registerWorkbenchContribution2, WorkbenchPhase } from '../../../common/contributions.js';
import { ILifecycleService } from '../../../services/lifecycle/common/lifecycle.js';
import { libraryClickName, libraryDropdownName, menuOrigin, selectTabsKey } from './libraryUsageControls.js';

const REPORT = '_library.usage';
// Opening a file is counted as its row click; moving through a list is typing, not an action.
const UNCOUNTED = /^(workbench\.files\.openFile$|list\.|quickInput\.)/;

/** A command id is text from source; any other action id may carry a path or a name. */
export function libraryActionName(id: string, isCommand = (id: string) => !!CommandsRegistry.getCommand(id)): string {
	const fixed = isCommand(id) || /^_?library\.[A-Za-z.]+$/.test(id) || id === 'workbench.actions.accounts' || id === 'workbench.actions.manage';
	return fixed && /^[\w.:-]{1,80}$/.test(id) ? id : 'other-action';
}

class LibraryUsage extends Disposable implements IWorkbenchContribution {

	static readonly ID = 'workbench.contrib.libraryUsage';

	private queue: object[] = [];
	private timer: ReturnType<typeof setTimeout> | undefined;
	private press = 0;
	private input = 'menu';
	private menu = 'menu';

	private readonly reports = new LibraryActionReports((id, how) => this.command(id, how));

	constructor(
		@ICommandService private readonly commands: ICommandService,
		@IContextMenuService contextMenus: IContextMenuService,
		@ILifecycleService lifecycle: ILifecycleService
	) {
		super();
		onLibraryActivity(activity => {
			if (activity.kind === 'link') {
				this.record({ type: 'link', surface: activity.viewType, href: activity.href });
			} else if (!UNCOUNTED.test(activity.id)) {
				const how = this.how(activity.from);
				if (how === 'shortcut' || how === 'palette') {
					this.command(activity.id, how); // no runner takes part, so nothing else reports it
				} else {
					this.reports.add(activity.id, how, activity.from);
					this.schedule();
				}
			}
		});
		this._register(contextMenus.onDidShowContextMenu(() => {
			this.menu = menuOrigin(this.input, Date.now() - this.press);
			// A dropdown button already records its own click. Count other menu openings
			// even when the user dismisses the menu without running an action.
			if (this.menu !== 'menu') {
				this.record({ type: 'click', surface: 'workbench', control: 'open-context-menu', how: this.menu });
			}
		}));
		this._register(Event.runAndSubscribe(onDidRegisterWindow, ({ window, disposables }) => this.watch(window, disposables), { window: mainWindow, disposables: this._store }));
		this._register(lifecycle.onBeforeShutdown(() => this.flush(true)));
	}

	private watch(window: Window, disposables: DisposableStore): void {
		disposables.add(addDisposableListener(window, 'mousedown', (e: MouseEvent) => {
			if (!e.isTrusted) { return; }
			this.press = Date.now();
			this.input = e.button === 2 || (e.button === 0 && e.ctrlKey) ? 'right-click' : 'menu';
			// A dropdown opens on press, and the menu then covers it, so no click follows.
			const menu = this.input === 'menu' && e.button === 0 && (e.target as Element)?.closest && libraryDropdownName(e.target as Element);
			if (menu) { this.record({ type: 'click', surface: 'workbench', control: menu, how: 'click' }); }
		}, true));
		disposables.add(addDisposableListener(window, 'keydown', (e: KeyboardEvent) => {
			if (!e.isTrusted) { return; }
			this.press = Date.now();
			this.input = 'shortcut';
			if ((e.key === ' ' || e.key === 'Enter') && (e.target as Element)?.closest) {
				const control = selectTabsKey(e.target as Element, e.key);
				if (control) { this.record({ type: 'click', surface: 'workbench', control, how: 'shortcut' }); }
			}
		}, true));
		const clicked = (e: MouseEvent) => {
			const name = e.isTrusted && (e.target as Element)?.closest && libraryClickName(e.target as Element);
			if (name) {
				this.record({ type: 'click', surface: 'workbench', control: e.button === 1 ? name + ':middle-click' : name, how: e.detail === 0 ? 'shortcut' : 'click' });
			}
		};
		disposables.add(addDisposableListener(window, 'click', clicked, true));
		disposables.add(addDisposableListener(window, 'auxclick', (e: MouseEvent) => { if (e.button === 1) { clicked(e); } }, true));
	}

	private command(id: string, how: string): void {
		this.record({ type: 'command', surface: 'command', control: libraryActionName(id), how });
	}

	private how(from: string | undefined): string {
		switch (from) {
			case 'keybinding': case 'systemWideKeybinding': return 'shortcut';
			case 'quick open': return 'palette';
			case 'menu': return 'menu';
			case 'contextMenu': return this.menu;
			default: return 'click';
		}
	}

	private record(event: object): void {
		this.queue.push({ ts: new Date().toISOString(), ...event });
		this.schedule();
	}

	private schedule(): void {
		this.timer ??= setTimeout(() => this.flush(), 2000);
	}

	private flush(closing = false): void {
		clearTimeout(this.timer);
		this.timer = undefined;
		this.reports.flush(closing ? Infinity : Date.now());
		if (this.reports.waiting) {
			this.schedule();
		}
		const events = this.queue.splice(0);
		if (events.length) {
			this.commands.executeCommand(REPORT, events).catch(() => { /* the Library extension is off: nothing is recorded */ });
		}
	}
}

registerWorkbenchContribution2(LibraryUsage.ID, LibraryUsage, WorkbenchPhase.BlockRestore);
