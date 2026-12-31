/* Dragging tabs between windows that are separate processes.
 * The drag carries only a label. The window that gets the drop asks the source for each tab, opens it, and
 * the source closes its own copy only once the new one runs. Every failure leaves the source tab as it was. */
import { addDisposableListener, EventType, getWindows, onDidRegisterWindow } from '../../../../base/browser/dom.js';
import { BroadcastDataChannel } from '../../../../base/browser/broadcast.js';
import { mainWindow } from '../../../../base/browser/window.js';
import { DeferredPromise, raceTimeout } from '../../../../base/common/async.js';
import { Event } from '../../../../base/common/event.js';
import { Disposable } from '../../../../base/common/lifecycle.js';
import { parse, stringify } from '../../../../base/common/marshalling.js';
import { URI } from '../../../../base/common/uri.js';
import { generateUuid } from '../../../../base/common/uuid.js';
import { localize } from '../../../../nls.js';
import { ICommandService } from '../../../../platform/commands/common/commands.js';
import { IFileService } from '../../../../platform/files/common/files.js';
import { IInstantiationService } from '../../../../platform/instantiation/common/instantiation.js';
import { INotificationService } from '../../../../platform/notification/common/notification.js';
import { Registry } from '../../../../platform/registry/common/platform.js';
import { IStorageService } from '../../../../platform/storage/common/storage.js';
import { ErrorPlaceholderEditor } from './editorPlaceholder.js';
import { registerWorkbenchContribution2, WorkbenchPhase } from '../../../common/contributions.js';
import { EditorExtensions, EditorInputCapabilities, IEditorFactoryRegistry, IEditorPane, IUntypedEditorInput } from '../../../common/editor.js';
import { EditorInput } from '../../../common/editor/editorInput.js';
import { AbstractTextResourceEditorInput } from '../../../common/editor/textResourceEditorInput.js';
import { INotebookService } from '../../../contrib/notebook/common/notebookService.js';
import { WebviewInput } from '../../../contrib/webviewPanel/browser/webviewEditorInput.js';
import { GroupDirection, IEditorGroup, IEditorGroupsService } from '../../../services/editor/common/editorGroupsService.js';
import { IEditorService } from '../../../services/editor/common/editorService.js';
import { TextFileEditorModel } from '../../../services/textfile/common/textFileEditorModel.js';
import { ITextFileService } from '../../../services/textfile/common/textfiles.js';
import { libraryChatIdentity } from './libraryChatIdentity.js';
import { libraryDraft } from './libraryDraft.js';
import type { LibraryTabGroup } from './libraryTabGroupModel.js';
import { addGroupMembers, nativeChatAlias, saveTabGroups, tabGroups, tabIdentity } from './libraryTabGroups.js';

export const WINDOW_TABS_TYPE = 'application/vnd.library.tabs';
const ANSWER_MS = 10_000;
const PAGE_START_MS = 20_000;
const TERMINAL = 'workbench.editors.terminal';

type NamedGroup = Pick<LibraryTabGroup, 'id' | 'name' | 'color'>;
interface Label { source: string; pane: number; tabs: string[]; group?: NamedGroup }
interface Question { ask: 'tab' | 'close'; pane: number; tab: string; draft?: string }
type Message = { from: string } & (
	{ dragging: boolean } |
	{ to: string; id: string; question: Question } |
	{ to: string; id: string; answer?: string; error?: string });
interface SentTab {
	name: string;
	keys: string[];
	/** Unsent or unsaved content, empty when there is none. */
	draft: string;
	typeId?: string;
	value?: string;
	untyped?: IUntypedEditorInput & { contents?: string };
}
class NoAnswer extends Error { }

/** A file that cannot be read still opens a tab, one that shows the error. */
const opened = (pane: IEditorPane | undefined) => !!pane && pane.getId() !== ErrorPlaceholderEditor.DESCRIPTOR.typeId;

