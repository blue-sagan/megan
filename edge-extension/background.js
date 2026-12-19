function enableSidePanelAction() {
  if (chrome.sidePanel?.setPanelBehavior) {
    void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
}

chrome.runtime.onInstalled.addListener(enableSidePanelAction);
chrome.runtime.onStartup.addListener(enableSidePanelAction);
