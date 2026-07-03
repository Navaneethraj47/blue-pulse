# Depth Finder — Bluetooth Earbud Locator

A clean, radar-style web app for locating nearby Bluetooth earbuds by signal
strength. Works as a plain HTML/CSS/JS project — no build step, no
dependencies to install.

## What it actually does (please read this)

Bluetooth doesn't give any device a compass bearing to another device — only
**signal strength (RSSI)**. So this app is honest about that:

- It estimates **distance** from RSSI using a standard log-distance path-loss
  formula, and shows it as a "cold → hot" proximity meter and a position on
  the radar rings.
- The **angle** a device sits at on the radar is fixed per-device for
  readability, not a real direction. The on-screen caption says this too.
- Live signal scanning uses the **Web Bluetooth API**, which today only works
  in **Chrome or Edge**, on **desktop or Android**, and only over a secure
  context (`https://` or `http://localhost`) — it will not work over a plain
  `file://` link, and it does not work in Safari/iOS or Firefox at all.

To keep the app usable everywhere (your "compatible with all devices"
requirement), it detects support automatically:

- **Supported browser + secure context** → clicking "Start scan" opens the
  browser's native Bluetooth device picker. Pick your earbuds (put them in
  pairing mode / open the case) and they'll appear on the radar. Click "Start
  scan" again to add another device (this is a Web Bluetooth security
  restriction — one device per picker call).
- **Unsupported browser** (Safari, Firefox, or `file://`) → the app shows a
  clear banner and switches to **Demo Mode**, simulating a pair of earbuds
  and a case so you can see the full UI and interactions.

## Running it in VS Code

Web Bluetooth requires a secure context, so opening `index.html` directly by
double-clicking it (`file://`) won't allow real scanning — you'll just see
Demo Mode. To get real scanning working locally:

1. Open this folder in VS Code.
2. Install the **Live Server** extension (by Ritwick Dey) from the
   Extensions panel.
3. Right-click `index.html` → **Open with Live Server**.
4. This serves the page at `http://127.0.0.1:5500` (or similar), which
   counts as a secure context — Bluetooth scanning will work in Chrome/Edge.

Alternatively, any local server works, e.g. from the project folder:

```bash
python3 -m http.server 8000
# then open http://localhost:8000
```

## Project structure

```
earbud-radar/
├── index.html   # markup/structure
├── style.css    # visual design (sonar/depth-finder theme)
├── script.js    # scanning logic, distance estimation, radar rendering
└── README.md
```

## Customizing

- **Calibration**: `RSSI_AT_1M` and `PATH_LOSS_N` at the top of `script.js`
  control the distance estimate. If your radar reads consistently too far or
  too close, adjust `RSSI_AT_1M` (the RSSI you actually measure at exactly
  1 metre from your earbuds).
- **Range rings**: the 10 m / 25 m / 50 m toggle just rescales the radar;
  add more options in `index.html` (`.range-toggle`) and they'll work
  automatically.
- **Colors/type**: all design tokens are CSS custom properties at the top of
  `style.css` under `:root`.
