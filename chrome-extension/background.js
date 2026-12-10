const OFFSCREEN_PATH = 'offscreen.html';

const DEFAULT_DSP = {
  enabled: true,
  preset: 'cinema',
  bassDb: 3.0,
  vocalDb: 1.8,
  spatialWidth: 68,
  streamLockProfile: 'automatic',
};

let activeState = {
  capturing: false,
  tabId: null,
  tabTitle: '',
  previousMuted: false,
  dspConfig: { ...DEFAULT_DSP },
};

async function ensureOffscreenDocument() {
  const existing = await chrome.offscreen.hasDocument();
  if (existing) return;
  await chrome.offscreen.createDocument({
    url: OFFSCREEN_PATH,
    reasons: ['USER_MEDIA', 'AUDIO_PLAYBACK'],
    justification:
      'Processes active tab audio via chrome.tabCapture through the embedded SONORA HyperAcoustic 2.0 Web Audio DSP engine with explicit user consent.',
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
    previousMuted: false,
    dspConfig: { ...activeState.dspConfig },
  };
}

chrome.tabs.onRemoved.addListener((tabId) => {
  if (activeState.capturing && activeState.tabId === tabId) {
    void stopCaptureInternal();
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.target === 'offscreen') return false;

  if (message.type === 'OFFSCREEN_STREAM_ENDED') {
    (async () => {
      if (activeState.capturing) {
        await stopCaptureInternal();
      }
      sendResponse({ ok: true });
    })();
    return true;
  }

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

        if (activeState.capturing) {
          await stopCaptureInternal();
        }

        const streamId = await chrome.tabCapture.getMediaStreamId({
          targetTabId: tab.id,
        });

        await ensureOffscreenDocument();

        if (message.dspConfig) {
          activeState.dspConfig = { ...activeState.dspConfig, ...message.dspConfig };
        }

        const resp = await chrome.runtime.sendMessage({
          target: 'offscreen',
          type: 'START_CAPTURE',
          streamId,
          dspConfig: activeState.dspConfig,
        });

        if (!resp || !resp.ok) {
          await stopCaptureInternal();
          sendResponse({ ok: false, error: resp?.error || 'Failed to start tab capture.' });
          return;
        }

        // Mute original tab playback to guarantee zero duplicated audio / echo loops
        const previousMuted = Boolean(tab.mutedInfo?.muted);
        await chrome.tabs.update(tab.id, { muted: true });

        activeState = {
          capturing: true,
          tabId: tab.id,
          tabTitle: tab.title || 'Active Tab',
          previousMuted,
          dspConfig: { ...activeState.dspConfig },
        };
        sendResponse({ ok: true, state: activeState });
      } catch (err) {
        await stopCaptureInternal();
        sendResponse({ ok: false, error: err?.message || 'Tab capture permission denied.' });
      }
    })();
    return true;
  }

  if (message.type === 'UPDATE_DSP') {
    (async () => {
      activeState.dspConfig = { ...activeState.dspConfig, ...(message.dspConfig || {}) };
      try {
        if (await chrome.offscreen.hasDocument()) {
          await chrome.runtime.sendMessage({
            target: 'offscreen',
            type: 'UPDATE_DSP',
            dspConfig: activeState.dspConfig,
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
