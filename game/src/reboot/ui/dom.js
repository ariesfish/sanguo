// Shared DOM helpers, localized entity resolvers, focus/modal manager, and toast host.
// Pure DOM utility: zero Three.js, zero WebGL, zero CJK literals, zero innerHTML.
import { t, has } from '../../core/i18n.js';
import { NONE } from '../../core/reboot/ruleset.js';
import { OFFICE_RANKS } from '../../core/reboot/office.js';

const REBOOT_CSS_HREF = 'src/reboot/reboot.css';

export function clearNode(node) {
  if (!node) return;
  if (typeof node.replaceChildren === 'function') {
    node.replaceChildren();
    return;
  }
  while (node.firstChild) node.removeChild(node.firstChild);
}

export function h(doc, tag, attrs = {}, ...kids) {
  const node = doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') {
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (k === 'class') {
      node.className = v;
    } else if (k === 'style' && typeof v === 'object') {
      if (node.style) Object.assign(node.style, v);
    } else if (k === 'disabled' || k === 'checked' || k === 'selected') {
      node[k] = Boolean(v);
      if (v) node.setAttribute(k, '');
    } else if (k === 'value') {
      node.value = String(v);
      node.setAttribute('value', String(v));
    } else {
      node.setAttribute(k, v === true ? '' : String(v));
    }
  }
  for (const child of kids.flat(Infinity)) {
    if (child == null || child === false) continue;
    if (typeof child === 'string' || typeof child === 'number') {
      node.appendChild(doc.createTextNode(String(child)));
    } else {
      node.appendChild(child);
    }
  }
  return node;
}

export function ensureRebootCss(doc) {
  if (!doc?.head) return;
  const existing = doc.head.querySelector?.(`link[href="${REBOOT_CSS_HREF}"]`)
    ?? (Array.isArray(doc.head.children)
      ? doc.head.children.find((n) => String(n.tagName ?? '').toLowerCase() === 'link' && n.getAttribute?.('href') === REBOOT_CSS_HREF)
      : null);
  if (existing) return;
  const link = doc.createElement('link');
  link.setAttribute('rel', 'stylesheet');
  link.setAttribute('href', REBOOT_CSS_HREF);
  doc.head.appendChild(link);
}

export function formatNum(n) {
  const num = Number(n ?? 0);
  if (!Number.isFinite(num)) return '0';
  return Math.round(num).toLocaleString('en-US');
}

export function formatSigned(n) {
  const v = Math.round(Number(n ?? 0));
  return v > 0 ? `+${v}` : String(v);
}

export function playerFactionIdOf(g) {
  if (Number.isInteger(g?.playerFactionId)) return g.playerFactionId;
  if (Number.isInteger(g?.player)) return g.player;
  return NONE;
}

export function getFactionById(g, id) {
  if (id == null || id === NONE) return null;
  return (g?.factions ?? []).find((f) => f && f.id === id) ?? null;
}

export function getPlayerFaction(g) {
  return getFactionById(g, playerFactionIdOf(g));
}

export function getCityById(g, id) {
  if (id == null || id === NONE) return null;
  return (g?.cities ?? []).find((c) => c && (c.id === id || c.key === id)) ?? null;
}

export function getOfficerById(g, id) {
  if (id == null || id === NONE) return null;
  return (g?.officers ?? []).find((o) => o && (o.id === id || o.key === id)) ?? null;
}

export function getProvinceById(g, id) {
  if (id == null || id === NONE) return null;
  return (g?.provinces ?? []).find((p) => p && (p.id === id || p.key === id)) ?? null;
}

export function isFullRebootCampaign(g) {
  return Boolean(g && Array.isArray(g.officers) && g.officers.length > 0 && g.artifacts && typeof g.artifacts === 'object');
}

export function cityName(cityOrKey) {
  const key = typeof cityOrKey === 'string' ? cityOrKey : cityOrKey?.key;
  if (!key) return '-';
  if (has(`reboot_cities.${key}`)) return t(`reboot_cities.${key}`);
  if (has(`city.${key}`)) return t(`city.${key}`);
  return key;
}

