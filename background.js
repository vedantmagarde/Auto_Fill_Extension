importScripts('src/storage.js', 'src/fields.js', 'src/matcher.js');

async function runInTab(tabId, fnName, allFrames = true, args = []) {
  try {
    return await chrome.scripting.executeScript({
      target: { tabId, allFrames },
      func: (name, fnArgs) => (globalThis.__AF && globalThis.__AF[name] ? globalThis.__AF[name](...fnArgs) : null),
      args: [fnName, args],
    });
  } catch {
    return { error: 'Cannot run on this page (browser pages, the Web Store, and PDF viewers are blocked by Chrome).' };
  }
}

async function fillTab(tabId) {
  const state = await AFStorage.getState();
  const resume = state.settings.autoAttachResume !== false && state.activeProfile?.resumeId
    ? await AFStorage.getResumeData(state.activeProfile.resumeId)
    : null;
  const payload = {
    activeProfile: state.activeProfile,
    rules: state.rules,
    settings: state.settings,
    resume,
  };

  const results = await runInTab(tabId, 'fill', true, [payload]);
  if (results && results.error) return results;
  const total = { filled: [], check: [], manual: [], profileName: state.activeProfile?.name || 'Default' };
  for (const r of results) {
    if (!r || !r.result) continue;
    total.filled.push(...r.result.filled);
    total.check.push(...r.result.check);
    total.manual.push(...r.result.manual);
  }
  return total;
}

async function undoTab(tabId) {
  const results = await runInTab(tabId, 'undo', true);
  if (results && results.error) return results;
  let restored = 0;
  for (const r of results) if (r && typeof r.result === 'number') restored += r.result;
  return { restored };
}

async function nextManualTab(tabId) {
  const results = await runInTab(tabId, 'focusNextManual', false);
  if (results && results.error) return results;
  return { remaining: results[0]?.result || 0 };
}

async function clearTab(tabId) {
  await runInTab(tabId, 'clearMarks', true);
}

let badgeFlashTimer = null;

async function updateBadge() {
  const { pending = [] } = await chrome.storage.local.get('pending');
  chrome.action.setBadgeBackgroundColor({ color: '#2563eb' });
  chrome.action.setBadgeText({ text: pending.length ? String(pending.length) : '' });
}

function flashBadge(text, color = '#16a34a') {
  clearTimeout(badgeFlashTimer);
  chrome.action.setBadgeBackgroundColor({ color });
  chrome.action.setBadgeText({ text: String(text) });
  // Restore pending-learning count after 3s so fill counts don't mask queued learnings.
  badgeFlashTimer = setTimeout(updateBadge, 3000);
}

function isHostBlocked(host, settings) {
  const list = Array.isArray(settings?.blockedHosts) ? settings.blockedHosts : [];
  return list.some((h) => h && (host === h || host.endsWith('.' + h)));
}

function openCompanionWindow() {
  chrome.windows.create({ url: chrome.runtime.getURL('sidepanel.html'), type: 'popup', width: 390, height: 680 });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'fill') {
    fillTab(msg.tabId).then((res) => {
      if (res && !res.error) flashBadge(res.filled.length + res.check.length);
      sendResponse(res);
    });
    return true;
  }
  if (msg.type === 'fill-self') {
    if (!sender.tab?.id || sender.frameId !== 0) return false;
    fillTab(sender.tab.id).then((res) => {
      if (res && !res.error) flashBadge(res.filled.length + res.check.length);
      sendResponse(res);
    });
    return true;
  }
  if (msg.type === 'undo') {
    undoTab(msg.tabId).then(sendResponse);
    return true;
  }
  if (msg.type === 'next-manual') {
    nextManualTab(msg.tabId).then(sendResponse);
    return true;
  }
  if (msg.type === 'clear') {
    clearTab(msg.tabId).then(() => sendResponse({ ok: true }));
    return true;
  }
  // Exposes only non-PII display flags to the top-frame floating bar.
  if (msg.type === 'get-widget-config') {
    if (sender.frameId !== 0) return false;
    AFStorage.getState().then((s) => sendResponse({
      floatingWidget: s.settings.floatingWidget !== false,
      blockedHosts: s.settings.blockedHosts || [],
      activeProfileName: s.activeProfile?.name || 'Default',
      pendingCount: s.pending.length,
    }));
    return true;
  }
  if (msg.type === 'remember-pending' && msg.item) {
    (async () => {
      const state = await AFStorage.getState();
      const item = msg.item;
      if (state.settings.learn === false || isHostBlocked(item.host, state.settings)) return;
      if (!item.guessKey) {
        const fieldsObj = state.activeProfile?.fields || {};
        for (const f of AF_FIELDS) {
          if (fieldsObj[f.key] && String(fieldsObj[f.key]).trim().toLowerCase() === item.value.toLowerCase()) {
            item.guessKey = f.key;
            break;
          }
        }
      }
      await AFStorage.mutatePending((pending) => {
        const filtered = pending.filter((p) => !(p.sig === item.sig && p.host === item.host));
        filtered.unshift(item);
        return filtered;
      });
    })().then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg.type === 'open-sidepanel') {
    const tabId = msg.tabId || sender.tab?.id;
    if (!tabId || !chrome.sidePanel?.open) {
      openCompanionWindow();
      sendResponse({ ok: true });
      return false;
    }
    chrome.sidePanel.open({ tabId })
      .then(() => sendResponse({ ok: true }))
      .catch(() => {
        openCompanionWindow();
        sendResponse({ ok: true });
      });
    return true;
  }
});

chrome.commands.onCommand.addListener(async (cmd, cmdTab) => {
  if (cmd === 'open-sidepanel') {
    if (chrome.sidePanel?.open) {
      const target = cmdTab?.id ? { tabId: cmdTab.id } : { windowId: chrome.windows.WINDOW_ID_CURRENT };
      chrome.sidePanel.open(target).catch(openCompanionWindow);
    } else {
      openCompanionWindow();
    }
    return;
  }
  const tab = cmdTab || (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  if (!tab) return;
  if (cmd === 'fill-form') {
    const r = await fillTab(tab.id);
    if (r && !r.error) flashBadge(r.filled.length + r.check.length);
  } else if (cmd === 'undo-fill') {
    await undoTab(tab.id);
  } else if (cmd === 'next-manual') {
    await nextManualTab(tab.id);
  }
});

chrome.storage.onChanged.addListener((changes) => {
  if (changes.pending) updateBadge();
});
chrome.runtime.onStartup.addListener(async () => {
  await AFStorage.getState();
  updateBadge();
});
chrome.runtime.onInstalled.addListener(async (d) => {
  await AFStorage.getState();
  updateBadge();
  if (d.reason === 'install') chrome.runtime.openOptionsPage();
});
