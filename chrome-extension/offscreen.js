/**
 * SONORA HyperAcoustic 2.0 — MV3 Offscreen Embedded DSP Engine
 * Routes captured tab audio (chrome.tabCapture) directly through a real-time
 * Web Audio mastering & spatial externalization chain inside the offscreen document.
 * Source tab is muted by background.js to prevent duplicated audio or feedback loops.
 */

let capturedStream = null;
let audioCtx = null;
let nodes = null;
let streamLockNode = null;
let streamLockUnderruns = 0;

let dspConfig = {
  enabled: true,
  preset: 'cinema', // 'cinema' | 'concert' | 'studio' | 'vocal'
  bassDb: 3.0,
  vocalDb: 1.8,
  spatialWidth: 68,
  streamLockProfile: 'automatic', // 'low-latency' | 'balanced' | 'ultra-smooth' | 'automatic'
};

function dbToLin(db) {
  return Math.pow(10, db / 20);
}

function getStreamLockTargetMs(profile, underruns) {
  switch (profile) {
    case 'low-latency':
      return underruns > 0 ? 40 : 30;
    case 'balanced':
      return underruns > 0 ? 80 : 60;
    case 'ultra-smooth':
      return underruns > 0 ? 150 : 115;
    case 'automatic':
    default:
      return Math.min(150, 45 + Math.min(6, underruns) * 18);
  }
}

function buildDspGraph(ctx, stream, slNode) {
  const rawSource = ctx.createMediaStreamSource(stream);
  const source = ctx.createGain();
  if (slNode) {
    rawSource.connect(slNode);
    slNode.connect(source);
  } else {
    rawSource.connect(source);
  }
  const dryGain = ctx.createGain();
  const wetGain = ctx.createGain();
  const masterOut = ctx.createGain();

  // Infrasonic guard (20 Hz)
  const hpGuard = ctx.createBiquadFilter();
  hpGuard.type = 'highpass';
  hpGuard.frequency.value = 20;
  hpGuard.Q.value = 0.707;

  // 3-Band Cinema Bass (20–45 sub, 45–80 impact, 80–150 punch)
  const subShelf = ctx.createBiquadFilter();
  subShelf.type = 'lowshelf';
  subShelf.frequency.value = 42;

  const impactPeak = ctx.createBiquadFilter();
  impactPeak.type = 'peaking';
  impactPeak.frequency.value = 64;
  impactPeak.Q.value = 1.1;

  const punchPeak = ctx.createBiquadFilter();
  punchPeak.type = 'peaking';
  punchPeak.frequency.value = 112;
  punchPeak.Q.value = 1.25;

  // Mid-Side Matrix (stable center vocals + controlled stereo externalization)
  const splitter = ctx.createChannelSplitter(2);
  const merger = ctx.createChannelMerger(2);

  const midSum = ctx.createGain();
  const mL = ctx.createGain();
  const mR = ctx.createGain();
  mL.gain.value = 0.5;
  mR.gain.value = 0.5;

  const vocalPresence = ctx.createBiquadFilter();
  vocalPresence.type = 'peaking';
  vocalPresence.frequency.value = 2600;
  vocalPresence.Q.value = 1.0;

  const sideSum = ctx.createGain();
  const sL = ctx.createGain();
  const sR = ctx.createGain();
  sL.gain.value = 0.5;
  sR.gain.value = -0.5;

  const sideWidth = ctx.createGain();
  const sideInv = ctx.createGain();
  sideInv.gain.value = -1;

  // Subtle allpass + early reflection pair for out-of-head externalization (non-hollow)
  const sideAp = ctx.createBiquadFilter();
  sideAp.type = 'allpass';
  sideAp.frequency.value = 1050;
  sideAp.Q.value = 0.75;

  const erDelayL = ctx.createDelay(0.08);
  const erDelayR = ctx.createDelay(0.08);
  erDelayL.delayTime.value = 0.013;
  erDelayR.delayTime.value = 0.017;
  const erLp = ctx.createBiquadFilter();
  erLp.type = 'lowpass';
  erLp.frequency.value = 3400;
  const erGain = ctx.createGain();
  erGain.gain.value = 0.14;
  const erPanL = ctx.createStereoPanner();
  const erPanR = ctx.createStereoPanner();
  erPanL.pan.value = -0.78;
  erPanR.pan.value = 0.78;

  // Air clarity shelf
  const airShelf = ctx.createBiquadFilter();
  airShelf.type = 'highshelf';
  airShelf.frequency.value = 10500;
  airShelf.gain.value = 1.4;

  // Conservative headroom & peak safety limiter
  const headroomTrim = ctx.createGain();
  headroomTrim.gain.value = dbToLin(-1.5);
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -1.2;
  limiter.knee.value = 1.0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.0008;
  limiter.release.value = 0.065;

  const analyser = ctx.createAnalyser();
  analyser.fftSize = 256;

  // Direct bypass path
  source.connect(dryGain);
  dryGain.connect(masterOut);

  // Processed HyperAcoustic 2.0 path
  source.connect(hpGuard);
  hpGuard.connect(subShelf);
  subShelf.connect(impactPeak);
  impactPeak.connect(punchPeak);
  punchPeak.connect(splitter);

  splitter.connect(mL, 0);
  splitter.connect(mR, 1);
  mL.connect(midSum);
  mR.connect(midSum);
  midSum.connect(vocalPresence);

  splitter.connect(sL, 0);
  splitter.connect(sR, 1);
  sL.connect(sideSum);
  sR.connect(sideSum);
  sideSum.connect(sideAp);
  sideAp.connect(sideWidth);

  vocalPresence.connect(merger, 0, 0);
  sideWidth.connect(merger, 0, 0);
  vocalPresence.connect(merger, 0, 1);
  sideWidth.connect(sideInv);
  sideInv.connect(merger, 0, 1);

  // Early reflections fed from side ambient signal only (keeps vocals crisp!)
  sideSum.connect(erLp);
  erLp.connect(erDelayL);
  erLp.connect(erDelayR);
  erDelayL.connect(erPanL);
  erDelayR.connect(erPanR);
  erPanL.connect(erGain);
  erPanR.connect(erGain);

  const mixSum = ctx.createGain();
  merger.connect(mixSum);
  erGain.connect(mixSum);
  mixSum.connect(airShelf);
  airShelf.connect(headroomTrim);
  headroomTrim.connect(limiter);
  limiter.connect(wetGain);
  wetGain.connect(masterOut);

  masterOut.connect(analyser);
  analyser.connect(ctx.destination);

  return {
    rawSource,
    source,
    dryGain,
    wetGain,
    subShelf,
    impactPeak,
    punchPeak,
    vocalPresence,
    sideWidth,
    erGain,
    airShelf,
    headroomTrim,
    analyser,
  };
}