export function provinceName(provOrKey) {
  const key = typeof provOrKey === 'string' ? provOrKey : provOrKey?.key;
  if (!key) return '-';
  if (has(`reboot_provinces.${key}`)) return t(`reboot_provinces.${key}`);
  return key;
}

export function factionName(factionOrKey) {
  if (!factionOrKey) return t('reboot_map2d.unowned');
  if (typeof factionOrKey === 'object' && factionOrKey.name) return factionOrKey.name;
  const key = typeof factionOrKey === 'string' ? factionOrKey : factionOrKey?.key;
  if (!key) return t('reboot_map2d.unowned');
  if (has(`reboot_factions.${key}`)) return t(`reboot_factions.${key}`);
  if (has(`faction.${key}`)) return t(`faction.${key}`);
  if (has(`officer.${key}`)) return t(`officer.${key}`);
  return key;
}

export function officerName(officerOrKey) {
  const key = typeof officerOrKey === 'string' ? officerOrKey : officerOrKey?.key;
  if (!key) return '-';
  if (has(`reboot_officers.${key}`)) return t(`reboot_officers.${key}`);
  if (has(`officer.${key}`)) return t(`officer.${key}`);
  return key;
}

export function itemName(itemOrKey) {
  const key = typeof itemOrKey === 'string' ? itemOrKey : itemOrKey?.key;
  if (!key) return '-';
  if (has(`reboot_items.${key}`)) return t(`reboot_items.${key}`);
  return key;
}

export function itemEffectName(effectKey) {
  const key = effectKey || 'none';
  if (has(`reboot_item_effects.${key}`)) return t(`reboot_item_effects.${key}`);
  return key;
}

export function officeName(rank) {
  const def = OFFICE_RANKS[Math.max(0, Math.min(9, Math.round(Number(rank ?? 0))))];
  const rKey = def?.rankKey ?? 'none';
  if (has(`reboot_offices.${rKey}`)) return t(`reboot_offices.${rKey}`);
  return rKey;
}

export function relationName(relType) {
  if (!relType) return '-';
  if (has(`reboot_relations.${relType}`)) return t(`reboot_relations.${relType}`);
  return relType;
}

export function healthLabel(health) {
  const k = `reboot_officer.health_${health || 'healthy'}`;
  return has(k) ? t(k) : (health || 'healthy');
}

export function statLabel(metaOrKey) {
  const key = typeof metaOrKey === 'string' ? metaOrKey : metaOrKey?.key;
  const k = typeof metaOrKey === 'object' && metaOrKey?.labelKey ? metaOrKey.labelKey : `reboot_officer.stat_${key}`;
  return has(k) ? t(k) : key;
}

export function statAbbr(metaOrKey) {
  const key = typeof metaOrKey === 'string' ? metaOrKey : metaOrKey?.key;
  const k = typeof metaOrKey === 'object' && metaOrKey?.abbrKey ? metaOrKey.abbrKey : `reboot_officer.stat_${key}_abbr`;
  return has(k) ? t(k) : key;
}

export function healthToneClass(health) {
  if (health === 'heavy_wound' || health === 'severe_ill') return 'is-bad';
  if (health === 'light_wound' || health === 'minor_ill') return 'is-warn';
  return 'is-good';
}

// Painted art for every officer: data/reboot/officers.json portraitKey "portrait_N" names assets/ai/portraits/N.webp
// (the whole gongbi figure) and assets/ai/faces/N-calm.webp (the bust). A live campaign's officers drop the key, so the
// workspace registers the data table once (registerOfficerPortraits).
const portraitIdByKey = new Map();

export function registerOfficerPortraits(officers) {
  for (const o of officers ?? []) {
    const m = /^portrait_(\d+)$/.exec(String(o?.portraitKey ?? ''));
    if (o?.key && m) portraitIdByKey.set(o.key, Number(m[1]));
  }
}

export function officerPortraitId(officer) {
  const m = /^portrait_(\d+)$/.exec(String(officer?.portraitKey ?? ''));
  if (m) return Number(m[1]);
  if (officer?.key && portraitIdByKey.has(officer.key)) return portraitIdByKey.get(officer.key);
  if (Number.isInteger(officer?.legacyId)) return officer.legacyId;
  return null;
}

