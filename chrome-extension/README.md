# SONORA Tab Audio Bridge (Chrome & Edge · Manifest V3)

Companion browser extension for explicit, one-click tab audio capture (e.g. YouTube Music) using official Chromium `chrome.tabCapture` and `chrome.offscreen` APIs.

## Safeguards
- Requires explicit user click inside the extension popup.
- Automatically mutes the source tab while capturing to avoid duplicate audio / feedback loops, and restores the original mute state when stopped.
- Prevents conflicting concurrent captures.
- Never bypasses DRM, extracts unauthorized streams, or downloads copyrighted audio.

## Installation (Load Unpacked)
1. Unzip `sonora-ytm-bridge-mv3.zip` to a local folder.
2. Open `chrome://extensions` (Chrome) or `edge://extensions` (Edge).
3. Enable **Developer mode** (top right).
4. Click **Load unpacked** and select the extracted folder.
5. Open `https://music.youtube.com`, play a track, and click the **SONORA** toolbar icon to activate tab capture.
6. In SONORA, open the **Captures** source tab to process the live audio through the 16-speaker SARE 1.0 auditorium.
