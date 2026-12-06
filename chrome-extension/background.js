const OFFSCREEN_PATH = 'offscreen.html';

let activeState = {
  capturing: false,
  tabId: null,
  tabTitle: '',
  monitorLocally: false,
  previousMuted: false,
};

async function ensureOffscreenDocument() {
  const existing = await chrome.offscreen.hasDocument();
  if (existing) return;
  await chrome.offscreen.createDocument({
    url: OFFSCREEN_PATH,
    reasons: ['USER_MEDIA', 'AUDIO_PLAYBACK'],
    justification:
      'Captures active tab audio via chrome.tabCapture with explicit user consent for SONORA Acoustic Reality Engine processing.',
  });
}

async function stopCaptureInternal() {
  if (activeState.tabId !== null) {
    try {
      await chrome.tabs.update(activeState.tabId, { muted: activeState.previousMuted });
    } catch {
      // Tab may already be closed
    }
  }
  try {
    if (await chrome.offscreen.hasDocument()) {
      await chrome.runtime.sendMessage({ target: 'offscreen', type: 'STOP_CAPTURE' });
      await chrome.offscreen.closeDocument();
    }
  } catch {
    // Ignore close errors
  }
  activeState = {
    capturing: false,
    tabId: null,
    tabTitle: '',
    monitorLocally: false,
    previousMuted: false,
  };
}

chrome.tabs.onRemoved.addListener((tabId) => {
  if (activeState.capturing && activeState.tabId === tabId) {
    void stopCaptureInternal();
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.target === 'offscreen') return false;

  if (message.type === 'GET_STATUS') {
    sendResponse({ ok: true, state: activeState });
    return false;
  }

  if (message.type === 'START_CAPTURE') {
    (async () => {
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!tab || typeof tab.id !== 'number') {
          sendResponse({ ok: false, error: 'No active browser tab found.' });
          return;
        }
        if (tab.url && (tab.url.startsWith('chrome://') || tab.url.startsWith('edge://'))) {
          sendResponse({ ok: false, error: 'Cannot capture internal browser pages.' });
          return;
        }

        // Prevent duplicate/conflicting captures
        if (activeState.capturing) {
          await stopCaptureInternal();
        }

        const streamId = await chrome.tabCapture.getMediaStreamId({
          targetTabId: tab.id,
        });

        await ensureOffscreenDocument();

        const monitorLocally = Boolean(message.monitorLocally);
        const resp = await chrome.runtime.sendMessage({
          target: 'offscreen',
          type: 'START_CAPTURE',
          streamId,
          monitorLocally,
        });

        if (!resp || !resp.ok) {
          await stopCaptureInternal();
          sendResponse({ ok: false, error: resp?.error || 'Failed to start tab capture.' });
          return;
        }

        // Mute original tab playback to prevent duplicate audio / echo loops
        const previousMuted = Boolean(tab.mutedInfo?.muted);
        await chrome.tabs.update(tab.id, { muted: true });

        activeState = {
          capturing: true,
          tabId: tab.id,
          tabTitle: tab.title || 'Active Tab',
          monitorLocally,
          previousMuted,
        };
        sendResponse({ ok: true, state: activeState });
      } catch (err) {
        await stopCaptureInternal();
        sendResponse({ ok: false, error: err?.message || 'Tab capture permission denied.' });
      }
    })();
    return true;
  }

  if (message.type === 'SET_MONITOR') {
    (async () => {
      activeState.monitorLocally = Boolean(message.monitorLocally);
      try {
        if (await chrome.offscreen.hasDocument()) {
          await chrome.runtime.sendMessage({
            target: 'offscreen',
            type: 'SET_MONITOR',
            monitorLocally: activeState.monitorLocally,
          });
        }
      } catch {
        // ignore
      }
      sendResponse({ ok: true, state: activeState });
    })();
    return true;
  }

  if (message.type === 'STOP_CAPTURE') {
    (async () => {
      await stopCaptureInternal();
      sendResponse({ ok: true, state: activeState });
    })();
    return true;
  }

  return false;
});
