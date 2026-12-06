let capturedStream = null;
let audioCtx = null;
let sourceNode = null;
let monitorGain = null;
let analyser = null;

async function startStream(streamId, monitorLocally) {
  await stopStream();

  capturedStream = await navigator.mediaDevices.getUserMedia({
    audio: {
      mandatory: {
        chromeMediaSource: 'tab',
        chromeMediaSourceId: streamId,
      },
    },
    video: false,
  });

  audioCtx = new AudioContext({ latencyHint: 'interactive' });
  sourceNode = audioCtx.createMediaStreamSource(capturedStream);
  analyser = audioCtx.createAnalyser();
  analyser.fftSize = 256;

  // Keep monitor gain at 0 by default when routing externally to avoid feedback loops
  monitorGain = audioCtx.createGain();
  monitorGain.gain.value = monitorLocally ? 1.0 : 0.0;

  sourceNode.connect(analyser);
  analyser.connect(monitorGain);
  monitorGain.connect(audioCtx.destination);
}

async function stopStream() {
  if (capturedStream) {
    for (const track of capturedStream.getTracks()) {
      try {
        track.stop();
      } catch {
        // ignore
      }
    }
    capturedStream = null;
  }
  if (sourceNode) {
    try {
      sourceNode.disconnect();
    } catch {
      // ignore
    }
    sourceNode = null;
  }
  if (audioCtx) {
    try {
      await audioCtx.close();
    } catch {
      // ignore
    }
    audioCtx = null;
  }
  monitorGain = null;
  analyser = null;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.target !== 'offscreen') return false;

  if (message.type === 'START_CAPTURE') {
    startStream(message.streamId, Boolean(message.monitorLocally))
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || 'Unable to capture tab audio.' }));
    return true;
  }

  if (message.type === 'SET_MONITOR') {
    if (monitorGain && audioCtx) {
      monitorGain.gain.setTargetAtTime(message.monitorLocally ? 1.0 : 0.0, audioCtx.currentTime, 0.02);
    }
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'STOP_CAPTURE') {
    stopStream()
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: true }));
    return true;
  }

  return false;
});
