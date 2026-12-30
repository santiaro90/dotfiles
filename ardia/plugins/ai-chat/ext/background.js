chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

// A path per tab gives every tab its own panel
async function enable({ id }) {
  const path = `chat.html?tab=${id}`;
  const current = await chrome.sidePanel.getOptions({ tabId: id });
  if (current.path !== path) await chrome.sidePanel.setOptions({ tabId: id, path, enabled: true });
}

chrome.tabs.onCreated.addListener(enable);
chrome.tabs.query({}).then((tabs) => tabs.forEach(enable));
chrome.tabs.onRemoved.addListener((id) => ardiaPluginBridge.send("forget", { key: `tab ${id} ` }));