export function officerPortraitUrl(officer, kind = 'face') {
  const id = officerPortraitId(officer);
  if (id == null) return null;
  return kind === 'portrait' ? `assets/ai/portraits/${id}.webp` : `assets/ai/faces/${id}-calm.webp`;
}

export function officerAvatar(doc, g, officer, { variant = 'face', size = 'md' } = {}) {
  const label = officerName(officer);
  const glyph = [...label.trim()][0] ?? '?';
  const fac = getFactionById(g, officer?.faction);
  const bg = fac?.color ?? '#4e473c';
  const cls = `rb-avatar${variant === 'portrait' ? ' is-portrait' : ''}${size !== 'md' ? ` is-${size}` : ''}`;
  const box = h(doc, 'span', {
    class: cls,
    style: { background: `radial-gradient(circle at 35% 30%, ${bg}, #1a120c 92%)` },
    'aria-hidden': 'true',
  }, h(doc, 'span', { class: 'rb-avatar-glyph' }, glyph));
  const src = officerPortraitUrl(officer, variant === 'portrait' ? 'portrait' : 'face');
  if (src) {
    const img = h(doc, 'img', { class: 'rb-avatar-img', src, alt: '', decoding: 'async' });
    // A missing picture leaves the initial in the owner's colour, never a broken-image box.
    img.addEventListener?.('error', () => { img.parentNode?.removeChild?.(img); });
    box.appendChild(img);
  }
  return box;
}

export function formatCoreError(res) {
  const code = res?.code ?? 'unknown';
  const k = `reboot_ui.err_${code}`;
  if (has(k)) {
    return t(k, {
      req: res?.required ?? res?.requiredFormalCities ?? 0,
      avail: res?.available ?? 0,
      code,
    });
  }
  return t('reboot_ui.err_default', { code });
}

export function createToastHost(doc, mountRoot) {
  const host = h(doc, 'div', { class: 'rb-toast-host', 'aria-live': 'polite' });
  mountRoot.appendChild(host);
  const timers = new Set();

  function show(message, { isError = false, duration = 2600 } = {}) {
    for (const oldId of timers) clearTimeout(oldId);
    timers.clear();
    clearNode(host);

    const toast = h(doc, 'div', {
      class: `rb-toast${isError ? ' is-err' : ''}`,
      'data-toast': isError ? 'error' : 'info',
    }, message);
    host.appendChild(toast);
    const id = setTimeout(() => {
      timers.delete(id);
      if (toast.parentNode) toast.parentNode.removeChild(toast);
    }, duration);
    timers.add(id);
    return toast;
  }

  function destroy() {
    for (const id of timers) clearTimeout(id);
    timers.clear();
    if (host.parentNode) host.parentNode.removeChild(host);
  }

  return { show, destroy };
}

