const TRIGGER_PATTERN = /trivago/i;
let badgeSet = false;

function maybeSetBadge() {
  const matches = TRIGGER_PATTERN.test(document.title);

  if (matches && !badgeSet) {
    badgeSet = true;
    chrome.runtime.sendMessage({
      action: 'setBadge',
      text: '!',
      color: '#28a745'
    }).catch(() => {
      // Background may not be ready; ignore
    });
  } else if (!matches && badgeSet) {
    badgeSet = false;
    chrome.runtime.sendMessage({
      action: 'setBadge',
      text: '',
      color: '#007bff'
    }).catch(() => {
      // Background may not be ready; ignore
    });
  }
}

maybeSetBadge();

const titleEl = document.querySelector('title');
if (titleEl) {
  const observer = new MutationObserver(() => {
    maybeSetBadge();
  });

  observer.observe(titleEl, { childList: true });
}