const libraryPage = (editor: EditorInput): editor is WebviewInput => editor instanceof WebviewInput && editor.providerId === 'library.conversation';
const pageState = (editor: WebviewInput) => JSON.parse(editor.webview.state ?? '{}');

/** This renderer's end of the exchange; undefined until the workbench starts. */
export let windowTabs: LibraryWindowTabs | undefined;

export class LibraryWindowTabs extends Disposable {
	static readonly ID = 'workbench.contrib.libraryWindowTabs';
	private readonly id = generateUuid();
	private readonly channel = this._register(new BroadcastDataChannel<Message>('library.windowTabs'));
	private readonly tabIds = new WeakMap<EditorInput, string>();
	private readonly waiting = new Map<string, DeferredPromise<string>>();
	private dragging = false;

	constructor(
		@IEditorGroupsService private readonly groups: IEditorGroupsService,
		@IEditorService private readonly editors: IEditorService,
		@ITextFileService private readonly textFiles: ITextFileService,
		@IFileService private readonly files: IFileService,
		@IInstantiationService private readonly instantiation: IInstantiationService,
		@IStorageService private readonly storage: IStorageService,
		@ICommandService private readonly commands: ICommandService,
		@INotificationService private readonly notification: INotificationService,
	) {
		super();
		windowTabs = this;
		this._register(this.channel.onDidReceiveData(message => this.receive(message)));
		this._register(Event.runAndSubscribe(onDidRegisterWindow, ({ window, disposables }) =>
			disposables.add(addDisposableListener(window, EventType.DRAG_END, () => {
				if (this.dragging) { this.dragging = false; this.channel.postData({ from: this.id, dragging: false }); }
			}, true)), { window: mainWindow, disposables: this._store }));
	}

	// --- the drag

	start(e: DragEvent, pane: IEditorGroup, editors: readonly EditorInput[], group?: NamedGroup): void {
		if (!e.dataTransfer || !editors.length) { return; }
		const label: Label = { source: this.id, pane: pane.id, tabs: editors.map(editor => this.tabId(editor)), group };
		e.dataTransfer.setData(WINDOW_TABS_TYPE, JSON.stringify(label));
		this.dragging = true;
		this.channel.postData({ from: this.id, dragging: true });
	}

	carriedBy(e: DragEvent): boolean { return !!e.dataTransfer?.types.includes(WINDOW_TABS_TYPE); }

	/** Moves the dragged tabs into `pane` at `index`, or into a new pane beside it. */
	async drop(e: DragEvent, pane: IEditorGroup, place: { index?: number; split?: GroupDirection; group?: NamedGroup }): Promise<void> {
		let label: Label;
		try { label = JSON.parse(e.dataTransfer!.getData(WINDOW_TABS_TYPE)); } catch { return; }
		if (typeof label?.source !== 'string' || label.source === this.id || !Array.isArray(label.tabs)) { return; }
		let target = place.split === undefined ? pane : undefined;
		let index = place.index;
		const moved: EditorInput[] = [];
		const problems: string[] = [];
		for (const tab of label.tabs) {
			const ask = (what: Question['ask'], draft?: string) => this.ask(label.source, { ask: what, pane: label.pane, tab, draft });
			try {
				const sent = parse(await ask('tab')) as SentTab;
				target ??= this.groups.addGroup(pane, place.split!);
				const editor = await this.open(sent, target, index, () => ask('close', sent.draft));
				if (target.contains(editor)) {
					moved.push(editor);
					if (index !== undefined) { index = target.getIndexOfEditor(editor) + 1; }
				}
			} catch (error) {
				problems.push(error.message);
			}
		}
		if (target && this.groups.getGroup(target.id)) {
			const group = label.group ?? place.group;
			if (group && moved.length) {
				addGroupMembers(this.storage, target, group.id, group.name, moved);
				if (label.group?.color) { tabGroups(this.storage).update(String(target.id), group.id, { color: label.group.color }); saveTabGroups(this.storage); }
			}
			if (target !== pane && !target.count) { this.groups.removeGroup(target); }
			else if (moved.length) { target.focus(); }
		}
		if (problems.length) { this.notification.warn([...new Set(problems)].join(' ')); }
	}

