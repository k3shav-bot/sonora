const statusEl = document.getElementById('status');
const toggleBtn = document.getElementById('toggleBtn');
const dspEnabledEl = document.getElementById('dspEnabled');
const presetSelect = document.getElementById('presetSelect');
const streamLockSelect = document.getElementById('streamLockSelect');
const bassSlider = document.getElementById('bassSlider');
const vocalSlider = document.getElementById('vocalSlider');
const widthSlider = document.getElementById('widthSlider');
const bassVal = document.getElementById('bassVal');
const vocalVal = document.getElementById('vocalVal');
const widthVal = document.getElementById('widthVal');

let capturing = false;

function readFormConfig() {
  return {
    enabled: Boolean(dspEnabledEl.checked),
    preset: presetSelect.value,
    streamLockProfile: streamLockSelect.value,
    bassDb: Number(bassSlider.value),
    vocalDb: Number(vocalSlider.value),
    spatialWidth: Number(widthSlider.value),
  };
}

function updateLabels() {
  const b = Number(bassSlider.value);
  const v = Number(vocalSlider.value);
  bassVal.textContent = `${b > 0 ? '+' : ''}${b.toFixed(1)} dB`;
  vocalVal.textContent = `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`;
  widthVal.textContent = `${Math.round(Number(widthSlider.value))}%`;
}

function render(state, errorText) {
  capturing = Boolean(state?.capturing);
  if (state?.dspConfig) {
    dspEnabledEl.checked = Boolean(state.dspConfig.enabled);
    presetSelect.value = state.dspConfig.preset || 'cinema';
    streamLockSelect.value = state.dspConfig.streamLockProfile || 'automatic';
    bassSlider.value = String(state.dspConfig.bassDb ?? 3);
    vocalSlider.value = String(state.dspConfig.vocalDb ?? 1.8);
    widthSlider.value = String(state.dspConfig.spatialWidth ?? 68);
    updateLabels();
  }

  if (errorText) {
    statusEl.textContent = `Error: ${errorText}`;
    toggleBtn.textContent = 'Process Active Tab Audio';
    toggleBtn.classList.remove('stop');
    return;
  }

  if (capturing) {
    statusEl.textContent = `Live DSP (${streamLockSelect.options[streamLockSelect.selectedIndex]?.text || 'Auto'}): ${state.tabTitle}`;
    toggleBtn.textContent = 'Stop Processing Tab';
    toggleBtn.classList.add('stop');
  } else {
    statusEl.textContent = 'Idle — open music.youtube.com and click Start.';
    toggleBtn.textContent = 'Process Active Tab Audio';
    toggleBtn.classList.remove('stop');
  }
}

function pushDspUpdate() {
  updateLabels();
  chrome.runtime.sendMessage({ type: 'UPDATE_DSP', dspConfig: readFormConfig() });
}

chrome.runtime.sendMessage({ type: 'GET_STATUS' }, (resp) => {
  if (resp?.ok) render(resp.state);
});

toggleBtn.addEventListener('click', () => {
  toggleBtn.disabled = true;
  const type = capturing ? 'STOP_CAPTURE' : 'START_CAPTURE';
  chrome.runtime.sendMessage({ type, dspConfig: readFormConfig() }, (resp) => {
    toggleBtn.disabled = false;
    if (resp?.ok) render(resp.state);
    else render(null, resp?.error || 'Could not change capture state.');
  });
});

dspEnabledEl.addEventListener('change', pushDspUpdate);
streamLockSelect.addEventListener('change', pushDspUpdate);
presetSelect.addEventListener('change', () => {
  const presets = {
    cinema: { bassDb: 3.0, vocalDb: 1.8, spatialWidth: 68 },
    concert: { bassDb: 4.2, vocalDb: 1.2, spatialWidth: 82 },
    vocal: { bassDb: 0.8, vocalDb: 3.6, spatialWidth: 42 },
    studio: { bassDb: 0.0, vocalDb: 0.5, spatialWidth: 25 },
  };
  const p = presets[presetSelect.value];
  if (p) {
    bassSlider.value = String(p.bassDb);
    vocalSlider.value = String(p.vocalDb);
    widthSlider.value = String(p.spatialWidth);
  }
  pushDspUpdate();
});
bassSlider.addEventListener('input', pushDspUpdate);
vocalSlider.addEventListener('input', pushDspUpdate);
widthSlider.addEventListener('input', pushDspUpdate);
updateLabels();
