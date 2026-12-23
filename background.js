// Background service worker: runs the fill in every frame of the tab,
// handles the keyboard shortcut, and shows a badge when there is something to learn.

async function fillTab(tabId) {
  let results = [];
  try {
    results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => (globalThis.__AF ? globalThis.__AF.fill() : null),
    });
  } catch (e) {
    return { error: 'Cannot run on this page (browser pages, the Web Store and PDF viewers are blocked by Chrome).' };
  }
  const total = { filled: [], check: [], manual: [] };
  for (const r of results) {
    if (!r || !r.result) continue;
    total.filled.push(...r.result.filled);
    total.check.push(...r.result.check);
    total.manual.push(...r.result.manual);
  }
  return total;
}

async function clearTab(tabId) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => globalThis.__AF && globalThis.__AF.clearMarks(),
    });
  } catch (e) { /* ignore */ }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'fill') { fillTab(msg.tabId).then(sendResponse); return true; }
  if (msg.type === 'clear') { clearTab(msg.tabId).then(() => sendResponse({ ok: true })); return true; }
});

chrome.commands.onCommand.addListener(async (cmd) => {
  if (cmd !== 'fill-form') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  const r = await fillTab(tab.id);
  if (r && !r.error) {
    chrome.action.setBadgeBackgroundColor({ color: '#16a34a' });
    chrome.action.setBadgeText({ tabId: tab.id, text: String(r.filled.length + r.check.length) });
  }
});

// Badge shows how many things it learned that are waiting for your OK.
async function updateBadge() {
  const { pending = [] } = await chrome.storage.local.get('pending');
  chrome.action.setBadgeBackgroundColor({ color: '#2563eb' });
  chrome.action.setBadgeText({ text: pending.length ? String(pending.length) : '' });
}
chrome.storage.onChanged.addListener((changes) => { if (changes.pending) updateBadge(); });
chrome.runtime.onStartup.addListener(updateBadge);
chrome.runtime.onInstalled.addListener((d) => {
  updateBadge();
  if (d.reason === 'install') chrome.runtime.openOptionsPage();
});

self.fillTab = fillTab; // handy for debugging from the service worker console