	// --- the window that gets the tab

	private async open(sent: SentTab, target: IEditorGroup, index: number | undefined, closeSource: () => Promise<string>): Promise<EditorInput> {
		const differs = () => new Error(localize('library.move.twoDrafts', "“{0}” was not moved: both windows hold different unsent or unsaved text for it. Both were kept.", sent.name));
		const release = async () => {
			// Without an answer the source may or may not have closed. Two tabs lose nothing, so this one stays.
			try { await closeSource(); } catch (error) { if (!(error instanceof NoAnswer)) { throw error; } }
		};

		const shown = sent.typeId === WebviewInput.typeId ? this.findOpen(sent.keys) : undefined;
		if (shown) {
			const here = this.draftOf(shown.editor);
			if (sent.draft && here && here !== sent.draft) { throw differs(); }
			if (sent.draft && libraryChatIdentity(shown.editor).isChat && !libraryPage(shown.editor)) {
				throw new Error(localize('library.move.officialHere', "“{0}” was not moved: this window has it open in an official Claude or Codex panel, which cannot take the unsent text.", sent.name));
			}
			if (!sent.draft || here) {
				await release();
				await shown.pane.openEditor(shown.editor, { pinned: true });
				shown.pane.focus();
				return shown.editor;
			}
			target = shown.pane;
			index = target.getIndexOfEditor(shown.editor);
		}

		const failed = () => new Error(localize('library.move.notOpened', "“{0}” could not open in this window, so it stayed where it was.", sent.name));
		if (sent.untyped) { return this.openUntyped(sent, target, index, differs, failed, release); }

		const editor = Registry.as<IEditorFactoryRegistry>(EditorExtensions.EditorFactory).getEditorSerializer(sent.typeId!)?.deserialize(this.instantiation, sent.value!);
		if (!editor) { throw failed(); }
		try {
			if (libraryPage(editor)) {
				if (!shown) { await this.adoptSavedDraft(editor, sent.draft, differs); }
				const started = Event.toPromise(editor.webview.onMessage);
				if (!opened(await target.openEditor(editor, { pinned: true, index })) || !await raceTimeout(started, PAGE_START_MS)) { throw failed(); }
				if (shown && this.draftOf(shown.editor)) { throw differs(); } // typed while the page started
			} else if (!opened(await target.openEditor(editor, { pinned: true, index }))) { throw failed(); }
			await release();
		} catch (error) {
			if (target.contains(editor)) { await target.closeEditor(editor, { preserveFocus: true }); }
			editor.dispose();
			throw error;
		}
		if (shown) { await shown.pane.closeEditor(shown.editor, { preserveFocus: true }); }
		// A chat that is closed and opened again reads this record, not the tab's own state.
		if (libraryPage(editor)) {
			const { resource, storage } = pageState(editor);
			await this.commands.executeCommand('_library.saveDraft', resource, storage);
		}
		return editor;
	}

	/** A closed tab of this chat may have left a draft in this window. */
	private async adoptSavedDraft(editor: WebviewInput, draft: string, differs: () => Error): Promise<void> {
		const state = pageState(editor);
		const saved = await this.commands.executeCommand<Record<string, string>>('_library.savedDraft', state.resource);
		const left = libraryDraft(saved);
		if (!left || left === draft) { return; }
		if (draft) { throw differs(); }
		editor.webview.state = JSON.stringify({ ...state, storage: saved });
	}

