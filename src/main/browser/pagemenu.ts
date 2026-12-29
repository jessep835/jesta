// Native context menu for web content (renders above all views, matches OS conventions).

import { clipboard, Menu, type MenuItemConstructorOptions, type WebContents, type ContextMenuParams } from 'electron';

export interface PageMenuActions {
  openInNewTab(url: string, background: boolean): void;
  searchFor(text: string): void;
  saveUrl(url: string): void;
  bookmarkLink(url: string, title: string): void;
}

export function showPageMenu(wc: WebContents, p: ContextMenuParams, actions: PageMenuActions, engineName: string): void {
  const items: MenuItemConstructorOptions[] = [];
  const sep = () => items.length && items[items.length - 1].type !== 'separator' && items.push({ type: 'separator' });

  if (p.misspelledWord && p.dictionarySuggestions.length) {
    for (const s of p.dictionarySuggestions.slice(0, 5)) items.push({ label: s, click: () => wc.replaceMisspelling(s) });
    items.push({ label: 'Add to dictionary', click: () => wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) });
    sep();
  }

  if (p.linkURL && /^(https?|file):/i.test(p.linkURL)) {
    items.push(
      { label: 'Open link in new tab', click: () => actions.openInNewTab(p.linkURL, true) },
      { label: 'Open link in new tab and switch', click: () => actions.openInNewTab(p.linkURL, false) },
      { label: 'Copy link address', click: () => clipboard.writeText(p.linkURL) },
      { label: 'Save link as…', click: () => actions.saveUrl(p.linkURL) },
      { label: 'Bookmark link', click: () => actions.bookmarkLink(p.linkURL, p.linkText || p.linkURL) },
    );
    sep();
  }

  if (p.mediaType === 'image' && p.srcURL) {
    items.push(
      { label: 'Open image in new tab', click: () => actions.openInNewTab(p.srcURL, true) },
      { label: 'Save image as…', click: () => actions.saveUrl(p.srcURL) },
      { label: 'Copy image', click: () => wc.copyImageAt(p.x, p.y) },
      { label: 'Copy image address', click: () => clipboard.writeText(p.srcURL) },
    );
    sep();
  } else if ((p.mediaType === 'video' || p.mediaType === 'audio') && p.srcURL && !p.srcURL.startsWith('blob:')) {
    items.push({ label: `Open ${p.mediaType} in new tab`, click: () => actions.openInNewTab(p.srcURL, true) }, { label: `Save ${p.mediaType} as…`, click: () => actions.saveUrl(p.srcURL) });
    sep();
  }

  if (p.isEditable) {
    items.push(
      { label: 'Undo', role: 'undo', enabled: p.editFlags.canUndo },
      { label: 'Redo', role: 'redo', enabled: p.editFlags.canRedo },
      { type: 'separator' },
      { label: 'Cut', role: 'cut', enabled: p.editFlags.canCut },
      { label: 'Copy', role: 'copy', enabled: p.editFlags.canCopy },
      { label: 'Paste', role: 'paste', enabled: p.editFlags.canPaste },
      { label: 'Paste as plain text', role: 'pasteAndMatchStyle', enabled: p.editFlags.canPaste },
      { label: 'Select all', role: 'selectAll' },
    );
    sep();
  } else if (p.selectionText.trim()) {
    const text = p.selectionText.trim();
    const short = text.length > 28 ? `${text.slice(0, 28)}…` : text;
    items.push({ label: 'Copy', role: 'copy' }, { label: `Search ${engineName} for “${short}”`, click: () => actions.searchFor(text) });
    sep();
  }

  if (!p.linkURL && !p.isEditable && !p.selectionText.trim() && p.mediaType === 'none') {
    items.push(
      { label: 'Back', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() },
      { label: 'Forward', enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() },
      { label: 'Reload', click: () => wc.reload() },
      { type: 'separator' },
      { label: 'Save page as…', click: () => actions.saveUrl(wc.getURL()) },
      { label: 'Print…', click: () => wc.print() },
      { label: 'View page source', click: () => actions.openInNewTab(`view-source:${wc.getURL()}`, false) },
    );
    sep();
  }
  items.push({ label: 'Inspect', click: () => wc.inspectElement(p.x, p.y) });
  Menu.buildFromTemplate(items).popup();
}
