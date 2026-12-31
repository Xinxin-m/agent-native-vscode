/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/* "Select Tabs…": tick the tabs of one pane, then close them or keep only them. */
import './media/librarySelectTabs.css';
import { $, addDisposableListener, append, EventType, getWindow, trackFocus } from '../../../../base/browser/dom.js';
import { StandardKeyboardEvent } from '../../../../base/browser/keyboardEvent.js';
import { KeyCode } from '../../../../base/common/keyCodes.js';
import { DisposableStore } from '../../../../base/common/lifecycle.js';
import { localize } from '../../../../nls.js';
import { IContextViewService } from '../../../../platform/contextview/browser/contextView.js';
import { IInstantiationService } from '../../../../platform/instantiation/common/instantiation.js';
import { EditorResourceAccessor, EditorsOrder, SideBySideEditor, Verbosity } from '../../../common/editor.js';
import { EditorInput } from '../../../common/editor/editorInput.js';
import { IEditorGroup } from '../../../services/editor/common/editorGroupsService.js';
import { DEFAULT_LABELS_CONTAINER, ResourceLabels } from '../../labels.js';

export const FILTER_ABOVE = 8;

export function showSelectTabs(views: IContextViewService, services: IInstantiationService, group: IEditorGroup, anchor: HTMLElement): void {
	const editors = group.getEditors(EditorsOrder.SEQUENTIAL);
	if (!editors.length) { return; }
	const returnFocus = () => group.focus();
	views.showContextView({
		getAnchor: () => anchor,
		render: container => {
			const store = new DisposableStore();
			const labels = store.add(services.createInstance(ResourceLabels, DEFAULT_LABELS_CONTAINER));
			const selected = new Set<EditorInput>();
			let shown: readonly EditorInput[] = editors;
			let anchorRow: EditorInput | undefined;
			let current = Math.max(0, editors.indexOf(group.activeEditor!));

			const root = append(container, $('div.library-select-tabs', { role: 'dialog', 'aria-label': localize('library.selectTabs.title', "Select tabs in this pane") }));
			append(root, $('div.library-select-heading', undefined, localize('library.selectTabs.heading', "Select tabs in this pane ({0})", editors.length)));
			const filter = editors.length > FILTER_ABOVE
				? append(root, $<HTMLInputElement>('input.library-select-filter', { type: 'text', placeholder: localize('library.selectTabs.filter', "Filter tabs"), 'aria-label': localize('library.selectTabs.filter', "Filter tabs") }))
				: undefined;
			const all = append(root, $('div.library-select-row.library-select-all', { role: 'checkbox', tabindex: '0' }));
			const allBox = append(all, $('span.library-select-box.codicon'));
			append(all, $('span', undefined, localize('library.selectTabs.all', "Select all")));
			const list = append(root, $('div.library-select-list.show-file-icons', { role: 'listbox', 'aria-multiselectable': 'true', 'aria-label': localize('library.selectTabs.list', "Tabs") }));
			const footer = append(root, $('div.library-select-footer'));
			const keep = append(footer, $<HTMLButtonElement>('button.library-select-keep', { type: 'button' }));
			const close = append(footer, $<HTMLButtonElement>('button.library-select-close', { type: 'button' }));
			append(root, $('div.library-select-hint', undefined, localize('library.selectTabs.hint', "Space ticks · Shift extends · Enter keeps ticked · Esc cancels")));

			const rows = new Map<EditorInput, HTMLElement>();
			for (const editor of editors) {
				const row = $('div.library-select-row', { role: 'option', tabindex: '-1', title: editor.getTitle(Verbosity.LONG) });
				append(row, $('span.library-select-box.codicon'));
				const label = append(row, $('span.library-select-label'));
				const resource = EditorResourceAccessor.getOriginalUri(editor, { supportSideBySide: SideBySideEditor.PRIMARY });
				labels.create(label).setResource({ name: editor.getName(), resource }, { icon: editor.getIcon(), extraClasses: editor.getLabelExtraClasses(), italic: !group.isPinned(editor) });
				if (editor.isDirty()) { append(row, $('span.library-select-note', undefined, localize('library.selectTabs.unsaved', "Unsaved"))); }
				if (editor === group.activeEditor) { append(row, $('span.library-select-note', undefined, localize('library.selectTabs.current', "Current"))); }
				rows.set(editor, row);
			}

			const update = () => {
				for (const [editor, row] of rows) {
					const on = selected.has(editor);
					row.setAttribute('aria-selected', String(on));
					row.firstElementChild!.classList.toggle('codicon-check', on);
				}
				const ticked = shown.filter(editor => selected.has(editor)).length;
				const state = !ticked ? 'false' : ticked === shown.length ? 'true' : 'mixed';
				all.setAttribute('aria-checked', state);
				allBox.classList.toggle('codicon-check', state === 'true');
				allBox.classList.toggle('codicon-dash', state === 'mixed');
				const others = editors.length - selected.size;
				keep.textContent = localize('library.selectTabs.keep', "Keep selected, close others ({0})", selected.size ? others : 0);
				close.textContent = localize('library.selectTabs.closeSelected', "Close selected ({0})", selected.size);
				keep.disabled = !selected.size || !others;
				close.disabled = !selected.size;
			};
			const visible = () => {
				list.replaceChildren(...shown.map(editor => rows.get(editor)!));
				if (!shown.length) { append(list, $('div.library-select-empty', undefined, localize('library.selectTabs.none', "No tab matches"))); }
				current = Math.min(current, Math.max(0, shown.length - 1));
				shown.forEach((editor, index) => rows.get(editor)!.tabIndex = index === current ? 0 : -1);
				update();
			};
			const focusRow = (index: number) => {
				if (!shown.length) { return; }
				current = Math.max(0, Math.min(shown.length - 1, index));
				shown.forEach((editor, i) => rows.get(editor)!.tabIndex = i === current ? 0 : -1);
				rows.get(shown[current])!.focus();
			};
			const tick = (editor: EditorInput, on: boolean, range: boolean) => {
				const from = range && anchorRow ? shown.indexOf(anchorRow) : -1;
				const to = shown.indexOf(editor);
				const targets = from < 0 ? [editor] : shown.slice(Math.min(from, to), Math.max(from, to) + 1);
				for (const target of targets) { on ? selected.add(target) : selected.delete(target); }
				if (from < 0) { anchorRow = editor; }
				update();
			};
			const tickAll = () => {
				const on = all.getAttribute('aria-checked') !== 'true';
				for (const editor of shown) { on ? selected.add(editor) : selected.delete(editor); }
				update();
			};
			const apply = async (closing: EditorInput[]) => {
				views.hideContextView();
				// The editor asks about unsaved files; Reopen Closed Editor brings the batch back.
				await group.closeEditors(closing.filter(editor => group.contains(editor)), { preserveFocus: true });
				returnFocus();
			};
			const keepSelected = () => { if (!keep.disabled) { apply(editors.filter(editor => !selected.has(editor))); } };

			for (const [editor, row] of rows) {
				store.add(addDisposableListener(row, EventType.CLICK, event => {
					current = shown.indexOf(editor);
					tick(editor, !selected.has(editor), event.shiftKey);
					focusRow(current);
				}));
			}
			store.add(addDisposableListener(all, EventType.CLICK, tickAll));
			store.add(addDisposableListener(keep, EventType.CLICK, keepSelected));
			store.add(addDisposableListener(close, EventType.CLICK, () => apply([...selected])));
			if (filter) {
				store.add(addDisposableListener(filter, EventType.INPUT, () => {
					const query = filter.value.trim().toLowerCase();
					shown = editors.filter(editor => (editor.getName() + ' ' + (editor.getDescription() ?? '')).toLowerCase().includes(query));
					current = 0;
					visible();
				}));
			}
			store.add(addDisposableListener(root, EventType.KEY_DOWN, e => {
				const event = new StandardKeyboardEvent(e);
				const inList = list.contains(e.target as Node);
				const handled = () => { event.preventDefault(); event.stopPropagation(); };
				if (event.keyCode === KeyCode.Escape) {
					handled(); views.hideContextView(); returnFocus();
				} else if (event.keyCode === KeyCode.DownArrow || event.keyCode === KeyCode.UpArrow) {
					handled();
					const next = inList ? current + (event.keyCode === KeyCode.DownArrow ? 1 : -1) : current;
					const from = shown[current];
					focusRow(next);
					if (event.shiftKey && inList && from) {
						anchorRow ??= from;
						if (!selected.has(anchorRow)) { selected.add(anchorRow); }
						tick(shown[current], true, true);
					}
				} else if (event.keyCode === KeyCode.Home && inList) {
					handled(); focusRow(0);
				} else if (event.keyCode === KeyCode.End && inList) {
					handled(); focusRow(shown.length - 1);
				} else if (event.keyCode === KeyCode.Space && inList) {
					handled(); tick(shown[current], !selected.has(shown[current]), event.shiftKey);
				} else if (event.keyCode === KeyCode.Space && e.target === all) {
					handled(); tickAll();
				} else if (event.keyCode === KeyCode.Enter && e.target !== keep && e.target !== close) {
					handled(); keepSelected();
				} else if (event.keyCode === KeyCode.Tab) {
					const stops = [filter, all, shown.length ? rows.get(shown[current]) : undefined, keep, close]
						.filter((stop): stop is HTMLElement => !!stop && !(stop as HTMLButtonElement).disabled);
					const at = stops.indexOf(e.target as HTMLElement);
					handled();
					stops[(at + (event.shiftKey ? stops.length - 1 : 1)) % stops.length].focus();
				}
			}));

			visible();
			const focus = store.add(trackFocus(root));
			store.add(focus.onDidBlur(() => views.hideContextView()));
			getWindow(root).queueMicrotask(() => filter ? filter.focus() : focusRow(current));
			return store;
		},
		focus: () => { },
		onDOMEvent: (event, activeElement) => {
			if (event.type === EventType.MOUSE_DOWN && !(event.target as HTMLElement).closest?.('.library-select-tabs')) { views.hideContextView(); }
		}
	});
}
