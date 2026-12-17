// Universal transparent previewCheck odds card used across Diplomacy, Recruit, and battle actions.
import { t } from '../../core/i18n.js';
import { h, formatSigned } from './dom.js';

export function renderPreviewCheckCard(doc, {
  preview = null,
  errorText = null,
  title = null,
  atkMain = null,
  atkSub = null,
  defMain = null,
  defSub = null,
  modifiers = null,
  priorUses = null,
  costLabel = null,
  extraNode = null,
  confirmLabel = null,
  cancelLabel = null,
  onConfirm = null,
  onCancel = null,
  bare = false,
} = {}) {
  const wrap = (children) => (bare
    ? h(doc, 'div', { style: { display: 'grid', gap: '8px' } }, ...children)
    : h(doc, 'div', { class: 'rb-preview-card', 'data-preview-check-card': 'true' }, ...children));

  if (!preview || errorText) {
    return wrap([
      !bare && title ? h(doc, 'div', { class: 'rb-card-head' }, title) : null,
      !bare ? (extraNode ?? null) : null,
      h(doc, 'div', { class: 'rb-note' }, errorText ?? t('reboot_ui.diplo_no_targets')),
      onCancel ? h(doc, 'div', { class: 'rb-row-wrap' },
        h(doc, 'button', { class: 'rb-btn is-sm', type: 'button', onclick: onCancel }, cancelLabel ?? t('reboot_ui.action_cancel')),
      ) : null,
    ]);
  }

  const p = Math.round(Number(preview.p ?? 50));
  const tier = p >= 70 ? 'is-high' : p >= 40 ? 'is-mid' : 'is-low';
  const params = preview.params ?? {};
  const am = atkMain ?? params.atkMain ?? 0;
  const as = atkSub ?? params.atkSub ?? 0;
  const dm = defMain ?? params.defMain ?? 0;
  const ds = defSub ?? params.defSub ?? 0;
  const uses = priorUses ?? params.priorUses ?? preview.priorUses ?? 0;
  const repeatPen = Number(preview.breakdown?.repeatMod ?? preview.repeatPenalty ?? 0);
  const critPct = preview.critRate ?? preview.critPct ?? 0;
  const fumblePct = preview.fumbleRate ?? preview.fumblePct ?? 0;

  const modPills = [];
  const mods = modifiers ?? preview.modifiers ?? {};
  if (mods.cityDeltaMod) modPills.push(t('reboot_ui.preview_mod_city', { n: formatSigned(mods.cityDeltaMod) }));
  if (mods.relationMod) modPills.push(t('reboot_ui.preview_mod_rel', { n: formatSigned(mods.relationMod) }));
  if (mods.giftMod) modPills.push(t('reboot_ui.preview_mod_gift', { n: mods.giftMod }));
  if (mods.itemBonus) modPills.push(t('reboot_ui.preview_mod_item', { n: mods.itemBonus }));
  if (mods.factionAuraBonus) modPills.push(t('reboot_ui.preview_mod_aura', { n: mods.factionAuraBonus }));
  if (mods.breachPenalty) modPills.push(t('reboot_ui.preview_mod_breach', { n: mods.breachPenalty }));
  if (mods.targetRulerRelMod) modPills.push(t('reboot_ui.preview_mod_ruler_rel', { n: formatSigned(mods.targetRulerRelMod) }));

  return wrap([
    !bare ? h(doc, 'div', { class: 'rb-card-head' },
      h(doc, 'span', {}, title ?? t('reboot_ui.preview_title')),
      costLabel ? h(doc, 'span', { class: 'rb-pill is-gold' }, costLabel) : null,
    ) : null,
    !bare ? (extraNode ?? null) : null,
    h(doc, 'div', { class: 'rb-prob-head' },
      h(doc, 'div', {},
        h(doc, 'div', { class: 'rb-dim-label' }, t('reboot_ui.preview_hit_prob')),
        h(doc, 'div', { class: `rb-prob-big ${tier}`, 'data-preview-prob': 'true' }, `${p}%`),
      ),
      h(doc, 'div', { class: 'rb-row-wrap' },
        h(doc, 'span', { class: 'rb-pill is-good', 'data-preview-crit': String(critPct) }, t('reboot_ui.preview_crit', { pct: critPct })),
        h(doc, 'span', { class: 'rb-pill is-warn', 'data-preview-fumble': String(fumblePct) }, t('reboot_ui.preview_fumble', { pct: fumblePct })),
      ),
    ),
    h(doc, 'div', { class: 'rb-prob-bar' },
      h(doc, 'div', { class: `rb-prob-fill ${tier}`, style: { width: `${p}%` } }),
    ),
    h(doc, 'div', { class: 'rb-row-wrap' },
      h(doc, 'span', { class: 'rb-stat-chip' }, t('reboot_ui.preview_atk_vs_def', { am, as, dm, ds })),
      (repeatPen < 0 || uses > 0)
        ? h(doc, 'span', {
          class: 'rb-pill is-bad',
          'data-repeat-penalty': String(repeatPen),
        }, t('reboot_ui.preview_repeat_warn', { pen: repeatPen, uses }))
        : null,
      ...modPills.map((txt) => h(doc, 'span', { class: 'rb-pill' }, txt)),
    ),
    h(doc, 'div', { class: 'rb-row-wrap', style: { justifyContent: 'flex-end' } },
      onCancel ? h(doc, 'button', {
        class: 'rb-btn is-sm',
        type: 'button',
        'data-action': 'preview-cancel',
        onclick: onCancel,
      }, cancelLabel ?? t('reboot_ui.action_cancel')) : null,
      onConfirm ? h(doc, 'button', {
        class: 'rb-btn is-primary',
        type: 'button',
        'data-action': 'preview-confirm',
        onclick: onConfirm,
      }, confirmLabel ?? t('reboot_ui.action_apply')) : null,
    ),
  ]);
}
