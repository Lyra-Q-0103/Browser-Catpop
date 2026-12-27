import { CAT_FILES_KEY, catFileNames } from './images.js';

export async function refreshCatLibrary() {
  if (!chrome.runtime.getPackageDirectoryEntry) return;
  const root = await new Promise((resolve, reject) => {
    chrome.runtime.getPackageDirectoryEntry(entry => {
      if (chrome.runtime.lastError || !entry) reject(new Error('无法读取扩展目录'));
      else resolve(entry);
    });
  });
  const folder = await new Promise((resolve, reject) => root.getDirectory('cats', {}, resolve, reject));
  const reader = folder.createReader();
  const files = [];
  while (files.length < 500) {
    const entries = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
    if (!entries.length) break;
    files.push(...catFileNames(entries.filter(entry => entry.isFile).map(entry => entry.name)));
  }
  const names = catFileNames(files).sort();
  const stored = await chrome.storage.local.get(CAT_FILES_KEY);
  if (JSON.stringify(stored[CAT_FILES_KEY]) !== JSON.stringify(names)) {
    await chrome.storage.local.set({ [CAT_FILES_KEY]: names });
  }
}
