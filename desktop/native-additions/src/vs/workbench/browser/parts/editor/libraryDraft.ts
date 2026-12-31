const CONVERSATION = 'library.workbench.conversation.';
const FILE_DRAFTS = ['library.workbench.file-draft.', 'library.workbench.buffer.', 'library.workbench.recovery.'];
const CONTENT = ['text', 'attachments', 'pending', 'remotePending', 'steering', 'waiting', 'answerDrafts', 'conflicts'];

const filled = (value: unknown): boolean => typeof value === 'string' ? !!value.trim() : !!value && (typeof value !== 'object' || Object.keys(value).length > 0);

/** The unsent content in a Library page's storage as one comparable text, empty when there is none. */
export function libraryDraft(storage: Record<string, string> | null | undefined): string {
	const drafts: unknown[] = [];
	for (const [key, value] of Object.entries(storage ?? {})) {
		if (FILE_DRAFTS.some(prefix => key.startsWith(prefix))) { drafts.push(value); continue; }
		if (!key.startsWith(CONVERSATION)) { continue; }
		let record;
		try { record = JSON.parse(value).record; } catch { drafts.push(value); continue; }
		// The same chat can be stored under its draft name in one window and its key in the other.
		const content = CONTENT.filter(name => filled(record?.[name])).map(name => [name, record[name]]);
		if (content.length) { drafts.push(content); }
	}
	return drafts.length ? JSON.stringify(drafts) : '';
}
