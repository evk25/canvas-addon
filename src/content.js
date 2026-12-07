(function () {
  'use strict';

  const CQP = window.CanvasQuickPeek;
  if (!CQP || !CQP.isSupportedCanvasPage(document, window.location)) {
    return;
  }

  const DEFAULT_SETTINGS = {
    triggerKey: 'q',
    requireAlt: false,
    hoverPreview: false,
    hoverDelayMs: 450
  };

  let settings = { ...DEFAULT_SETTINGS };
  const cache = new Map();

  let lastPointer = { x: 0, y: 0 };
  let lastElement = null;
  let activeUrl = null;
  let requestSeq = 0;
  let hoverTimer = null;
  let lastHoveredUrl = null;

  // Load saved settings
  if (typeof browser !== 'undefined' && browser.storage && browser.storage.local) {
    browser.storage.local.get(DEFAULT_SETTINGS).then((stored) => {
      settings = { ...DEFAULT_SETTINGS, ...stored };
    }).catch(() => {});

    browser.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      for (const [key, { newValue }] of Object.entries(changes)) {
        settings[key] = newValue;
      }
    });

    browser.runtime.onMessage.addListener((msg) => {
      if (msg && msg.type === 'CLEAR_CACHE') {
        cache.clear();
      }
    });
  }

  // Create Shadow DOM host for the floating card
  const host = document.createElement('div');
  host.id = 'canvas-quick-peek-host';
  host.style.cssText = 'position:fixed;top:0;left:0;z-index:2147483647;pointer-events:none;';
  const shadow = host.attachShadow({ mode: 'open' });

  shadow.innerHTML = `
    <style>
      :host {
        all: initial;
      }
      .card {
        position: fixed;
        min-width: 270px;
        max-width: 360px;
        background: #1e2430;
        color: #f3f5f8;
        border: 1px solid rgba(255, 255, 255, 0.14);
        border-radius: 10px;
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.38);
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        font-size: 13px;
        line-height: 1.4;
        padding: 12px 14px;
        pointer-events: auto;
        opacity: 0;
        transform: translateY(4px);
        transition: opacity 110ms ease, transform 110ms ease;
        display: none;
      }
      .card.visible {
        display: block;
        opacity: 1;
        transform: translateY(0);
      }
      .header {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 10px;
        margin-bottom: 10px;
        padding-bottom: 8px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.1);
      }
      .title {
        font-weight: 600;
        font-size: 14px;
        color: #ffffff;
        word-break: break-word;
      }
      .close-btn {
        background: none;
        border: none;
        color: #9aa4b2;
        cursor: pointer;
        font-size: 16px;
        line-height: 1;
        padding: 2px 4px;
        border-radius: 4px;
        flex-shrink: 0;
      }
      .close-btn:hover {
        color: #ffffff;
        background: rgba(255, 255, 255, 0.1);
      }
      .grid {
        display: grid;
        grid-template-columns: 78px 1fr;
        gap: 6px 10px;
        align-items: baseline;
      }
      .label {
        color: #9aa4b2;
        font-size: 12px;
        font-weight: 500;
      }
      .value {
        color: #eef2f6;
        font-weight: 500;
        cursor: pointer;
        border-radius: 4px;
        padding: 1px 4px;
        margin: -1px -4px;
        transition: background 100ms ease;
      }
      .value:hover {
        background: rgba(255, 255, 255, 0.1);
      }
      .value.grade-good {
        color: #5eead4;
      }
      .value.grade-muted {
        color: #cbd5e1;
      }
      .status {
        color: #cbd5e1;
        font-size: 12.5px;
        padding: 4px 0;
      }
      .status.error {
        color: #fca5a5;
      }
      .footer {
        margin-top: 10px;
        padding-top: 8px;
        border-top: 1px solid rgba(255, 255, 255, 0.1);
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .copy-btn {
        background: #2563eb;
        color: #ffffff;
        border: none;
        border-radius: 6px;
        padding: 4px 10px;
        font-size: 12px;
        font-weight: 500;
        cursor: pointer;
      }
      .copy-btn:hover {
        background: #1d4ed8;
      }
      .hint {
        color: #7c8798;
        font-size: 11px;
      }
    </style>
    <div class="card" role="dialog" aria-label="Assignment Details">
      <div class="header">
        <div class="title" id="cqp-title">Loading...</div>
        <button class="close-btn" id="cqp-close" title="Close (Esc)" aria-label="Close">&times;</button>
      </div>
      <div id="cqp-body"></div>
    </div>
  `;

  const card = shadow.querySelector('.card');
  const titleEl = shadow.getElementById('cqp-title');
  const bodyEl = shadow.getElementById('cqp-body');
  const closeBtn = shadow.getElementById('cqp-close');

  function ensureMounted() {
    if (!host.isConnected && document.body) {
      document.body.appendChild(host);
    }
  }

  function positionCard(x, y) {
    const offset = 14;
    const margin = 10;
    card.style.left = `${x + offset}px`;
    card.style.top = `${y + offset}px`;

    const rect = card.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = x + offset;
    let top = y + offset;

    if (left + rect.width + margin > vw) {
      left = Math.max(margin, x - rect.width - offset);
    }
    if (top + rect.height + margin > vh) {
      top = Math.max(margin, vh - rect.height - margin);
    }

    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
  }

  function hideCard() {
    requestSeq++;
    card.classList.remove('visible');
    activeUrl = null;
    bodyEl.innerHTML = '';
    if (host.isConnected) {
      host.remove();
    }
  }

  async function copyText(text, feedbackEl, originalText) {
    try {
      await navigator.clipboard.writeText(text);
      if (feedbackEl) {
        feedbackEl.textContent = 'Copied!';
        setTimeout(() => {
          if (feedbackEl.isConnected) {
            feedbackEl.textContent = originalText;
          }
        }, 900);
      }
    } catch {
      // Clipboard write may fail if document is unfocused
    }
  }

  function renderLoading(x, y) {
    ensureMounted();
    titleEl.textContent = 'Loading assignment...';
    bodyEl.innerHTML = '<div class="status">Fetching details from Canvas...</div>';
    card.classList.add('visible');
    positionCard(x, y);
  }

  function renderError(message, x, y) {
    ensureMounted();
    titleEl.textContent = 'Unavailable';
    bodyEl.innerHTML = '';
    const errDiv = document.createElement('div');
    errDiv.className = 'status error';
    errDiv.textContent = message;
    bodyEl.appendChild(errDiv);
    card.classList.add('visible');
    positionCard(x, y);
  }

  function renderDetails(details, x, y) {
    ensureMounted();
    titleEl.textContent = details.name;

    const dueText = CQP.formatDueDate(details.dueAt);
    const pointsText = CQP.formatPoints(details.pointsPossible);
    const gradeText = CQP.formatGrade(details);
    const rawScore = details.score !== null && details.score !== undefined ? String(details.score) : '';
    const rawPoints = details.pointsPossible !== null && details.pointsPossible !== undefined ? String(details.pointsPossible) : '';

    bodyEl.innerHTML = '';

    const grid = document.createElement('div');
    grid.className = 'grid';

    const rows = [
      { label: 'Due Date', text: dueText, copyValue: dueText, cls: '' },
      { label: 'Points', text: pointsText, copyValue: rawPoints || pointsText, cls: '' },
      {
        label: 'Grade',
        text: gradeText,
        copyValue: rawScore || gradeText,
        cls: details.score !== null && details.score !== undefined ? 'grade-good' : 'grade-muted'
      }
    ];

    for (const row of rows) {
      const lbl = document.createElement('div');
      lbl.className = 'label';
      lbl.textContent = row.label;

      const val = document.createElement('div');
      val.className = `value ${row.cls}`.trim();
      val.textContent = row.text;
      val.title = 'Click to copy';
      val.addEventListener('click', () => copyText(row.copyValue, val, row.text));

      grid.appendChild(lbl);
      grid.appendChild(val);
    }

    const footer = document.createElement('div');
    footer.className = 'footer';

    const copyBtn = document.createElement('button');
    copyBtn.className = 'copy-btn';
    copyBtn.textContent = 'Copy Row';
    copyBtn.title = 'Copy Name, Due Date, Points, and Grade as tab-separated values';
    copyBtn.addEventListener('click', () => {
      const tsv = [details.name, dueText, rawPoints, rawScore || gradeText].join('\t');
      copyText(tsv, copyBtn, 'Copy Row');
    });

    const hint = document.createElement('span');
    hint.className = 'hint';
    hint.textContent = 'Click value to copy · Esc';

    footer.appendChild(copyBtn);
    footer.appendChild(hint);

    bodyEl.appendChild(grid);
    bodyEl.appendChild(footer);

    card.classList.add('visible');
    positionCard(x, y);
  }

  async function showForTarget(target, x, y) {
    const seq = ++requestSeq;
    activeUrl = target.url;

    if (cache.has(target.url)) {
      renderDetails(cache.get(target.url), x, y);
      return;
    }

    renderLoading(x, y);

    try {
      const details = await CQP.fetchAssignmentDetails(target);
      cache.set(target.url, details);
      if (seq === requestSeq && activeUrl === target.url) {
        renderDetails(details, x, y);
      }
    } catch (err) {
      if (seq === requestSeq && activeUrl === target.url) {
        renderError(err && err.message ? err.message : 'Failed to load assignment.', x, y);
      }
    }
  }

  function isEditableElement(el) {
    if (!el) return false;
    const tag = el.tagName ? el.tagName.toLowerCase() : '';
    return tag === 'input' || tag === 'textarea' || tag === 'select' || Boolean(el.isContentEditable);
  }

  closeBtn.addEventListener('click', hideCard);

  document.addEventListener('mousemove', (e) => {
    lastPointer = { x: e.clientX, y: e.clientY };
    lastElement = e.target;

    if (!settings.hoverPreview) return;

    const target = CQP.findAssignmentTarget(e.target, window.location.origin);
    const targetUrl = target ? target.url : null;

    if (targetUrl === lastHoveredUrl) return;
    lastHoveredUrl = targetUrl;

    if (hoverTimer) {
      clearTimeout(hoverTimer);
      hoverTimer = null;
    }

    if (target) {
      const px = e.clientX;
      const py = e.clientY;
      hoverTimer = setTimeout(() => {
        showForTarget(target, px, py);
      }, settings.hoverDelayMs || 450);
    }
  }, { passive: true });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && card.classList.contains('visible')) {
      hideCard();
      return;
    }

    if (isEditableElement(e.target)) return;
    if (e.ctrlKey || e.metaKey) return;

    const trigger = (settings.triggerKey || 'q').toLowerCase();
    if (e.key.toLowerCase() !== trigger) return;
    if (settings.requireAlt && !e.altKey) return;
    if (!settings.requireAlt && e.altKey) return;

    const elUnderMouse = document.elementFromPoint(lastPointer.x, lastPointer.y) || lastElement;
    const target = CQP.findAssignmentTarget(elUnderMouse, window.location.origin);

    if (card.classList.contains('visible')) {
      hideCard();
      if (!target) {
        e.preventDefault();
        return;
      }
    }

    if (!target) return;

    e.preventDefault();
    showForTarget(target, lastPointer.x, lastPointer.y);
  });

  function handleOutsideClick(e) {
    if (!card.classList.contains('visible')) return;
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
    if (e.target !== host && !path.includes(host)) {
      hideCard();
    }
  }

  window.addEventListener('pointerdown', handleOutsideClick, { capture: true });
  window.addEventListener('mousedown', handleOutsideClick, { capture: true });
})();
