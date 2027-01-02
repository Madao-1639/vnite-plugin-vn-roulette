'use strict'

const fs = require('fs')
const path = require('path')
const { buildCollectHostThemeScript } = require('./native-host')

const OVERLAY_HOST_ID = 'vn-roulette-overlay-host'

function parseUiTemplate(htmlPath) {
  const raw = fs.readFileSync(htmlPath, 'utf8')
  const styleMatch = raw.match(/<style>([\s\S]*?)<\/style>/i)
  const bodyMatch = raw.match(/<body>([\s\S]*?)<script>/i)
  const scriptMatch = raw.match(/<script>([\s\S]*?)<\/script>/i)

  if (!styleMatch || !bodyMatch || !scriptMatch) {
    throw new Error('Failed to parse ui.html sections for overlay mode')
  }

  // 将文档级选择器适配到 Shadow DOM 内部容器 .vn-roulette-shell
  // 注意：只匹配独立行首的 html / body 选择器，不能误伤 .slot-body / .game-body！
  let css = styleMatch[1]
    .replace(/:root\[data-theme="vnite"\]\[data-mode="dark"\]/g, '.vn-roulette-shell[data-theme="vnite"][data-mode="dark"]')
    .replace(/:root\[data-theme="vnite"\]\[data-mode="light"\]/g, '.vn-roulette-shell[data-theme="vnite"][data-mode="light"]')
    .replace(/:root\s*\{/g, '.vn-roulette-shell {')
    .replace(/(^|[\r\n}][ \t]*)html\s*\{/g, '$1.vn-roulette-shell {')
    .replace(/(^|[\r\n}][ \t]*)body\s*\{/g, '$1.vn-roulette-shell {')

  // 追加路线 B 玻璃拟态大弹层专属外壳样式
  css += `
    :host {
      all: initial;
      position: fixed;
      inset: 0;
      z-index: 2147483000;
      display: none;
    }
    :host([data-open="true"]) {
      display: block;
    }
    .vn-roulette-backdrop {
      position: fixed;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 3vh 3vw;
      background: rgba(0, 0, 0, 0.46);
      backdrop-filter: blur(8px);
      -webkit-backdrop-filter: blur(8px);
      animation: vnOverlayFadeIn 160ms ease-out;
    }
    .vn-roulette-backdrop[data-mode="light"] {
      background: rgba(15, 23, 42, 0.28);
    }
    @keyframes vnOverlayFadeIn {
      from { opacity: 0; }
      to { opacity: 1; }
    }
    .vn-roulette-window {
      position: relative;
      width: min(1240px, 94vw);
      height: min(860px, 90vh);
      border-radius: 16px;
      border: 1px solid var(--border);
      overflow: hidden;
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.45);
      animation: vnOverlayPopIn 180ms cubic-bezier(.16, .9, .3, 1);
    }
    .vn-roulette-shell {
      width: 100%;
      height: 100%;
      overflow-y: auto;
      overflow-x: hidden;
      overscroll-behavior: contain;
      position: relative;
      background-attachment: local;
    }
    .vn-roulette-shell[data-theme="vnite"] {
      background:
        radial-gradient(ellipse 65% 55% at 0% 0%, var(--bg-glow-1), transparent 65%),
        radial-gradient(ellipse 65% 55% at 100% 100%, var(--bg-glow-2), transparent 65%),
        color-mix(in srgb, var(--bg) 86%, transparent);
      backdrop-filter: blur(22px) saturate(1.15);
      -webkit-backdrop-filter: blur(22px) saturate(1.15);
    }
    @keyframes vnOverlayPopIn {
      from { opacity: 0; transform: translateY(8px) scale(0.985); }
      to { opacity: 1; transform: none; }
    }
    .vn-roulette-shell .wrap {
      max-width: none;
      padding: 18px 24px 36px;
    }
    .vn-roulette-close-btn {
      padding: 7px 12px;
      border-radius: 10px;
      font-weight: 600;
    }
    .vn-fab {
      position: absolute;
      right: 16px;
      z-index: 40;
      width: 36px;
      height: 36px;
      padding: 0;
      border-radius: 999px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      border: 1px solid var(--border);
      background: color-mix(in srgb, var(--panel) 50%, transparent);
      color: var(--muted);
      backdrop-filter: blur(10px);
      -webkit-backdrop-filter: blur(10px);
      box-shadow: 0 6px 18px rgba(0, 0, 0, 0.22);
      cursor: pointer;
      opacity: 0;
      pointer-events: none;
      transform: translateY(6px) scale(0.94);
      transition: opacity 180ms ease, transform 180ms ease, background-color 140ms ease, border-color 140ms ease, color 140ms ease;
    }
    .vn-fab.visible {
      opacity: 0.78;
      pointer-events: auto;
      transform: translateY(0) scale(1);
    }
    .vn-fab.visible:hover {
      opacity: 1;
      color: var(--text);
      border-color: var(--rose);
      background: color-mix(in srgb, var(--panel-2) 82%, transparent);
    }
    .vn-fab.visible:active {
      transform: scale(0.94);
    }
    .vn-fab-close {
      top: 14px;
      background: color-mix(in srgb, var(--panel) 32%, transparent);
    }
    .vn-fab-top {
      bottom: 18px;
    }
    .vn-fab svg {
      width: 16px;
      height: 16px;
      display: block;
    }
    .vn-roulette-shell .toast {
      position: fixed;
      right: 64px;
      bottom: 20px;
      z-index: 50;
    }
  `

  // 在 header 的 actions 末尾追加一个原生感关闭按钮
  let bodyHtml = bodyMatch[1].replace(
    /<button id="btnRefresh">刷新库存<\/button>/,
    '<button id="btnRefresh">刷新库存</button>\n        <button class="vn-roulette-close-btn" id="btnOverlayClose" title="关闭 (Esc)">✕ 关闭</button>'
  )

  return {
    css,
    bodyHtml,
    script: scriptMatch[1]
  }
}

/**
 * 构造在 Vnite 主窗口中打开/唤起玻璃拟态原生弹层（Shadow DOM）的脚本。
 */
function buildOpenOverlayScript(options) {
  const {
    htmlPath = path.join(__dirname, 'ui.html'),
    ipcChannels
  } = options
  const tpl = parseUiTemplate(htmlPath)
  const collectThemeCode = buildCollectHostThemeScript().replace(/;\s*$/, '')

  return `(() => {
    const HOST_ID = ${JSON.stringify(OVERLAY_HOST_ID)};
    const IPC = ${JSON.stringify(ipcChannels)};

    const collectTheme = () => {
      try {
        return ${collectThemeCode};
      } catch {
        return null;
      }
    };

    const existingController = window.__vnRouletteOverlay;
    if (existingController && document.getElementById(HOST_ID)) {
      existingController.open();
      return 'reopened';
    }

    const oldHost = document.getElementById(HOST_ID);
    if (oldHost) oldHost.remove();

    const host = document.createElement('div');
    host.id = HOST_ID;
    const shadow = host.attachShadow({ mode: 'open' });

    const styleEl = document.createElement('style');
    styleEl.textContent = ${JSON.stringify(tpl.css)};
    shadow.appendChild(styleEl);

    const backdrop = document.createElement('div');
    backdrop.className = 'vn-roulette-backdrop';

    const winFrame = document.createElement('div');
    winFrame.className = 'vn-roulette-window';

    const shell = document.createElement('div');
    shell.className = 'vn-roulette-shell';
    shell.innerHTML = ${JSON.stringify(tpl.bodyHtml)};

    const floatCloseBtn = document.createElement('button');
    floatCloseBtn.type = 'button';
    floatCloseBtn.className = 'vn-fab vn-fab-close';
    floatCloseBtn.title = '关闭 (Esc)';
    floatCloseBtn.setAttribute('aria-label', '关闭');
    floatCloseBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';

    const backToTopBtn = document.createElement('button');
    backToTopBtn.type = 'button';
    backToTopBtn.className = 'vn-fab vn-fab-top';
    backToTopBtn.title = '回到顶部';
    backToTopBtn.setAttribute('aria-label', '回到顶部');
    backToTopBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="18 15 12 9 6 15"></polyline></svg>';

    winFrame.appendChild(shell);
    winFrame.appendChild(floatCloseBtn);
    winFrame.appendChild(backToTopBtn);
    backdrop.appendChild(winFrame);
    shadow.appendChild(backdrop);
    (document.body || document.documentElement).appendChild(host);

    let isOpen = false;
    const themeListeners = new Set();
    const keydownHandlers = [];

    const updateFloatingButtons = () => {
      // 仅当页面滚动离开顶部（顶部自带的「✕ 关闭」已滚出视野）时才显示悬浮按钮，避免冲突
      const show = shell.scrollTop > 72;
      floatCloseBtn.classList.toggle('visible', show);
      backToTopBtn.classList.toggle('visible', show);
    };

    shell.addEventListener('scroll', updateFloatingButtons, { passive: true });

    const syncWindowVars = () => {
      // 让外层 winFrame 同步 shell 的主题变量，保证悬浮按钮配色实时跟随「跟随 Vnite / 经典紫粉」
      const vars = ['--panel', '--panel-2', '--border', '--muted', '--text', '--rose'];
      const cs = getComputedStyle(shell);
      for (const v of vars) {
        const val = cs.getPropertyValue(v).trim();
        if (val) winFrame.style.setProperty(v, val);
      }
    };

    const notifyTheme = () => {
      const theme = collectTheme();
      if (!theme) return theme;
      backdrop.setAttribute('data-mode', theme.isDark ? 'dark' : 'light');
      for (const fn of themeListeners) {
        try { fn(theme); } catch {}
      }
      window.setTimeout(syncWindowVars, 0);
      return theme;
    };

    const closeOverlay = () => {
      isOpen = false;
      host.removeAttribute('data-open');
    };

    const openOverlay = () => {
      isOpen = true;
      host.setAttribute('data-open', 'true');
      notifyTheme();
      updateFloatingButtons();
    };

    backdrop.addEventListener('mousedown', (e) => {
      if (e.target === backdrop) {
        closeOverlay();
      }
    });

    floatCloseBtn.addEventListener('click', (e) => {
      e.preventDefault();
      closeOverlay();
    });

    backToTopBtn.addEventListener('click', (e) => {
      e.preventDefault();
      try {
        shell.scrollTo({ top: 0, behavior: 'smooth' });
      } catch {
        shell.scrollTop = 0;
      }
    });

    const closeBtn = shadow.getElementById('btnOverlayClose');
    if (closeBtn) {
      closeBtn.addEventListener('click', (e) => {
        e.preventDefault();
        closeOverlay();
      });
    }

    const themeToggleBtn = shadow.getElementById('btnThemeToggle');
    if (themeToggleBtn) {
      themeToggleBtn.addEventListener('click', () => {
        window.setTimeout(syncWindowVars, 0);
      });
    }

    const invokeIpc = (channel, ...args) => {
      if (window.electron && window.electron.ipcRenderer && typeof window.electron.ipcRenderer.invoke === 'function') {
        return window.electron.ipcRenderer.invoke(channel, ...args);
      }
      return Promise.reject(new Error('Vnite ipcRenderer unavailable'));
    };

    const openGameDetail = (gameId) => {
      const cleanId = String(gameId || '').trim();
      if (!cleanId) return Promise.resolve(false);
      let groupId = 'all';
      try {
        const m = String(window.location.hash || '').match(new RegExp('/library/games/[^/?#]+/([^/?#]+)'));
        if (m && m[1]) groupId = decodeURIComponent(m[1]);
      } catch {}
      window.location.hash = '#/library/games/' + encodeURIComponent(cleanId) + '/' + encodeURIComponent(groupId);
      closeOverlay();
      return Promise.resolve(true);
    };

    const vnRouletteApi = {
      getLibrary: () => invokeIpc(IPC.getLibrary),
      getCover: (gameId) => invokeIpc(IPC.getCover, gameId),
      launchGame: (gameId) => invokeIpc(IPC.launchGame, gameId),
      openGameDetail,
      closeWindow: () => { closeOverlay(); return Promise.resolve(true); },
      getHostTheme: () => Promise.resolve(notifyTheme()),
      onHostTheme: (cb) => {
        if (typeof cb === 'function') themeListeners.add(cb);
        return () => themeListeners.delete(cb);
      }
    };

    const realDoc = document;
    const scopedDocument = {
      getElementById: (id) => shadow.getElementById(id),
      querySelector: (sel) => shadow.querySelector(sel),
      querySelectorAll: (sel) => shadow.querySelectorAll(sel),
      createElement: (tag) => realDoc.createElement(tag),
      documentElement: shell
    };

    const scopedWindow = {
      vnRoulette: vnRouletteApi,
      addEventListener: (type, handler) => {
        if (type === 'keydown' && typeof handler === 'function') {
          const wrapped = (e) => {
            if (!isOpen) return;
            // 在 Shadow DOM 中 e.target 会被重定向为 host，用 composedPath()[0] 拿到真实输入框
            const realTarget = (typeof e.composedPath === 'function' && e.composedPath()[0]) || e.target;
            const proxyEvent = {
              key: e.key,
              target: realTarget,
              preventDefault: () => e.preventDefault(),
              stopPropagation: () => e.stopPropagation()
            };
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
            }
            handler(proxyEvent);
          };
          keydownHandlers.push(wrapped);
          window.addEventListener('keydown', wrapped, true);
        }
      }
    };

    try {
      const boot = (document, window) => {
${tpl.script}
      };
      boot(scopedDocument, scopedWindow);
    } catch (err) {
      console.error('[VN-Roulette] Overlay boot failed:', err);
    }

    window.__vnRouletteOverlay = {
      open: openOverlay,
      close: closeOverlay,
      teardown: () => {
        closeOverlay();
        for (const h of keydownHandlers) {
          try { window.removeEventListener('keydown', h, true); } catch {}
        }
        keydownHandlers.length = 0;
        themeListeners.clear();
        if (host.parentNode) host.parentNode.removeChild(host);
        delete window.__vnRouletteOverlay;
      }
    };

    openOverlay();
    return 'mounted';
  })();`
}

function buildCloseOverlayScript() {
  return `(() => {
    if (window.__vnRouletteOverlay && typeof window.__vnRouletteOverlay.close === 'function') {
      window.__vnRouletteOverlay.close();
      return 'closed';
    }
    return 'noop';
  })();`
}

function buildUnmountOverlayScript() {
  return `(() => {
    if (window.__vnRouletteOverlay && typeof window.__vnRouletteOverlay.teardown === 'function') {
      window.__vnRouletteOverlay.teardown();
      return 'teardown';
    }
    const host = document.getElementById(${JSON.stringify(OVERLAY_HOST_ID)});
    if (host) host.remove();
    return 'removed';
  })();`
}

module.exports = {
  OVERLAY_HOST_ID,
  parseUiTemplate,
  buildOpenOverlayScript,
  buildCloseOverlayScript,
  buildUnmountOverlayScript
}
