/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/**
 * What a person started in Library Code. An action run by a button or menu is reported by its action
 * runner (no `from`) and by each place that sends the workbench's `workbenchActionExecuted` (`from`).
 */
export type LibraryActivity =
	| { readonly kind: 'action'; readonly id: string; readonly from?: string }
	| { readonly kind: 'link'; readonly href: string; readonly viewType: string };

let sink: ((activity: LibraryActivity) => void) | undefined;

export function onLibraryActivity(listener: (activity: LibraryActivity) => void): void {
	sink = listener;
}

export function reportLibraryActivity(activity: LibraryActivity): void {
	sink?.(activity);
}

/**
 * Joins the reports of one action: a pane menu item reports from its runner, its menu and its toolbar.
 * No reporter speaks twice for one use, so a repeated reporter starts the next use.
 */
export class LibraryActionReports {

	private pending: { readonly id: string; how: string; readonly from: Set<string | undefined>; readonly at: number }[] = [];

	constructor(private readonly emit: (id: string, how: string) => void, private readonly wait = 1000) { }

	add(id: string, how: string, from: string | undefined, now = Date.now()): void {
		this.flush(now);
		const same = this.pending.find(item => item.id === id && !item.from.has(from));
		if (!same) {
			this.pending.push({ id, how, from: new Set([from]), at: now });
			return;
		}
		same.from.add(from);
		// "click" is only the default; a menu says more.
		if (same.how === 'click') {
			same.how = how;
		}
	}

	get waiting(): boolean { return this.pending.length > 0; }

	flush(now = Infinity): void {
		const due = this.pending.filter(item => now - item.at >= this.wait);
		this.pending = this.pending.filter(item => !due.includes(item));
		for (const item of due) {
			this.emit(item.id, item.how);
		}
	}
}
