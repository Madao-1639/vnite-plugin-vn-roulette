'use strict'

const TITLEBAR_ENTRY_ID = 'vn-roulette-titlebar-entry'
const SETTINGS_ENTRY_ID = 'vn-roulette-settings-entry'
const HOST_STYLE_ID = 'vn-roulette-host-style'

/**
 * 构造在 Vnite 主窗口渲染进程中执行的宿主 UI 挂载脚本：
 * 1. 库存页面顶部工具栏「随机开坑」入口按钮（优先克隆同槽位原生按钮类名，兜底采样计算样式）
 * 2. 插件设置弹窗中的原生「打开随机开坑」按钮行（克隆同容器原生设置行 + 原生次级按钮）
 * 3. 基于 document.body 的节流 MutationObserver + 定时自愈（不使用 rAF，避免遮挡卡死）
 */
function buildMountHostUiScript(options) {
  const {
    ipcOpenChannel,
    showTitlebarEntry = true,
    entryTitle = '打开「随机开坑 / VN Roulette」',
    settingsButtonText = '打开随机开坑'
  } = options || {}

  return `(() => {
    const TITLEBAR_ENTRY_ID = ${JSON.stringify(TITLEBAR_ENTRY_ID)};
    const SETTINGS_ENTRY_ID = ${JSON.stringify(SETTINGS_ENTRY_ID)};
    const STYLE_ID = ${JSON.stringify(HOST_STYLE_ID)};
    const IPC_CHANNEL = ${JSON.stringify(ipcOpenChannel)};
    const ENTRY_TITLE = ${JSON.stringify(entryTitle)};
    const SETTINGS_BTN_TEXT = ${JSON.stringify(settingsButtonText)};

    window.__vnRouletteShowTitlebar = ${JSON.stringify(Boolean(showTitlebarEntry))};

    const DICE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3.5"></rect><circle cx="8.5" cy="8.5" r="1.2" fill="currentColor" stroke="none"></circle><circle cx="15.5" cy="8.5" r="1.2" fill="currentColor" stroke="none"></circle><circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none"></circle><circle cx="8.5" cy="15.5" r="1.2" fill="currentColor" stroke="none"></circle><circle cx="15.5" cy="15.5" r="1.2" fill="currentColor" stroke="none"></circle></svg>';

    if (window.__vnRouletteHostHostInstalled) {
      if (typeof window.__vnRouletteHostSync === 'function') {
        window.__vnRouletteHostSync();
      }
      return 'updated';
    }
    window.__vnRouletteHostHostInstalled = true;

    const invokeOpen = () => {
      try {
        if (window.electron && window.electron.ipcRenderer && typeof window.electron.ipcRenderer.invoke === 'function') {
          window.electron.ipcRenderer.invoke(IPC_CHANNEL).catch(() => {});
        }
      } catch {}
    };

    const isDark = () => {
      try {
        if (document.documentElement.classList.contains('dark')) return true;
        if (document.documentElement.classList.contains('light')) return false;
        const c = getComputedStyle(document.body).color || '';
        const m = c.match(/(\\d+)\\D+(\\d+)\\D+(\\d+)/);
        if (!m) return true;
        return (Number(m[1]) + Number(m[2]) + Number(m[3])) / 3 > 140;
      } catch {
        return true;
      }
    };

    const ensureStyle = () => {
      if (document.getElementById(STYLE_ID)) return;
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = \`
        #\${TITLEBAR_ENTRY_ID} {
          display: inline-flex;
          align-items: center;
          height: 100%;
          flex-shrink: 0;
          -webkit-app-region: no-drag;
        }
        #\${TITLEBAR_ENTRY_ID} .vn-roulette-titlebar-btn {
          display: inline-flex !important;
          align-items: center !important;
          justify-content: center !important;
          width: auto !important;
          min-width: max-content !important;
          padding-left: 10px !important;
          padding-right: 11px !important;
          gap: 6px !important;
          white-space: nowrap !important;
          -webkit-app-region: no-drag !important;
          cursor: pointer;
          user-select: none;
        }
        #\${TITLEBAR_ENTRY_ID} .vn-roulette-titlebar-btn svg {
          width: 15px;
          height: 15px;
          flex-shrink: 0;
        }
        #\${TITLEBAR_ENTRY_ID} .vn-roulette-titlebar-btn.vn-roulette-fallback {
          height: 32px;
          border-radius: 6px;
          font-size: 12px;
          font-weight: 500;
          line-height: 1;
          border: 1px solid rgba(128, 128, 128, 0.28);
          background: rgba(128, 128, 128, 0.12);
          color: inherit;
          transition: background-color 140ms ease, border-color 140ms ease, opacity 140ms ease;
        }
        #\${TITLEBAR_ENTRY_ID} .vn-roulette-titlebar-btn.vn-roulette-fallback:hover {
          background: rgba(128, 128, 128, 0.22);
        }
        #\${SETTINGS_ENTRY_ID}.vn-roulette-settings-fallback {
          box-sizing: border-box;
          width: 100%;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 16px;
          padding: 16px 20px;
          border-radius: 12px;
          border: 1px solid rgba(128, 128, 128, 0.22);
          background: rgba(128, 128, 128, 0.06);
          font: inherit;
        }
        #\${SETTINGS_ENTRY_ID} .vn-roulette-settings-actions {
          display: flex;
          flex-shrink: 0;
          align-items: center;
          gap: 8px;
        }
        #\${SETTINGS_ENTRY_ID} .vn-roulette-settings-btn-fallback {
          cursor: pointer;
          font: inherit;
          font-size: 13px;
          white-space: nowrap;
          padding: 6px 14px;
          border-radius: 8px;
          border: 1px solid rgba(128, 128, 128, 0.35);
          background: transparent;
          color: inherit;
          transition: background-color 120ms ease;
        }
        #\${SETTINGS_ENTRY_ID} .vn-roulette-settings-btn-fallback:hover {
          background: rgba(128, 128, 128, 0.16);
        }
      \`;
      (document.head || document.documentElement).appendChild(style);
    };

    const hasVisibleBg = (el) => {
      try {
        const bg = getComputedStyle(el).backgroundColor || '';
        return Boolean(bg) && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)';
      } catch {
        return false;
      }
    };

    const findTitlebarButtonSample = (titlebar, slot) => {
      const collect = (root) => Array.from(root.querySelectorAll('button')).filter((btn) => {
        if (btn.closest('#' + TITLEBAR_ENTRY_ID)) return false;
        // 排除右上角窗口控制按钮（最小化/最大化/关闭，通常高度撑满或位于最右侧控制区）
        const cls = String(btn.className || '');
        if (/window-control|titlebar-control/i.test(cls)) return false;
        const rect = btn.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0 || rect.height > 40) return false;
        return true;
      });

      const titlebarBtns = titlebar ? collect(titlebar) : [];
      const slotBtns = slot ? collect(slot) : [];

      // 1. 最优先：顶部工具栏里带文字且有可见底板的原生按钮（如「监控器：普通」）
      const textWithBg = titlebarBtns.find((b) => (b.textContent || '').trim().length > 0 && hasVisibleBg(b));
      if (textWithBg) return textWithBg;

      // 2. 次优先：顶部工具栏里任意带可见底板的按钮（如主页/图标按钮），避免仿成无底色的侧栏幽灵按钮
      const slotWithBg = slotBtns.find((b) => hasVisibleBg(b));
      if (slotWithBg) return slotWithBg;
      const anyWithBg = titlebarBtns.find((b) => hasVisibleBg(b));
      if (anyWithBg) return anyWithBg;

      // 3. 兜底：同槽位可见按钮
      return slotBtns[0] || titlebarBtns[0] || null;
    };

    const createTitlebarEntry = (titlebar, slot) => {
      const wrapper = document.createElement('div');
      wrapper.id = TITLEBAR_ENTRY_ID;
      wrapper.className = 'non-draggable';

      const sample = findTitlebarButtonSample(titlebar, slot);
      let btn;
      if (sample) {
        btn = sample.cloneNode(false);
        btn.removeAttribute('id');
        btn.removeAttribute('aria-expanded');
        btn.removeAttribute('aria-controls');
        btn.removeAttribute('data-state');
        btn.classList.add('vn-roulette-titlebar-btn', 'non-draggable');
        // 若选中的样本高度来自外层或仍为透明底，确保拥有顶部工具栏的统一高度与轻底板
        if (!hasVisibleBg(sample)) {
          btn.style.background = isDark() ? 'rgba(255, 255, 255, 0.10)' : 'rgba(15, 23, 42, 0.08)';
        }
      } else {
        btn = document.createElement('button');
        btn.className = 'vn-roulette-titlebar-btn vn-roulette-fallback non-draggable';
        if (isDark()) {
          btn.style.background = 'rgba(255, 255, 255, 0.10)';
          btn.style.borderColor = 'rgba(255, 255, 255, 0.14)';
        } else {
          btn.style.background = 'rgba(15, 23, 42, 0.07)';
          btn.style.borderColor = 'rgba(15, 23, 42, 0.14)';
        }
      }

      btn.type = 'button';
      btn.title = ENTRY_TITLE;
      btn.setAttribute('aria-label', ENTRY_TITLE);
      btn.innerHTML = DICE_SVG + '<span>随机开坑</span>';
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        invokeOpen();
      });

      wrapper.appendChild(btn);
      return wrapper;
    };

    const syncTitlebar = () => {
      const existing = document.getElementById(TITLEBAR_ENTRY_ID);
      if (!window.__vnRouletteShowTitlebar) {
        if (existing) existing.remove();
        return;
      }

      const titlebar = document.querySelector('[data-titlebar="true"]');
      if (!titlebar) return;
      const mainArea = titlebar.firstElementChild;
      if (!mainArea || mainArea.children.length < 2) return;

      const librarySlot = mainArea.children[1];
      const hasLibraryControls = Array.from(librarySlot.children).some((el) => el.id !== TITLEBAR_ENTRY_ID);

      if (hasLibraryControls) {
        ensureStyle();
        if (!existing) {
          librarySlot.appendChild(createTitlebarEntry(titlebar, librarySlot));
        } else if (existing.parentElement !== librarySlot) {
          librarySlot.appendChild(existing);
        }
      } else if (existing) {
        existing.remove();
      }
    };

    // ─── 插件设置弹窗：精准定位配置项列表容器并原地复刻整条原生设置行 ───
    const CONFIG_ROW_TITLES = [
      '库存页面显示「随机开坑」入口',
      '可选全局快捷键'
    ];

    const hitsConfigTitle = (text) => {
      let count = 0;
      for (const t of CONFIG_ROW_TITLES) {
        if (text.includes(t)) count += 1;
      }
      return count;
    };

    const isOurSettingsDialog = (dialog) => {
      const txt = dialog.textContent || '';
      if (!txt.includes('随机开坑') && !txt.includes('VN Roulette')) return false;
      return hitsConfigTitle(txt) >= 1;
    };

    const findPluginSettingsRows = () => {
      const dialogs = Array.from(document.querySelectorAll('[role="dialog"]'));
      for (const dialog of dialogs) {
        if (!isOurSettingsDialog(dialog)) continue;

        // 从任意标签（div / label / h3 / p / span）中找到精确匹配配置项标题的叶子节点
        const allEls = Array.from(dialog.querySelectorAll('*'));
        const anchorLeaves = allEls.filter((node) => {
          if (node.children.length > 0) return false;
          if (node.closest('#' + SETTINGS_ENTRY_ID)) return false;
          const txt = (node.textContent || '').trim();
          return CONFIG_ROW_TITLES.includes(txt);
        });
        if (!anchorLeaves.length) continue;

        // 沿叶子节点向上爬，找到最靠近底层的 rows 容器（其直接子元素各自对应一条配置项）
        for (const leaf of anchorLeaves) {
          let rowCandidate = leaf.parentElement;
          while (rowCandidate && rowCandidate !== dialog) {
            const parent = rowCandidate.parentElement;
            if (!parent || parent === dialog) break;
            const siblings = Array.from(parent.children).filter((ch) => ch.id !== SETTINGS_ENTRY_ID);
            const matchedRows = siblings.filter((ch) => hitsConfigTitle(ch.textContent || '') === 1);
            if (matchedRows.length >= 2) {
              // 优先克隆带按钮结构（可选全局快捷键）的干净行
              const sampleRow = matchedRows[matchedRows.length - 1] || rowCandidate;
              return { dialog, rows: parent, sampleRow };
            }
            rowCandidate = parent;
          }
        }
      }
      return null;
    };

    const isStaticFlowButton = (btn) => {
      try {
        const cs = getComputedStyle(btn);
        if (cs.position === 'absolute' || cs.position === 'fixed') return false;
        const rect = btn.getBoundingClientRect();
        return rect.width >= 36 && rect.height >= 24 && rect.height <= 48;
      } catch {
        return false;
      }
    };

    const findDialogButtonSample = (dialog) => {
      const btns = Array.from(dialog.querySelectorAll('button')).filter((btn) => {
        if (btn.closest('#' + SETTINGS_ENTRY_ID)) return false;
        if (!isStaticFlowButton(btn)) return false;
        const txt = (btn.textContent || '').trim();
        // 只匹配底部操作栏的「取消 / Cancel」（排除右上角绝对定位的关闭 × 按钮）
        return /^(取消|Cancel)$/i.test(txt);
      });
      if (btns.length) return btns[0];

      // 次优：匹配对话框内任意非主色的普通流按钮（如「未设置」热键按钮）
      const fallbackBtns = Array.from(dialog.querySelectorAll('button')).filter((btn) => {
        if (btn.closest('#' + SETTINGS_ENTRY_ID)) return false;
        if (!isStaticFlowButton(btn)) return false;
        const txt = (btn.textContent || '').trim();
        return txt.length > 0 && !/^(保存|应用|Save|Apply|关闭|Close)$/i.test(txt);
      });
      return fallbackBtns[0] || null;
    };

    const syncSettingsEntry = () => {
      const match = findPluginSettingsRows();
      if (!match) return;
      const { dialog, rows, sampleRow } = match;
      const existing = document.getElementById(SETTINGS_ENTRY_ID);
      if (existing && existing.parentElement === rows) return;
      if (existing) existing.remove();

      ensureStyle();

      const btnSample = findDialogButtonSample(dialog);
      const createActionBtn = () => {
        const btn = btnSample ? btnSample.cloneNode(false) : document.createElement('button');
        if (!btnSample) {
          btn.className = 'vn-roulette-settings-btn-fallback';
        } else {
          btn.removeAttribute('id');
          btn.style.position = 'static';
        }
        btn.type = 'button';
        btn.textContent = SETTINGS_BTN_TEXT;
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          invokeOpen();
        });
        return btn;
      };

      if (sampleRow) {
        const bar = sampleRow.cloneNode(true);
        bar.id = SETTINGS_ENTRY_ID;

        // 1. 原地替换标题叶子节点和紧邻的说明节点
        const leaves = Array.from(bar.querySelectorAll('*')).filter((el) => el.children.length === 0);
        let titleNode = leaves.find((el) => CONFIG_ROW_TITLES.includes((el.textContent || '').trim()));
        if (titleNode) {
          const origTitle = (titleNode.textContent || '').trim();
          titleNode.textContent = '立即打开「随机开坑」';
          // 在标题的父级内寻找说明文字节点（非空且不是标题本身）
          const textContainer = titleNode.parentElement;
          if (textContainer) {
            const descNode = Array.from(textContainer.children).find((ch) => ch !== titleNode && (ch.textContent || '').trim().length > 0);
            if (descNode) {
              descNode.textContent = '点击按钮直接唤起随机开坑界面';
            }
          }
          // 清理可能残留的 label for 属性，避免误触其他行控件
          if (titleNode.tagName === 'LABEL') titleNode.removeAttribute('for');
          void origTitle;
        }

        // 2. 原地替换交互控件（switch / button / input）为原生次级按钮
        const control = bar.querySelector('button, [role="switch"], input, select');
        const actionBtn = createActionBtn();
        if (control && control.parentElement) {
          control.parentElement.replaceChild(actionBtn, control);
        } else {
          bar.appendChild(actionBtn);
        }

        rows.appendChild(bar);
        return;
      }

      // 兜底分支（仅当完全找不到 sampleRow 时使用）
      const bar = document.createElement('div');
      bar.id = SETTINGS_ENTRY_ID;
      bar.className = 'vn-roulette-settings-fallback';
      const left = document.createElement('div');
      const titleEl = document.createElement('div');
      titleEl.textContent = '立即打开「随机开坑」';
      const descEl = document.createElement('div');
      descEl.textContent = '点击按钮直接唤起随机开坑界面';
      left.appendChild(titleEl);
      left.appendChild(descEl);
      const actions = document.createElement('div');
      actions.className = 'vn-roulette-settings-actions';
      actions.appendChild(createActionBtn());
      bar.appendChild(left);
      bar.appendChild(actions);
      rows.appendChild(bar);
    };

    let scheduled = false;
    const syncAll = () => {
      try { syncTitlebar(); } catch {}
      try { syncSettingsEntry(); } catch {}
    };

    const scheduleSync = () => {
      if (scheduled) return;
      scheduled = true;
      window.setTimeout(() => {
        scheduled = false;
        syncAll();
      }, 16);
    };

    const isOurs = (node) => {
      let cur = node;
      while (cur && cur !== document.body) {
        if (cur.id === TITLEBAR_ENTRY_ID || cur.id === SETTINGS_ENTRY_ID || cur.id === 'vn-roulette-overlay-host') {
          return true;
        }
        cur = cur.parentNode;
      }
      return false;
    };

    const observer = new MutationObserver((records) => {
      for (let i = 0; i < records.length; i++) {
        if (!isOurs(records[i].target)) {
          scheduleSync();
          return;
        }
      }
    });

    if (document.body) {
      observer.observe(document.body, {
        childList: true,
        subtree: true
      });
    }

    const timer = window.setInterval(scheduleSync, 1500);

    window.__vnRouletteHostSync = syncAll;
    window.__vnRouletteHostTeardown = () => {
      try { observer.disconnect(); } catch {}
      window.clearInterval(timer);
      const t = document.getElementById(TITLEBAR_ENTRY_ID);
      if (t) t.remove();
      const s = document.getElementById(SETTINGS_ENTRY_ID);
      if (s) s.remove();
      const st = document.getElementById(STYLE_ID);
      if (st) st.remove();
      delete window.__vnRouletteHostHostInstalled;
      delete window.__vnRouletteHostSync;
      delete window.__vnRouletteHostTeardown;
      delete window.__vnRouletteShowTitlebar;
    };

    syncAll();
    return 'installed';
  })();`
}