	private async openUntyped(sent: SentTab, target: IEditorGroup, index: number | undefined, differs: () => Error, failed: () => Error, release: () => Promise<void>): Promise<EditorInput> {
		const untyped = sent.untyped!;
		const resource = (untyped as { resource?: URI }).resource;
		const model = resource && this.textFiles.files.get(resource);
		const unsaved = untyped.contents !== undefined; // An emptied file is an edit too.
		if (unsaved && model?.isDirty() && model.textEditorModel?.getValue() !== sent.draft) { throw differs(); }
		const wasDirty = !!model?.isDirty();
		const before = new Set(target.editors);
		const pane = await this.editors.openEditor({ ...untyped, options: { ...untyped.options, pinned: true, index } }, target);
		const editor = pane?.input;
		try {
			if (!editor || !opened(pane)) { throw failed(); }
			if (unsaved && this.draftOf(editor) !== sent.draft) {
				throw new Error(localize('library.move.notCopied', "“{0}” has unsaved changes that could not be carried over, so it stayed where it was.", sent.name));
			}
			await release();
			return editor;
		} catch (error) {
			if (editor) {
				if (unsaved && !wasDirty && this.draftOf(editor) === sent.draft) { await editor.revert(target.id); }
				if (!before.has(editor) && target.contains(editor)) { await target.closeEditor(editor, { preserveFocus: true }); }
			}
			throw error;
		}
	}

	private findOpen(keys: readonly string[]): { pane: IEditorGroup; editor: EditorInput } | undefined {
		for (const pane of this.groups.groups) {
			for (const editor of pane.editors) {
				if (this.keysOf(editor).some(key => keys.includes(key))) { return { pane, editor }; }
			}
		}
		return undefined;
	}

	// --- the window the tab comes from

	private async describe(pane: IEditorGroup, editor: EditorInput): Promise<SentTab> {
		const name = editor.getName();
		const refuse = (reason: string) => new Error(localize('library.move.refused', "“{0}” was not moved: {1}", name, reason));
		if (libraryChatIdentity(editor).isChat && !libraryPage(editor)) {
			throw refuse(localize('library.move.official', "closing an official Claude or Codex panel would stop its run and drop its unsent text."));
		}
		if (editor.typeId === TERMINAL) { throw refuse(localize('library.move.terminal', "closing a terminal here would stop what runs in it.")); }
		if (editor.resource && this.instantiation.invokeFunction(accessor => accessor.get(INotebookService)).getNotebookTextModel(editor.resource)?.cells.some(cell => cell.internalMetadata.runStartTime)) {
			throw refuse(localize('library.move.notebook', "closing a notebook here would stop its kernel and lose its variables."));
		}
		if (editor.hasCapability(EditorInputCapabilities.CannotClose)) { throw refuse(localize('library.move.fixed', "it cannot be closed here.")); }
		const sent: SentTab = { name, keys: this.keysOf(editor), draft: this.draftOf(editor) };
		if (editor instanceof AbstractTextResourceEditorInput) {
			sent.untyped = editor.toUntyped({ preserveViewState: pane.id }) as SentTab['untyped'];
			if (editor.isDirty()) {
				if (sent.untyped?.contents === undefined) { throw refuse(localize('library.move.tooLarge', "its unsaved changes are too large to carry over. Save it first.")); }
				if (this.groups.groups.some(other => other !== pane && other.contains(editor))) { throw refuse(localize('library.move.openTwice', "it has unsaved changes and is open in two panes. Save it first.")); }
				if (await this.changedOnDisk(editor.resource)) { throw refuse(localize('library.move.diskChanged', "the file changed on disk after you began editing it. Save or revert it first.")); }
			}
			return sent;
		}
		if (editor.isDirty()) { throw refuse(localize('library.move.unsaved', "it has unsaved changes. Save it first.")); }
		const serializer = Registry.as<IEditorFactoryRegistry>(EditorExtensions.EditorFactory).getEditorSerializer(editor);
		const value = serializer?.canSerialize(editor) ? serializer.serialize(editor) : undefined;
		if (value !== undefined) { return { ...sent, typeId: editor.typeId, value }; }
		sent.untyped = editor.toUntyped() as SentTab['untyped'];
		if (!sent.untyped) { throw refuse(localize('library.move.unsupported', "this kind of tab cannot be carried to another window.")); }
		return sent;
	}

