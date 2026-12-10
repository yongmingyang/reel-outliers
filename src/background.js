// Service worker. Its only job: clicking the toolbar icon shows or hides the
// panel on the current Instagram tab.
chrome.action.onClicked.addListener((tab) => {
  if (!tab.id || !tab.url || !tab.url.startsWith('https://www.instagram.com/')) return;
  chrome.tabs.sendMessage(tab.id, { type: 'reel-outliers:toggle-panel' }).catch(() => {
    // Content script not present (tab opened before install). Nothing to do.
  });
});