function buildUnmountHostUiScript() {
  return `(() => {
    if (typeof window.__vnRouletteHostTeardown === 'function') {
      window.__vnRouletteHostTeardown();
      return 'teardown';
    }
    const ids = [${JSON.stringify(TITLEBAR_ENTRY_ID)}, ${JSON.stringify(SETTINGS_ENTRY_ID)}, ${JSON.stringify(HOST_STYLE_ID)}];
    for (const id of ids) {
      const el = document.getElementById(id);
      if (el) el.remove();
    }
    return 'unmounted';
  })();`
}

/**
 * 构造采集 Vnite 主窗口当前主题快照的脚本：
 * 自动兼容 Tailwind v3 裸 HSL 变量与 Tailwind v4 完整 oklch/rgb/hex 变量，
 * 输出浏览器解析后的标准 rgb()/rgba() 颜色、字体族、根字号及亮暗标记。
 */
function buildCollectHostThemeScript() {
  return `(() => {
    const html = document.documentElement;
    const body = document.body;
    const root = document.querySelector('#root') || document.querySelector('#app') || body;

    const rootStyle = getComputedStyle(root);
    const bodyStyle = getComputedStyle(body);
    const htmlStyle = getComputedStyle(html);

    let isDark = true;
    if (html.classList.contains('dark')) {
      isDark = true;
    } else if (html.classList.contains('light')) {
      isDark = false;
    } else {
      const m = (bodyStyle.color || '').match(/(\\d+)\\D+(\\d+)\\D+(\\d+)/);
      if (m) {
        isDark = (Number(m[1]) + Number(m[2]) + Number(m[3])) / 3 > 140;
      }
    }

    const resolveVarColor = (varName, fallback) => {
      try {
        const raw = htmlStyle.getPropertyValue(varName).trim() || bodyStyle.getPropertyValue(varName).trim();
        if (!raw) return fallback;
        const probe = document.createElement('span');
        probe.style.position = 'fixed';
        probe.style.visibility = 'hidden';
        probe.style.pointerEvents = 'none';
        if (raw.includes('(') || raw.startsWith('#')) {
          probe.style.color = raw;
        } else {
          probe.style.color = 'hsl(' + raw + ')';
        }
        body.appendChild(probe);
        const computed = getComputedStyle(probe).color;
        probe.remove();
        return computed || fallback;
      } catch {
        return fallback;
      }
    };

    const rgbToHex = (colorStr, fallbackHex) => {
      const m = String(colorStr || '').match(/(\\d+)\\D+(\\d+)\\D+(\\d+)/);
      if (!m) return fallbackHex;
      const toHex = (n) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0');
      return '#' + toHex(m[1]) + toHex(m[2]) + toHex(m[3]);
    };

    const defaultBg = isDark ? 'rgb(20, 22, 28)' : 'rgb(248, 250, 252)';
    const defaultFg = isDark ? 'rgb(235, 238, 245)' : 'rgb(24, 28, 36)';
    const defaultCard = isDark ? 'rgb(28, 31, 40)' : 'rgb(255, 255, 255)';
    const defaultMuted = isDark ? 'rgb(38, 42, 54)' : 'rgb(241, 245, 249)';
    const defaultMutedFg = isDark ? 'rgb(154, 163, 180)' : 'rgb(100, 116, 139)';
    const defaultBorder = isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(15, 23, 42, 0.12)';
    const defaultPrimary = isDark ? 'rgb(122, 146, 230)' : 'rgb(76, 98, 217)';
    const defaultPrimaryFg = 'rgb(255, 255, 255)';
    const defaultDanger = isDark ? 'rgb(226, 109, 120)' : 'rgb(220, 38, 38)';

    const background = resolveVarColor('--background', bodyStyle.backgroundColor && bodyStyle.backgroundColor !== 'rgba(0, 0, 0, 0)' ? bodyStyle.backgroundColor : defaultBg);
    const foreground = resolveVarColor('--foreground', bodyStyle.color || defaultFg);
    const card = resolveVarColor('--card', defaultCard);
    const muted = resolveVarColor('--muted', defaultMuted);
    const mutedForeground = resolveVarColor('--muted-foreground', defaultMutedFg);
    const border = resolveVarColor('--border', defaultBorder);
    const primary = resolveVarColor('--primary', defaultPrimary);
    const primaryForeground = resolveVarColor('--primary-foreground', defaultPrimaryFg);
    const accent = resolveVarColor('--accent', muted);
    const destructive = resolveVarColor('--destructive', defaultDanger);

    const fontSize = Math.max(13, Math.min(20, parseFloat(rootStyle.fontSize) || parseFloat(bodyStyle.fontSize) || 14));
    const fontFamily = rootStyle.fontFamily || bodyStyle.fontFamily || '"Segoe UI", "Microsoft YaHei UI", system-ui, sans-serif';

    return {
      isDark,
      fontFamily,
      fontSize,
      bgHex: rgbToHex(background, isDark ? '#14161c' : '#f8fafc'),
      colors: {
        background,
        foreground,
        card,
        muted,
        mutedForeground,
        border,
        primary,
        primaryForeground,
        accent,
        destructive
      }
    };
  })();`
}

module.exports = {
  TITLEBAR_ENTRY_ID,
  SETTINGS_ENTRY_ID,
  HOST_STYLE_ID,
  buildMountHostUiScript,
  buildUnmountHostUiScript,
  buildCollectHostThemeScript
}
