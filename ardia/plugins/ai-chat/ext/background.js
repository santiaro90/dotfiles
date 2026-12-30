// The browser's own toggle closes the panels of every tab at once
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });

// A tab has no panel until the first click there, so the chat never shows on other tabs
chrome.action.onClicked.addListener(({ id }) => {
  // Not awaited: open() must run while the click still counts as a user gesture
  chrome.sidePanel.setOptions({ tabId: id, path: `chat.html?tab=${id}`, enabled: true });
  chrome.sidePanel.open({ tabId: id });
  // Only a panel that was already open is listening, and it closes itself
  chrome.runtime.sendMessage({ close: id }).catch(() => {});
});

chrome.tabs.onRemoved.addListener((id) => ardiaPluginBridge.send("forget", { key: `tab ${id}` }));
