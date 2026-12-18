// Officer Detail 4-Tab Modal: Stats (150-scale + 6 STAT_META), Equipment (dual-track + previewEquipDiff),
// Relations (5 bond types + synergies), and Growth & Status (5 XP tracks + age-free 100 HP health).
import { t, has } from '../../core/i18n.js';
import { clamp, NONE } from '../../core/reboot/ruleset.js';
import {
  STAT_META,
  XP_TRACKS,
  GROWTH_BUDGETS,
  MAX_HP,
  MAX_LEVEL,
  CLINIC_COST,
  MONTHLY_DOMESTIC_XP_CAP,
  REWARD_DIMINISHING_MULTIPLIERS,
  effStat,
  canDeploy,
  computeLoyaltyCap,
  computeCompositeLevel,
  levelXpThreshold,
  xpStepCost,
  healthCombatModifiers,
} from '../../core/reboot/officer.js';
import {
  troopCap,
  troopCapBreakdown,
} from '../../core/reboot/office.js';
import {
  ITEM_SLOTS,
  getOfficerEquippedItems,
  previewEquipDiff,
  listStandardShopItems,
} from '../../core/reboot/items.js';
import {
  REWARD_GOLD_COST,
  assignSoldiers,
  disbandSoldiers,
  healOfficerAtCityClinic,
  rewardCityOfficer,
  buyCityStandardItem,
  equipCityArtifact,
  unequipCityArtifact,
} from '../../core/reboot/domestic.js';
import {
  h,
  formatNum,
  formatSigned,
  playerFactionIdOf,
  getCityById,
  getFactionById,
  getOfficerById,
  cityName,
  factionName,
  officerName,
  itemName,
  itemEffectName,
  officeName,
  relationName,
  healthLabel,
  healthToneClass,
  statLabel,
  statAbbr,
  officerAvatar,
  formatCoreError,
} from './dom.js';
import { renderStatBarsList } from './stat_bar.js';

