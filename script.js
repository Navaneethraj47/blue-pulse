/* ============================================================
   Depth Finder — Bluetooth earbud locator
   ------------------------------------------------------------
   Reality check baked into the design:
   Bluetooth LE only exposes signal strength (RSSI), never a true
   bearing. So this radar plots devices by ESTIMATED DISTANCE
   (derived from RSSI) at a stable, readability-only angle — it
   is a "warmer / colder" tool, not a compass.

   Live scanning needs the Web Bluetooth API, which today only
   ships in Chrome / Edge (desktop + Android) over a secure
   context (https:// or http://localhost). Everywhere else, and
   as a safety net if the user cancels the device picker, the
   app falls back to a clearly-labelled Demo Mode so the UI is
   still explorable on any device.
   ============================================================ */

(() => {
  'use strict';

  // ---------- Config ----------
  const RSSI_AT_1M = -59;     // calibration constant: typical RSSI at 1 metre
  const PATH_LOSS_N = 2.5;    // environmental factor (indoor, some obstruction)
  const MAX_LIST_AGE_MS = 15000; // drop devices we haven't heard from in a while
  const RADAR_R = 196;        // svg radar radius (matches outer ring in index.html)
  const RADAR_C = 200;        // svg centre

  const PROXIMITY_WORDS = [
    { max: 0.15, label: 'Right here!' },
    { max: 0.35, label: 'Hot' },
    { max: 0.6,  label: 'Warm' },
    { max: 0.85, label: 'Cool' },
    { max: Infinity, label: 'Cold' },
  ];

  // ---------- State ----------
  const state = {
    devices: new Map(),   // id -> { id, name, rssi, distance, angle, lastSeen, live }
    rangeMeters: 10,
    selectedId: null,
    isScanning: false,
    supported: false,
    demoMode: false,
    demoTimer: null,
    ageTimer: null,
  };

  // ---------- DOM ----------
  const $ = (id) => document.getElementById(id);
  const supportStatus = $('supportStatus');
  const unsupportedBanner = $('unsupportedBanner');
  const bannerClose = $('bannerClose');
  const demoModeText = $('demoModeText');
  const scanBtn = $('scanBtn');
  const scanBtnLabel = $('scanBtnLabel');
  const deviceList = $('deviceList');
  const emptyState = $('emptyState');
  const deviceCount = $('deviceCount');
  const blipGroup = $('blipGroup');
  const ringLabels = $('ringLabels');
  const detailBlock = $('detailBlock');
  const detailName = $('detailName');
  const detailRssi = $('detailRssi');
  const detailDistance = $('detailDistance');
  const detailHint = $('detailHint');
  const proximityFill = $('proximityFill');
  const proximityWord = $('proximityWord');
  const rangeButtons = Array.from(document.querySelectorAll('.range-toggle__btn'));

  // ---------- Utilities ----------

  // Stable pseudo-random angle per device id, so a blip doesn't
  // jump sideways every time its distance updates.
  function angleForId(id) {
    let hash = 0;
    for (let i = 0; i < id.length; i++) {
      hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
    }
    return (hash % 360) * (Math.PI / 180);
  }

  function rssiToDistance(rssi) {
    const ratio = (RSSI_AT_1M - rssi) / (10 * PATH_LOSS_N);
    const d = Math.pow(10, ratio);
    return Math.min(Math.max(d, 0.2), 60);
  }

  function proximityWordFor(fraction) {
    return PROXIMITY_WORDS.find((w) => fraction <= w.max).label;
  }

  function formatDistance(m) {
    if (m < 1) return `${Math.round(m * 100)} cm`;
    return `${m.toFixed(1)} m`;
  }

  function signalBars(rssi) {
    // rough bucketing of RSSI into 1-4 bars
    if (rssi >= -55) return 4;
    if (rssi >= -65) return 3;
    if (rssi >= -78) return 2;
    return 1;
  }

  // ---------- Support detection ----------

  function detectSupport() {
    const hasBluetooth = 'bluetooth' in navigator;
    const isSecure = window.isSecureContext;
    state.supported = hasBluetooth && isSecure;

    if (state.supported) {
      supportStatus.dataset.state = 'ready';
      supportStatus.querySelector('.status__label').textContent = 'Ready to scan';
      unsupportedBanner.hidden = true;
    } else {
      supportStatus.dataset.state = 'unsupported';
      supportStatus.querySelector('.status__label').textContent = hasBluetooth
        ? 'Needs https:// or localhost'
        : 'Web Bluetooth not available';
      unsupportedBanner.hidden = false;
      demoModeText.textContent = 'Demo mode is on';
    }
  }

  // ---------- Rendering: ring labels ----------

  function renderRingLabels() {
    ringLabels.innerHTML = '';
    const steps = [0.25, 0.5, 0.75, 1];
    steps.forEach((frac) => {
      const r = RADAR_R * frac;
      const y = RADAR_C - r;
      const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      text.setAttribute('x', RADAR_C + 5);
      text.setAttribute('y', y - 3);
      text.textContent = formatDistance(state.rangeMeters * frac);
      ringLabels.appendChild(text);
    });
  }

  // ---------- Rendering: device list + radar ----------

  function pruneStale() {
    const now = Date.now();
    let changed = false;
    for (const [id, d] of state.devices) {
      if (d.live && now - d.lastSeen > MAX_LIST_AGE_MS) {
        state.devices.delete(id);
        if (state.selectedId === id) state.selectedId = null;
        changed = true;
      }
    }
    if (changed) renderAll();
  }

  function upsertDevice(entry) {
    const existing = state.devices.get(entry.id);
    const angle = existing ? existing.angle : angleForId(entry.id);
    state.devices.set(entry.id, {
      ...existing,
      ...entry,
      angle,
      distance: rssiToDistance(entry.rssi),
      lastSeen: Date.now(),
    });
    if (!state.selectedId) state.selectedId = entry.id;
    renderAll();
  }

  function renderAll() {
    renderDeviceList();
    renderRadar();
    renderDetail();
  }

  function renderDeviceList() {
    const items = Array.from(state.devices.values()).sort((a, b) => a.distance - b.distance);
    deviceCount.textContent = items.length;
    emptyState.hidden = items.length > 0;

    // clear existing device rows (keep emptyState node)
    Array.from(deviceList.querySelectorAll('.device-item')).forEach((el) => el.remove());

    items.forEach((d) => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'device-item' + (d.id === state.selectedId ? ' is-selected' : '');
      btn.setAttribute('aria-pressed', d.id === state.selectedId ? 'true' : 'false');

      const bars = signalBars(d.rssi);
      btn.innerHTML = `
        <span class="device-item__icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="18" height="18"><path d="M12 2a7 7 0 0 0-7 7v6a3 3 0 0 0 6 0v-5a1 1 0 1 0-2 0v5a1 1 0 1 1-2 0V9a5 5 0 0 1 10 0v7a5 5 0 0 1-5 5 1 1 0 1 0 0 2 7 7 0 0 0 7-7V9a7 7 0 0 0-7-7Z" fill="currentColor"/></svg>
        </span>
        <span class="device-item__body">
          <span class="device-item__name">${escapeHtml(d.name)}</span>
          <span class="device-item__meta">${formatDistance(d.distance)} · ${d.rssi} dBm${d.live ? '' : ' · static'}</span>
        </span>
        <span class="signal-meter" aria-hidden="true">
          ${[1, 2, 3, 4].map((n) => `<span class="${n <= bars ? 'is-active' : ''}"></span>`).join('')}
        </span>
      `;
      btn.addEventListener('click', () => {
        state.selectedId = d.id;
        renderAll();
      });
      li.appendChild(btn);
      deviceList.appendChild(li);
    });
  }

  function renderRadar() {
    blipGroup.innerHTML = '';
    const ns = 'http://www.w3.org/2000/svg';

    state.devices.forEach((d) => {
      const frac = Math.min(d.distance / state.rangeMeters, 1);
      const r = frac * (RADAR_R - 14);
      const x = RADAR_C + r * Math.cos(d.angle);
      const y = RADAR_C + r * Math.sin(d.angle);
      const isSelected = d.id === state.selectedId;

      const g = document.createElementNS(ns, 'g');
      g.setAttribute('class', 'blip');
      g.setAttribute('transform', `translate(${x}, ${y})`);

      const ring = document.createElementNS(ns, 'circle');
      ring.setAttribute('class', 'blip__ring');
      ring.setAttribute('r', '4');
      ring.setAttribute('fill', 'none');
      ring.setAttribute('stroke', isSelected ? 'var(--brass)' : 'var(--teal)');
      ring.setAttribute('stroke-width', '1.5');

      const core = document.createElementNS(ns, 'circle');
      core.setAttribute('class', 'blip__core');
      core.setAttribute('r', isSelected ? '7' : '5.5');
      core.setAttribute('fill', isSelected ? 'var(--brass)' : 'var(--teal)');

      const label = document.createElementNS(ns, 'text');
      label.setAttribute('x', '10');
      label.setAttribute('y', '4');
      label.setAttribute('font-family', 'JetBrains Mono, monospace');
      label.setAttribute('font-size', '9');
      label.setAttribute('fill', 'var(--ice)');
      label.textContent = d.name.length > 14 ? d.name.slice(0, 13) + '…' : d.name;

      g.appendChild(ring);
      g.appendChild(core);
      g.appendChild(label);
      g.style.cursor = 'pointer';
      g.addEventListener('click', () => {
        state.selectedId = d.id;
        renderAll();
      });

      blipGroup.appendChild(g);
    });
  }

  function renderDetail() {
    const d = state.devices.get(state.selectedId);
    if (!d) {
      detailBlock.hidden = true;
      return;
    }
    detailBlock.hidden = false;
    detailName.textContent = d.name;
    detailRssi.textContent = `${d.rssi} dBm`;
    detailDistance.textContent = formatDistance(d.distance);

    const frac = Math.min(d.distance / state.rangeMeters, 1);
    const fillPct = Math.round((1 - frac) * 100);
    proximityFill.style.width = `${fillPct}%`;
    proximityWord.textContent = proximityWordFor(frac);

    detailHint.textContent = d.live
      ? 'Walk slowly and watch the bar — it climbs as you get closer, and drops as you move away.'
      : 'This browser only gave us one reading for this device, so the bar won\u2019t update live. Distance is a rough one-time estimate.';
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  // ---------- Range toggle ----------

  rangeButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      rangeButtons.forEach((b) => b.classList.remove('is-active'));
      btn.classList.add('is-active');
      state.rangeMeters = Number(btn.dataset.range);
      renderRingLabels();
      renderAll();
    });
  });

  // ---------- Real Web Bluetooth scanning ----------

  async function startRealScan() {
    try {
      const device = await navigator.bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices: ['battery_service'],
      });

      const id = device.id;
      const name = device.name || 'Unnamed Bluetooth device';

      // Seed an entry immediately so it shows up even if advertisements
      // never arrive (some platforms don't expose live RSSI at all).
      upsertDevice({ id, name, rssi: -70, live: false });

      device.addEventListener('advertisementreceived', (evt) => {
        upsertDevice({
          id,
          name: evt.device.name || name,
          rssi: typeof evt.rssi === 'number' ? evt.rssi : -70,
          live: true,
        });
      });

      if (typeof device.watchAdvertisements === 'function') {
        await device.watchAdvertisements();
      } else {
        detailHint.textContent = 'This browser can\u2019t stream live signal updates, so this is a single reading.';
      }
    } catch (err) {
      if (err.name === 'NotFoundError') {
        // user cancelled the picker — not an error worth surfacing loudly
        return;
      }
      console.warn('Bluetooth scan issue:', err);
      supportStatus.dataset.state = 'unsupported';
      supportStatus.querySelector('.status__label').textContent = 'Scan failed — see console';
    }
  }

  // ---------- Demo mode ----------

  const DEMO_DEVICES = [
    { id: 'demo-left', name: 'Left earbud', base: -52, drift: 6 },
    { id: 'demo-right', name: 'Right earbud', base: -58, drift: 6 },
    { id: 'demo-case', name: 'Charging case', base: -74, drift: 10 },
  ];

  function startDemoMode() {
    state.demoMode = true;
    let t = 0;
    demoModeText.textContent = 'Demo mode is on';
    unsupportedBanner.hidden = false;

    state.demoTimer = setInterval(() => {
      t += 1;
      DEMO_DEVICES.forEach((dd, i) => {
        const wobble = Math.sin(t / (4 + i)) * dd.drift + (Math.random() * 3 - 1.5);
        const rssi = Math.round(dd.base + wobble);
        upsertDevice({ id: dd.id, name: dd.name, rssi, live: true });
      });
    }, 1000);
  }

  function stopDemoMode() {
    state.demoMode = false;
    if (state.demoTimer) clearInterval(state.demoTimer);
    state.demoTimer = null;
  }

  // ---------- Scan button ----------

  function setScanningUI(on) {
    state.isScanning = on;
    scanBtn.classList.toggle('is-scanning', on);
    scanBtnLabel.textContent = on ? 'Stop scan' : 'Start scan';
    if (state.supported) {
      supportStatus.dataset.state = on ? 'scanning' : 'ready';
      supportStatus.querySelector('.status__label').textContent = on ? 'Scanning…' : 'Ready to scan';
    }
  }

  scanBtn.addEventListener('click', async () => {
    if (state.isScanning) {
      setScanningUI(false);
      stopDemoMode();
      return;
    }

    setScanningUI(true);

    if (state.supported) {
      await startRealScan();
      // Web Bluetooth's picker is one-device-per-call by design; let the
      // button read "Start scan" again so the user can add another device.
      setScanningUI(false);
    } else {
      startDemoMode();
    }
  });

  bannerClose.addEventListener('click', () => {
    unsupportedBanner.hidden = true;
  });

  // ---------- Init ----------

  detectSupport();
  renderRingLabels();
  renderAll();
  state.ageTimer = setInterval(pruneStale, 4000);
})();
