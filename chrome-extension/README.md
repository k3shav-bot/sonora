# SONORA HyperAcoustic 2.0 — Chrome & Edge Extension (Manifest V3)

Official-API companion extension that captures active tab audio (e.g. YouTube Music) using `chrome.tabCapture` and processes it **directly inside an MV3 offscreen document** with an embedded Web Audio DSP engine.

## Audio Architecture
Because Chromium's Manifest V3 security model isolates `chrome.tabCapture` streams to the extension origin, this extension runs a dedicated real-time HyperAcoustic 2.0 DSP chain inside `offscreen.js`:
- 20 Hz infrasonic rumble guard
- 3-band cinema bass (`20–45 Hz` sub, `45–80 Hz` impact, `80–150 Hz` punch)
- Mid-side vocal clarity anchor + allpass stereo externalization
- Early wall reflection pair (ambient side only so vocals stay sharp)
- Automatic headroom compensation & peak safety limiter

## Safeguards
- Requires explicit user click activation in the popup.
- Automatically mutes the source tab during processing to prevent duplicate audio / feedback loops, and restores the previous mute state when stopped.
- Never bypasses DRM, extracts unauthorized streams, or downloads copyrighted audio.
- For the full interactive **16-speaker 3D cinema auditorium**, use the **Captures** tab inside the SONORA web app (`getDisplayMedia`).

## Installation (Load Unpacked)
1. Unzip `sonora-ytm-bridge-mv3.zip` to a local folder.
2. Open `chrome://extensions` or `edge://extensions`.
3. Enable **Developer mode** and click **Load unpacked** → select the extracted folder.
4. Open `https://music.youtube.com`, start playback, click the **SONORA** icon, and press **Process Active Tab Audio**.