export function openOfficerDetailModal({
  doc,
  g: gArg,
  gRef = null,
  officerId,
  initialTab = 'stats',
  modals,
  toast,
  onMutate,
  onOpenOfficer,
}) {
  const curG = () => (typeof gRef === 'function' ? gRef() : gArg);
  let selectedPreviewItem = null; // { kind: 'artifact'|'standard', item }

  function openPartner(nextId) {
    if (typeof onOpenOfficer === 'function') {
      onOpenOfficer(nextId, 'stats');
    } else {
      openOfficerDetailModal({ doc, g: curG(), gRef, officerId: nextId, initialTab: 'stats', modals, toast, onMutate });
    }
  }

  return modals.open({
    id: `officer-${officerId}`,
    initialTab,
    build: ({ activeTab, rerender, setTab }) => {
      const g = curG();
      const officer = getOfficerById(g, officerId);
      if (!officer) {
        return { title: '-', body: h(doc, 'div', { class: 'rb-note' }, '-') };
      }

      const tab = activeTab || 'stats';
      const playerFac = playerFactionIdOf(g);
      const isPlayerOwned = officer.faction === playerFac && officer.status === 'serving';
      const city = getCityById(g, officer.city);
      const isPlayerStationed = isPlayerOwned && city && city.faction === playerFac;
      const fac = getFactionById(g, officer.faction);
      const deployOk = canDeploy(officer);
      const hp = Math.round(clamp(Number(officer.hp ?? MAX_HP), 0, MAX_HP));
      const health = officer.health ?? 'healthy';
      const hTone = healthToneClass(health);

      const hero = h(doc, 'div', { class: 'rb-officer-hero', 'data-officer-modal': String(officer.id), 'data-officer-key': officer.key },
        officerAvatar(doc, g, officer, { variant: 'portrait' }),
        h(doc, 'div', {},
          h(doc, 'h2', { class: 'rb-modal-title' }, officerName(officer)),
          h(doc, 'div', { class: 'rb-modal-sub' },
            h(doc, 'span', { class: 'rb-pill' },
              h(doc, 'span', { class: 'rb-dot', style: { background: fac?.color ?? '#7a7468' } }),
              h(doc, 'span', {}, fac ? factionName(fac) : t('reboot_map2d.unowned')),
            ),
            city ? h(doc, 'span', { class: 'rb-pill' }, cityName(city)) : null,
            h(doc, 'span', { class: 'rb-pill' }, officeName(officer.officeRank ?? 0)),
            h(doc, 'span', { class: `rb-pill ${deployOk ? 'is-good' : 'is-bad'}` },
              deployOk ? t('reboot_ui.deployable_yes') : t('reboot_ui.deployable_no'),
            ),
          ),
        ),
      );

      const tabs = [
        { id: 'stats', label: t('reboot_ui.officer_tab_stats') },
        { id: 'equipment', label: t('reboot_ui.officer_tab_equipment') },
        { id: 'relations', label: t('reboot_ui.officer_tab_relations') },
        { id: 'growth', label: t('reboot_ui.officer_tab_growth') },
      ];

      let body = [];

      if (tab === 'stats') {
        const capInfo = troopCapBreakdown(g, officer);
        const soldiers = Math.round(Number(officer.soldiers ?? 0));
        const troopPct = capInfo.cap > 0 ? clamp((soldiers / capInfo.cap) * 100, 0, 100) : 0;
        const loyInfo = computeLoyaltyCap(g, officer);
        const loyalty = Math.round(Number(officer.loyalty ?? 75));
        const loyPct = clamp((loyalty / 100) * 100, 0, 100);
        const rewardIdx = Math.min(Math.max(0, Math.floor(officer.rewardsThisMonth ?? 0)), REWARD_DIMINISHING_MULTIPLIERS.length - 1);
        const rewardEffPct = Math.round(REWARD_DIMINISHING_MULTIPLIERS[rewardIdx] * 100);
        const needsClinic = hp < MAX_HP || health !== 'healthy';

        const actSoldier = (delta, targetSoldiers = null) => {
          const res = targetSoldiers === 0
            ? disbandSoldiers(g, { cityId: city?.id, officerId: officer.id })
            : assignSoldiers(g, { cityId: city?.id, officerId: officer.id, delta, targetSoldiers });
          if (!res.ok) {
            toast.show(formatCoreError(res), { isError: true });
            return;
          }
          onMutate?.();
          rerender();
        };

        const doClinic = () => {
          const res = healOfficerAtCityClinic(g, { cityId: city?.id, officerId: officer.id });
          if (!res.ok) {
            toast.show(formatCoreError(res), { isError: true });
            return;
          }
          toast.show(t('reboot_ui.heal_ok', {
            name: officerName(officer),
            hp: res.hp,
            health: healthLabel(res.health),
          }));
          onMutate?.();
          rerender();
        };

        const doReward = () => {
          const res = rewardCityOfficer(g, { cityId: city?.id, officerId: officer.id });
          if (!res.ok) {
            toast.show(formatCoreError(res), { isError: true });
            return;
          }
          toast.show(t('reboot_ui.reward_ok', {
            name: officerName(officer),
            applied: res.applied,
            loyalty: res.loyalty,
          }));
          onMutate?.();
          rerender();
        };

        body = [
          renderStatBarsList(doc, g, officer),
          h(doc, 'div', { class: 'rb-grid-2' },
            h(doc, 'div', { class: 'rb-card' },
              h(doc, 'div', { class: 'rb-card-head' },
                h(doc, 'span', {}, t('reboot_ui.troops_section')),
                h(doc, 'span', { class: 'rb-pill is-gold' }, officeName(capInfo.rank)),
              ),
              h(doc, 'div', { class: 'rb-note' }, t('reboot_ui.troops_formula', {
                base: formatNum(capInfo.officeBase),
                ruler: formatNum(capInfo.rulerBonus),
                lead: capInfo.effLead,
                cap: formatNum(capInfo.cap),
              })),
              h(doc, 'div', { class: 'rb-form-row' },
                h(doc, 'span', {}, t('reboot_ui.troops_cur_cap', { cur: formatNum(soldiers), cap: formatNum(capInfo.cap) })),
                city ? h(doc, 'span', { class: 'rb-pill' }, `${t('reboot_map2d.stat_manpower')}: ${formatNum(city.manpower)}`) : null,
              ),
              h(doc, 'div', { class: 'rb-bar-meter' },
                h(doc, 'div', { class: 'rb-bar-fill', style: { width: `${troopPct.toFixed(1)}%` } }),
              ),
              isPlayerStationed ? h(doc, 'div', { class: 'rb-row-wrap' },
                h(doc, 'button', {
                  class: 'rb-btn is-sm',
                  type: 'button',
                  'data-action': 'assign-plus-1k',
                  disabled: soldiers >= capInfo.cap || (city?.manpower ?? 0) <= 0,
                  onclick: () => actSoldier(1000),
                }, t('reboot_ui.troops_plus_1k')),
                h(doc, 'button', {
                  class: 'rb-btn is-sm is-primary',
                  type: 'button',
                  'data-action': 'assign-fill',
                  disabled: soldiers >= capInfo.cap || (city?.manpower ?? 0) <= 0,
                  onclick: () => actSoldier(0, capInfo.cap),
                }, t('reboot_ui.troops_fill')),
                h(doc, 'button', {
                  class: 'rb-btn is-sm',
                  type: 'button',
                  'data-action': 'assign-minus-1k',
                  disabled: soldiers <= 0,
                  onclick: () => actSoldier(-1000),
                }, t('reboot_ui.troops_minus_1k')),
                h(doc, 'button', {
                  class: 'rb-btn is-sm',
                  type: 'button',
                  'data-action': 'disband-all',
                  disabled: soldiers <= 0,
                  onclick: () => actSoldier(0, 0),
                }, t('reboot_ui.troops_disband')),
              ) : null,
            ),
            h(doc, 'div', { class: 'rb-card' },
              h(doc, 'div', { class: 'rb-card-head' },
                h(doc, 'span', {}, t('reboot_ui.loyalty_section')),
                h(doc, 'span', { class: `rb-pill ${hTone}` }, `${healthLabel(health)} · ${t('reboot_ui.hp_label', { hp })}`),
              ),
              h(doc, 'div', { class: 'rb-bar-meter' },
                h(doc, 'div', { class: `rb-bar-fill ${hTone === 'is-bad' ? 'is-bad' : ''}`, style: { width: `${hp}%` } }),
              ),
              h(doc, 'div', { class: 'rb-form-row' },
                h(doc, 'span', {}, t('reboot_ui.loyalty_cur_cap', { cur: loyalty, cap: loyInfo.cap })),
                !loyInfo.isRuler ? h(doc, 'span', { class: 'rb-pill' }, t('reboot_ui.loyalty_reward_eff', { pct: rewardEffPct })) : null,
              ),
              h(doc, 'div', { class: 'rb-bar-meter' },
                h(doc, 'div', { class: 'rb-bar-fill is-gold', style: { width: `${loyPct.toFixed(1)}%` } }),
              ),
              !loyInfo.isRuler ? h(doc, 'div', { class: 'rb-row-wrap' },
                h(doc, 'span', { class: 'rb-pill' }, t('reboot_ui.loyalty_ruler', { n: loyInfo.rulerChaBonus })),
                h(doc, 'span', { class: 'rb-pill' }, t('reboot_ui.loyalty_office', { n: loyInfo.officeBonus })),
                h(doc, 'span', { class: 'rb-pill' }, t('reboot_ui.loyalty_merit', { n: loyInfo.meritBonus })),
                h(doc, 'span', { class: 'rb-pill' }, t('reboot_ui.loyalty_relation', { n: formatSigned(loyInfo.relationBonus) })),
              ) : null,
              isPlayerStationed ? h(doc, 'div', { class: 'rb-row-wrap' },
                !loyInfo.isRuler ? h(doc, 'button', {
                  class: 'rb-btn is-sm is-primary',
                  type: 'button',
                  'data-action': 'reward-officer',
                  disabled: loyalty >= loyInfo.cap || (city?.gold ?? 0) < REWARD_GOLD_COST,
                  onclick: doReward,
                }, t('reboot_ui.loyalty_reward_btn', { cost: REWARD_GOLD_COST })) : null,
                city?.facilities?.clinic ? h(doc, 'button', {
                  class: 'rb-btn is-sm',
                  type: 'button',
                  'data-action': 'clinic-heal',
                  disabled: !needsClinic || (city?.gold ?? 0) < CLINIC_COST,
                  onclick: doClinic,
                }, t('reboot_ui.heal_clinic_btn', { cost: CLINIC_COST })) : null,
              ) : null,
            ),
          ),
        ];
      } else if (tab === 'equipment') {
        const equipped = getOfficerEquippedItems(g, officer);
        const slotCards = ITEM_SLOTS.map((slot) => {
          const item = equipped[slot];
          const isArt = item?.system === 'artifact';
          const isStd = item?.system === 'standard';
          const statChips = item
            ? STAT_META
              .filter((m) => Number(item.stats?.[m.key] ?? 0) !== 0)
              .map((m) => h(doc, 'span', { class: 'rb-pill is-gold' }, `${statAbbr(m)} ${formatSigned(item.stats[m.key])}`))
            : [];

          return h(doc, 'div', {
            class: `rb-slot-card${isArt ? ' is-artifact' : isStd ? ' is-standard' : ''}`,
            'data-equip-slot': slot,
          },
          h(doc, 'div', { class: 'rb-form-row' },
            h(doc, 'strong', {}, t(`reboot_ui.equip_slot_${slot}`)),
            item
              ? h(doc, 'span', { class: `rb-pill ${isArt ? 'is-gold' : 'is-std'}` },
                isArt ? t('reboot_ui.equip_unsellable') : `${item.price ?? 0}g`)
              : h(doc, 'span', { class: 'rb-pill' }, t('reboot_ui.equip_empty')),
          ),
          item ? h(doc, 'div', { style: { fontWeight: '700' } }, itemName(item)) : null,
          statChips.length ? h(doc, 'div', { class: 'rb-row-wrap' }, ...statChips) : null,
          item && item.effect && item.effect !== 'none'
            ? h(doc, 'div', { class: 'rb-note' }, t('reboot_ui.equip_effect', { desc: itemEffectName(item.effect) }))
            : null,
          (isArt && isPlayerStationed)
            ? h(doc, 'button', {
              class: 'rb-btn is-sm',
              type: 'button',
              'data-unequip-slot': slot,
              onclick: () => {
                const res = unequipCityArtifact(g, { cityId: city.id, officerId: officer.id, slot });
                if (!res.ok) {
                  toast.show(formatCoreError(res), { isError: true });
                  return;
                }
                selectedPreviewItem = null;
                toast.show(t('reboot_ui.unequip_done'));
                onMutate?.();
                rerender();
              },
            }, t('reboot_ui.equip_unequip'))
            : null);
        });

        const diffNode = (() => {
          if (!selectedPreviewItem?.item) return null;
          const diff = previewEquipDiff(g, officer, selectedPreviewItem.item.id);
          if (!diff) return null;
          const capBefore = troopCap(g, officer);
          const capAfter = troopCap(g, officer, { effLeadOverride: diff.stats.lead.after });
          const capDelta = capAfter - capBefore;
          const isStd = selectedPreviewItem.kind === 'standard';

          return h(doc, 'div', { class: 'rb-card', 'data-equip-diff': 'true' },
            h(doc, 'div', { class: 'rb-card-head' },
              h(doc, 'span', {}, `${t('reboot_ui.equip_diff_title')} · ${itemName(selectedPreviewItem.item)}`),
              h(doc, 'button', {
                class: isStd ? 'rb-btn is-sm' : 'rb-btn is-sm is-primary',
                type: 'button',
                'data-action': 'confirm-equip',
                onclick: () => {
                  const res = isStd
                    ? buyCityStandardItem(g, { cityId: city.id, officerId: officer.id, itemId: selectedPreviewItem.item.id })
                    : equipCityArtifact(g, { cityId: city.id, officerId: officer.id, artifactId: selectedPreviewItem.item.id });
                  if (!res.ok) {
                    toast.show(formatCoreError(res), { isError: true });
                    return;
                  }
                  toast.show(t('reboot_ui.equip_done', { officer: officerName(officer), item: itemName(selectedPreviewItem.item) }));
                  selectedPreviewItem = null;
                  onMutate?.();
                  rerender();
                },
              }, isStd
                ? t('reboot_ui.equip_btn_buy', { price: selectedPreviewItem.item.price ?? 0 })
                : t('reboot_ui.equip_btn_confirm')),
            ),
            h(doc, 'div', { class: 'rb-diff-grid' },
              ...STAT_META.map((m) => {
                const st = diff.stats[m.key];
                const tone = st.delta > 0 ? 'is-good' : st.delta < 0 ? 'is-bad' : '';
                return h(doc, 'div', { class: 'rb-diff-cell', 'data-diff-stat': m.key },
                  h(doc, 'span', {}, statLabel(m)),
                  h(doc, 'span', { class: tone ? `rb-pill ${tone}` : '' }, `${st.before} -> ${st.after} (${formatSigned(st.delta)})`),
                );
              }),
            ),
            h(doc, 'div', { class: 'rb-form-row' },
              h(doc, 'span', { class: `rb-pill ${capDelta > 0 ? 'is-good' : capDelta < 0 ? 'is-warn' : ''}` },
                t('reboot_ui.equip_diff_troop_cap', {
                  before: formatNum(capBefore),
                  after: formatNum(capAfter),
                  delta: formatSigned(capDelta),
                })),
            ),
          );
        })();

        // Build candidate list (only actionable for player's stationed officers)
        const playerArtList = [];
        const shopItems = [];
        if (isPlayerStationed) {
          for (const rec of Object.values(g.artifacts ?? {})) {
            if (!rec || rec.holderType === 'hidden') continue;
            if (rec.holderType === 'city') {
              const vc = getCityById(g, rec.holderId);
              if (!vc || vc.faction !== playerFac) continue;
            } else if (rec.holderType === 'officer') {
              if (rec.holderId === officer.id) continue;
              const owner = getOfficerById(g, rec.holderId);
              if (!owner || owner.faction !== playerFac) continue;
            }
            const def = (g.itemCatalog ?? g.items ?? []).find((it) => it && it.id === rec.id);
            if (def) playerArtList.push({ rec, item: def });
          }
          playerArtList.sort((a, b) => a.item.id - b.item.id);
          if (city?.facilities?.weaponShop) {
            shopItems.push(...listStandardShopItems(g));
          }
        }

        body = [
          h(doc, 'div', { class: 'rb-row-wrap' },
            h(doc, 'span', { class: 'rb-pill is-std' }, t('reboot_ui.equip_track_standard')),
            h(doc, 'span', { class: 'rb-pill is-gold' }, t('reboot_ui.equip_track_artifact')),
          ),
          h(doc, 'div', { class: 'rb-slots-grid' }, ...slotCards),
          diffNode,
          isPlayerStationed ? h(doc, 'div', { class: 'rb-grid-2' },
            h(doc, 'div', { class: 'rb-card' },
              h(doc, 'div', { class: 'rb-card-head' }, t('reboot_ui.equip_sources_vault')),
              playerArtList.length
                ? h(doc, 'div', { class: 'rb-garrison-list' },
                  ...playerArtList.map(({ rec, item }) => {
                    const holderText = rec.holderType === 'city'
                      ? cityName(getCityById(g, rec.holderId))
                      : officerName(getOfficerById(g, rec.holderId));
                    const active = selectedPreviewItem?.item?.id === item.id;
                    return h(doc, 'button', {
                      class: `rb-officer-chip${active ? ' is-active' : ''}`,
                      type: 'button',
                      'data-preview-item-id': String(item.id),
                      onclick: () => {
                        selectedPreviewItem = { kind: 'artifact', item };
                        rerender();
                      },
                    },
                    h(doc, 'span', {}, `${itemName(item)} (${t(`reboot_ui.equip_slot_${item.slot}`)})`),
                    h(doc, 'span', { class: 'rb-pill is-gold' }, holderText));
                  }))
                : h(doc, 'div', { class: 'rb-note' }, t('reboot_ui.vault_empty')),
            ),
            h(doc, 'div', { class: 'rb-card' },
              h(doc, 'div', { class: 'rb-card-head' }, t('reboot_ui.equip_sources_shop')),
              shopItems.length
                ? h(doc, 'div', { class: 'rb-garrison-list' },
                  ...shopItems.map((item) => {
                    const active = selectedPreviewItem?.item?.id === item.id;
                    return h(doc, 'button', {
                      class: `rb-officer-chip${active ? ' is-active' : ''}`,
                      type: 'button',
                      'data-preview-item-id': String(item.id),
                      onclick: () => {
                        selectedPreviewItem = { kind: 'standard', item };
                        rerender();
                      },
                    },
                    h(doc, 'span', {}, itemName(item)),
                    h(doc, 'span', { class: 'rb-pill is-std' }, `${item.price ?? 0}g`));
                  }))
                : h(doc, 'div', { class: 'rb-note' }, t('reboot_ui.equip_no_shop')),
            ),
          ) : null,
        ];
      } else if (tab === 'relations') {
        const rels = (g.relations ?? []).filter((r) => r && (r.a === officer.id || r.b === officer.id));
        body = rels.length
          ? rels.map((rel) => {
            const partnerId = rel.a === officer.id ? rel.b : rel.a;
            const partner = getOfficerById(g, partnerId);
            const pFac = partner ? getFactionById(g, partner.faction) : null;
            const battleKey = `reboot_relations.${rel.type}.battle`;
            const skirmishKey = `reboot_relations.${rel.type}.skirmish`;
            return h(doc, 'div', { class: 'rb-card', 'data-relation-type': rel.type },
              h(doc, 'div', { class: 'rb-card-head' },
                h(doc, 'button', {
                  class: 'rb-btn is-sm',
                  type: 'button',
                  onclick: () => partner && openPartner(partner.id),
                },
                h(doc, 'span', { class: 'rb-dot', style: { background: pFac?.color ?? '#7a7468' } }),
                h(doc, 'span', {}, partner ? officerName(partner) : String(partnerId))),
                h(doc, 'div', { class: 'rb-row-wrap' },
                  h(doc, 'span', { class: 'rb-pill is-gold' }, relationName(rel.type)),
                  h(doc, 'span', { class: `rb-pill ${Number(rel.loyaltyMod ?? 0) >= 0 ? 'is-good' : 'is-bad'}` },
                    `${t('reboot_ui.loyalty_relation', { n: formatSigned(rel.loyaltyMod ?? 0) })}`),
                ),
              ),
              has(battleKey) ? h(doc, 'div', { class: 'rb-note' }, t('reboot_ui.rel_battle_aura', { text: t(battleKey) })) : null,
              has(skirmishKey) ? h(doc, 'div', { class: 'rb-note' }, t('reboot_ui.rel_skirmish_fx', { text: t(skirmishKey) })) : null,
            );
          })
          : [h(doc, 'div', { class: 'rb-note' }, t('reboot_ui.rel_none'))];
      } else {
        // Growth & Status
        const lv = computeCompositeLevel(officer);
        const lvCur = levelXpThreshold(lv);
        const lvNext = levelXpThreshold(Math.min(MAX_LEVEL, lv + 1));
        const totalXp = XP_TRACKS.reduce((s, tr) => s + Math.max(0, Number(officer?.xp?.[tr] ?? 0)), 0);
        const lvPct = lv >= MAX_LEVEL
          ? 100
          : clamp(((totalXp - lvCur) / Math.max(1, lvNext - lvCur)) * 100, 0, 100);
        const cMods = healthCombatModifiers(officer);

        body = [
          h(doc, 'div', { class: 'rb-card' },
            h(doc, 'div', { class: 'rb-card-head' },
              h(doc, 'span', {}, t('reboot_ui.growth_level', { lv })),
              h(doc, 'span', { class: 'rb-pill' }, t('reboot_ui.growth_xp_month', {
                cur: Math.round(Number(officer.monthlyDomesticXp ?? 0)),
                max: MONTHLY_DOMESTIC_XP_CAP,
              })),
            ),
            h(doc, 'div', { class: 'rb-bar-meter' },
              h(doc, 'div', { class: 'rb-bar-fill is-gold', style: { width: `${lvPct.toFixed(1)}%` } }),
            ),
            h(doc, 'div', { class: 'rb-stat-list' },
              ...XP_TRACKS.map((track) => {
                const grown = Math.round(Number(officer.grown?.[track] ?? officer.xpGrown?.[track] ?? 0));
                const budget = GROWTH_BUDGETS[track] ?? 0;
                const pct = budget > 0 ? clamp((grown / budget) * 100, 0, 100) : 0;
                const cost = xpStepCost(track, grown);
                return h(doc, 'div', { class: 'rb-card' },
                  h(doc, 'div', { class: 'rb-form-row' },
                    h(doc, 'strong', {}, `${statLabel(track)} (${effStat(g, officer, track)})`),
                    h(doc, 'span', { class: 'rb-pill' }, t('reboot_ui.growth_track_row', { grown, budget, cost })),
                  ),
                  h(doc, 'div', { class: 'rb-bar-meter' },
                    h(doc, 'div', { class: 'rb-bar-fill', style: { width: `${pct.toFixed(1)}%` } }),
                  ),
                );
              }),
            ),
          ),
          h(doc, 'div', { class: 'rb-card' },
            h(doc, 'div', { class: 'rb-card-head' },
              h(doc, 'span', {}, t('reboot_ui.hp_label', { hp })),
              h(doc, 'span', { class: `rb-pill ${hTone}` }, healthLabel(health)),
            ),
            h(doc, 'div', { class: 'rb-note' }, t('reboot_ui.growth_age_free')),
            h(doc, 'div', { class: 'rb-note' }, t('reboot_ui.growth_combat_mod', {
              dmg: cMods.dmgMult,
              def: cMods.defMult,
              hit: formatSigned(cMods.hitMod),
              siege: Math.round(cMods.passiveSiegePenalty * 100),
            })),
          ),
        ];
      }

      return {
        hero,
        tabs,
        body,
      };
    },
  });
}