export function createModalManager(doc, mountRoot, win = globalThis.window ?? globalThis) {
  const stack = [];

  function onKeyDown(ev) {
    if (!stack.length) return;
    if (ev.key === 'Escape') {
      ev.preventDefault?.();
      ev.stopPropagation?.();
      closeTop();
      return;
    }
    if (ev.key === 'Tab' && !ev.metaKey && !ev.ctrlKey && !ev.altKey) {
      const top = stack[stack.length - 1];
      if (!top?.modal) return;
      const raw = top.modal.querySelectorAll?.(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ) ?? [];
      const focusable = [...raw].filter((el) => el && (el.offsetParent !== null || el === doc?.activeElement));
      if (!focusable.length) {
        ev.preventDefault?.();
        top.modal.focus?.();
        return;
      }
      const active = doc?.activeElement ?? null;
      if (!active || !top.modal.contains?.(active)) {
        ev.preventDefault?.();
        (ev.shiftKey ? focusable[focusable.length - 1] : focusable[0]).focus?.();
      } else if (ev.shiftKey && active === focusable[0]) {
        ev.preventDefault?.();
        focusable[focusable.length - 1].focus?.();
      } else if (!ev.shiftKey && active === focusable[focusable.length - 1]) {
        ev.preventDefault?.();
        focusable[0].focus?.();
      }
    }
  }

  win?.addEventListener?.('keydown', onKeyDown, true);

  function renderEntry(entry) {
    clearNode(entry.modal);
    const prevFocus = entry.prevFocus;
    const content = entry.build({
      close: () => closeEntry(entry),
      rerender: () => renderEntry(entry),
      setTab: (nextTab) => {
        entry.activeTab = nextTab;
        renderEntry(entry);
      },
      activeTab: entry.activeTab,
    });

    const head = h(doc, 'header', { class: 'rb-modal-head' },
      h(doc, 'div', {},
        content.hero ?? h(doc, 'h2', { class: 'rb-modal-title' }, content.title ?? ''),
        content.subtitle ? h(doc, 'div', { class: 'rb-modal-sub' }, content.subtitle) : null,
      ),
      h(doc, 'button', {
        class: 'rb-btn is-sm',
        type: 'button',
        'data-modal-close': 'true',
        onclick: () => closeEntry(entry),
      }, t('reboot_ui.action_close')),
    );

    entry.modal.appendChild(head);

    if (Array.isArray(content.tabs) && content.tabs.length) {
      const tabsEl = h(doc, 'div', { class: 'rb-tabs', role: 'tablist' },
        ...content.tabs.map((tb) => h(doc, 'button', {
          class: `rb-tab${entry.activeTab === tb.id ? ' is-active' : ''}`,
          type: 'button',
          role: 'tab',
          'aria-selected': String(entry.activeTab === tb.id),
          'data-modal-tab': tb.id,
          onclick: () => {
            entry.activeTab = tb.id;
            renderEntry(entry);
          },
        }, tb.label)),
      );
      entry.modal.appendChild(tabsEl);
    }

    const body = h(doc, 'div', { class: 'rb-modal-body' }, ...(Array.isArray(content.body) ? content.body : [content.body]));
    entry.modal.appendChild(body);

    if (Array.isArray(content.footer) && content.footer.length) {
      entry.modal.appendChild(h(doc, 'footer', { class: 'rb-modal-foot' }, ...content.footer));
    }

    entry.prevFocus = prevFocus;
  }

  function closeEntry(entry) {
    const idx = stack.indexOf(entry);
    if (idx < 0) return;
    stack.splice(idx, 1);
    if (entry.backdrop.parentNode) entry.backdrop.parentNode.removeChild(entry.backdrop);
    entry.onClose?.();
    if (entry.prevFocus && typeof entry.prevFocus.focus === 'function') {
      try { entry.prevFocus.focus(); } catch {}
    } else if (stack.length) {
      try { stack[stack.length - 1].modal?.focus?.(); } catch {}
    }
  }

  function closeTop() {
    if (!stack.length) return;
    closeEntry(stack[stack.length - 1]);
  }

  function closeAll() {
    while (stack.length) closeTop();
  }

  function refreshAll() {
    for (const entry of [...stack]) {
      if (entry.backdrop.parentNode) renderEntry(entry);
    }
  }

  function open({
    id = 'modal',
    narrow = false,
    isPreview = false,
    initialTab = null,
    build,
    onClose = null,
  }) {
    const backdrop = h(doc, 'div', {
      class: `rb-modal-backdrop${isPreview ? ' is-preview-layer rb-preview-dialog' : ''}`,
      'data-modal-id': id,
      onclick: (ev) => {
        if (ev.target === backdrop) closeEntry(entry);
      },
    });
    const modal = h(doc, 'section', {
      class: `rb-surface rb-modal${narrow ? ' is-narrow' : ''}`,
      role: 'dialog',
      'aria-modal': 'true',
      tabindex: '-1',
    });
    backdrop.appendChild(modal);

    const entry = {
      id,
      backdrop,
      modal,
      activeTab: initialTab,
      build,
      onClose,
      prevFocus: doc?.activeElement ?? null,
    };

    stack.push(entry);
    mountRoot.appendChild(backdrop);
    renderEntry(entry);
    try { entry.modal.focus?.(); } catch {}

    return {
      close: () => closeEntry(entry),
      rerender: () => renderEntry(entry),
      setTab: (nextTab) => {
        entry.activeTab = nextTab;
        renderEntry(entry);
      },
    };
  }

  function destroy() {
    closeAll();
    win?.removeEventListener?.('keydown', onKeyDown, true);
  }

  return {
    open,
    closeTop,
    closeAll,
    refreshAll,
    destroy,
    get size() { return stack.length; },
  };
}