function applyDspConfig(immediate = false) {
  if (!audioCtx || !nodes) return;
  const now = audioCtx.currentTime;
  const setP = (p, v) => (immediate ? p.setValueAtTime(v, now) : p.setTargetAtTime(v, now, 0.025));

  const on = Boolean(dspConfig.enabled);
  setP(nodes.dryGain.gain, on ? 0 : 1);
  setP(nodes.wetGain.gain, on ? 1 : 0);

  const b = Math.max(-6, Math.min(9, Number(dspConfig.bassDb) || 0));
  const v = Math.max(-6, Math.min(8, Number(dspConfig.vocalDb) || 0));
  const wNorm = Math.max(0, Math.min(1, (Number(dspConfig.spatialWidth) || 0) / 100));

  const airDb = dspConfig.preset === 'studio' ? 0.6 : dspConfig.preset === 'concert' ? 2.1 : 1.4;
  const erMult = dspConfig.preset === 'studio' ? 0.04 : dspConfig.preset === 'concert' ? 0.22 : dspConfig.preset === 'vocal' ? 0.07 : 0.14;

  setP(nodes.subShelf.gain, b * 0.72);
  setP(nodes.impactPeak.gain, b * 0.92);
  setP(nodes.punchPeak.gain, b * 0.45);
  setP(nodes.vocalPresence.gain, v);
  setP(nodes.sideWidth.gain, 0.85 + wNorm * 0.65);
  setP(nodes.erGain.gain, wNorm * erMult);
  setP(nodes.airShelf.gain, airDb);

  // Conservative automatic headroom trim scaled by positive boosts
  const boostComp = Math.max(0, b) * 0.28 + Math.max(0, v) * 0.16;
  setP(nodes.headroomTrim.gain, dbToLin(-(1.2 + boostComp)));

  if (streamLockNode) {
    const targetMs = getStreamLockTargetMs(dspConfig.streamLockProfile, streamLockUnderruns);
    const targetSamples = Math.round((targetMs / 1000) * audioCtx.sampleRate);
    const pTarget = streamLockNode.parameters.get('targetSamples');
    const pBypass = streamLockNode.parameters.get('bypass');
    if (pTarget) pTarget.setValueAtTime(targetSamples, now);
    if (pBypass) pBypass.setValueAtTime(targetSamples > 0 ? 0 : 1, now);
  }
}