	/** The next window would take the changed file as its starting point and save over it without asking. */
	private async changedOnDisk(resource: URI): Promise<boolean> {
		const model = this.textFiles.files.get(resource);
		const known = model instanceof TextFileEditorModel ? model.lastResolvedFileStat : undefined;
		if (!known) { return false; }
		try { return (await this.files.stat(resource)).mtime > known.mtime; } catch { return true; }
	}

	private async answer(question: Question): Promise<string> {
		const pane = this.groups.getGroup(question.pane);
		const editor = pane?.editors.find(editor => this.tabIds.get(editor) === question.tab);
		if (!pane || !editor) { throw new Error(localize('library.move.gone', "The dragged tab is no longer open.")); }
		if (question.ask === 'tab') { return stringify(await this.describe(pane, editor)); }

		if (this.draftOf(editor) !== question.draft) { throw new Error(localize('library.move.changed', "“{0}” changed while it was moving, so it stayed where it was.", editor.getName())); }
		const page = libraryPage(editor) ? pageState(editor).resource : undefined;
		if (editor.isDirty()) { await editor.revert(pane.id, { soft: true }); }
		if (pane.contains(editor) && !await pane.closeEditor(editor, { preserveFocus: true })) {
			throw new Error(localize('library.move.notClosed', "“{0}” could not leave its window, so it stayed there.", editor.getName()));
		}
		if (page && !this.findOpen(this.keysOf(editor))) { await this.commands.executeCommand('_library.saveDraft', page, undefined); }
		return '';
	}

	private tabId(editor: EditorInput): string {
		let id = this.tabIds.get(editor);
		if (!id) { this.tabIds.set(editor, id = generateUuid()); }
		return id;
	}

	private keysOf(editor: EditorInput): string[] {
		return [tabIdentity(editor), nativeChatAlias(editor)].filter(key => key !== undefined);
	}

	private draftOf(editor: EditorInput): string {
		if (libraryPage(editor)) { return libraryDraft(pageState(editor).storage); }
		if (!editor.isDirty() || !(editor instanceof AbstractTextResourceEditorInput)) { return ''; }
		return this.contents(editor);
	}

	private contents(editor: AbstractTextResourceEditorInput): string {
		const model = this.textFiles.files.get(editor.resource) ?? this.textFiles.untitled.get(editor.resource);
		return model?.textEditorModel?.getValue() ?? '';
	}

	// --- the channel

	private async ask(to: string, question: Question): Promise<string> {
		const id = generateUuid();
		const reply = new DeferredPromise<string>();
		this.waiting.set(id, reply);
		try {
			this.channel.postData({ from: this.id, to, id, question });
			const answer = await raceTimeout(reply.p, ANSWER_MS);
			if (answer === undefined) { throw new NoAnswer(localize('library.move.noAnswer', "The other window did not answer, so the tab stayed there.")); }
			return answer;
		} finally { this.waiting.delete(id); }
	}

	private receive(message: Message): void {
		if ('dragging' in message) { this.shieldPages(message.dragging); return; }
		if (message.to !== this.id) { return; }
		if ('question' in message) {
			const reply = { from: this.id, to: message.from, id: message.id };
			this.answer(message.question).then(answer => this.channel.postData({ ...reply, answer }), error => this.channel.postData({ ...reply, error: error.message }));
			return;
		}
		const waiting = this.waiting.get(message.id);
		if (message.error !== undefined) { waiting?.error(new Error(message.error)); } else { waiting?.complete(message.answer ?? ''); }
	}

	/** A page inside a pane keeps every drag that enters it, so pages step aside while another window drags a tab. */
	private shieldPages(dragging: boolean): void {
		for (const { window } of getWindows()) {
			window.dispatchEvent(dragging ? new window.DragEvent('drag') : new window.CustomEvent('library-webview-drag-end', { detail: window.performance.timeOrigin + window.performance.now() }));
		}
	}
}
registerWorkbenchContribution2(LibraryWindowTabs.ID, LibraryWindowTabs, WorkbenchPhase.BlockRestore);
