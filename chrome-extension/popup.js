const statusEl = document.getElementById('status');
const toggleBtn = document.getElementById('toggleBtn');
const monitorToggle = document.getElementById('monitorToggle');

let capturing = false;

function render(state, errorText) {
  capturing = Boolean(state?.capturing);
  monitorToggle.checked = Boolean(state?.monitorLocally);

  if (errorText) {
    statusEl.textContent = `Error: ${errorText}`;
    toggleBtn.textContent = 'Capture Active Tab Audio';
    toggleBtn.classList.remove('stop');
    return;
  }

  if (capturing) {
    statusEl.textContent = `Capturing: ${state.tabTitle} (source tab muted to prevent echo)`;
    toggleBtn.textContent = 'Stop Tab Capture';
    toggleBtn.classList.add('stop');
  } else {
    statusEl.textContent = 'Idle — open music.youtube.com and click Capture.';
    toggleBtn.textContent = 'Capture Active Tab Audio';
    toggleBtn.classList.remove('stop');
  }
}

chrome.runtime.sendMessage({ type: 'GET_STATUS' }, (resp) => {
  if (resp?.ok) render(resp.state);
});

toggleBtn.addEventListener('click', () => {
  toggleBtn.disabled = true;
  const type = capturing ? 'STOP_CAPTURE' : 'START_CAPTURE';
  chrome.runtime.sendMessage(
    { type, monitorLocally: monitorToggle.checked },
    (resp) => {
      toggleBtn.disabled = false;
      if (resp?.ok) {
        render(resp.state);
      } else {
        render(null, resp?.error || 'Could not change capture state.');
      }
    }
  );
});

monitorToggle.addEventListener('change', () => {
  if (!capturing) return;
  chrome.runtime.sendMessage({
    type: 'SET_MONITOR',
    monitorLocally: monitorToggle.checked,
  });
});