async function startStream(streamId, initialConfig) {
  await stopStream();
  streamLockUnderruns = 0;
  if (initialConfig) {
    dspConfig = { ...dspConfig, ...initialConfig };
  }

  capturedStream = await navigator.mediaDevices.getUserMedia({
    audio: {
      mandatory: {
        chromeMediaSource: 'tab',
        chromeMediaSourceId: streamId,
      },
    },
    video: false,
  });

  const track = capturedStream.getAudioTracks()[0];
  const settings = track && typeof track.getSettings === 'function' ? track.getSettings() : {};
  const trackRate = typeof settings.sampleRate === 'number' && settings.sampleRate >= 8000 ? settings.sampleRate : undefined;
  const latencyHint = dspConfig.streamLockProfile === 'low-latency' ? 'interactive' : 'playback';

  try {
    audioCtx = new AudioContext({
      latencyHint,
      ...(trackRate ? { sampleRate: trackRate } : {}),
    });
  } catch {
    audioCtx = new AudioContext({ latencyHint });
  }

  audioCtx.onstatechange = () => {
    if (audioCtx && (audioCtx.state === 'suspended' || audioCtx.state === 'interrupted') && capturedStream) {
      void audioCtx.resume().catch(() => {});
    }
  };

  if (track) {
    track.onended = () => {
      void stopStream().finally(() => {
        try {
          chrome.runtime.sendMessage({ type: 'OFFSCREEN_STREAM_ENDED' });
        } catch {
          // ignore
        }
      });
    };
  }

  if (audioCtx.audioWorklet) {
    try {
      await audioCtx.audioWorklet.addModule(chrome.runtime.getURL('streamlock-worklet.js'));
      streamLockNode = new AudioWorkletNode(audioCtx, 'sonora-ext-streamlock-processor', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
      });
      streamLockNode.port.onmessage = (e) => {
        if (e.data?.type === 'ext-streamlock') {
          const prev = streamLockUnderruns;
          streamLockUnderruns = Number(e.data.underrunCount || 0);
          if (streamLockUnderruns > prev && dspConfig.streamLockProfile === 'automatic') {
            applyDspConfig(false);
          }
        }
      };
    } catch {
      streamLockNode = null;
    }
  }

  nodes = buildDspGraph(audioCtx, capturedStream, streamLockNode);
  applyDspConfig(true);
}

async function stopStream() {
  if (capturedStream) {
    for (const track of capturedStream.getTracks()) {
      track.onended = null;
      try {
        track.stop();
      } catch {
        // ignore
      }
    }
    capturedStream = null;
  }
  if (nodes?.rawSource) {
    try {
      nodes.rawSource.disconnect();
    } catch {
      // ignore
    }
  }
  if (nodes?.source) {
    try {
      nodes.source.disconnect();
    } catch {
      // ignore
    }
  }
  if (streamLockNode) {
    try {
      streamLockNode.disconnect();
    } catch {
      // ignore
    }
    streamLockNode = null;
  }
  nodes = null;
  if (audioCtx) {
    audioCtx.onstatechange = null;
    try {
      await audioCtx.close();
    } catch {
      // ignore
    }
    audioCtx = null;
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.target !== 'offscreen') return false;

  if (message.type === 'START_CAPTURE') {
    startStream(message.streamId, message.dspConfig)
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || 'Unable to capture tab audio.' }));
    return true;
  }

  if (message.type === 'UPDATE_DSP') {
    dspConfig = { ...dspConfig, ...(message.dspConfig || {}) };
    applyDspConfig(false);
    sendResponse({ ok: true, dspConfig });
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
