/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/**
 * Whether the drag carries files from outside the app with an image among them, such as a screenshot. A drag that starts
 * in the app carries text too, such as a path or a resource, and keeps opening what it carries.
 */
export function carriesImageFile(event: { readonly dataTransfer: { readonly items: ArrayLike<{ readonly kind: string; readonly type: string }> } | null }): boolean {
	const items = Array.from(event.dataTransfer?.items ?? []);
	return items.every(item => item.kind === 'file') && items.some(item => item.type.startsWith('image/'));
}

/** Whether the pointer is over `pane`, which shows. */
export function isOver(pane: Pick<HTMLElement, 'getBoundingClientRect'>, event: { readonly clientX: number; readonly clientY: number }): boolean {
	const bounds = pane.getBoundingClientRect();
	return bounds.width > 0 && bounds.height > 0
		&& event.clientX >= bounds.left && event.clientX <= bounds.right && event.clientY >= bounds.top && event.clientY <= bounds.bottom;
}
