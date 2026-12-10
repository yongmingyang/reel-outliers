// Service worker. Its only job: clicking the toolbar icon shows or hides the
// panel on the current tab. The extension has no "tabs" permission, so it cannot
// see tab URLs; it just sends the message and ignores tabs with no content
// script (anything that is not instagram.com).
chrome.action.onClicked.addListener((tab) => {
  if (tab.id == null) return;
  chrome.tabs.sendMessage(tab.id, { type: 'reel-outliers:toggle-panel' }).catch(() => {});
});
