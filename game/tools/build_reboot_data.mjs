#!/usr/bin/env node
// Deterministic builder for the parallel reboot content dataset (game/data/reboot/)
// and its tri-lingual locale tables (game/locales/{zh-Hans,en,ja}/reboot_*.json).
// Sources: .dev/feature-reboot/draft-{cities,officers,items,relations}.csv,
//          game/data/game-data.json, and game/locales/{zh-Hans,en,ja}/officer.json.
// Usage: node game/tools/build_reboot_data.mjs
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { layout } from './i18n_build.mjs';
import { CJK } from './i18n_lint.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const GAME_DIR = resolve(HERE, '..');
const REPO_ROOT = resolve(GAME_DIR, '..');
const DRAFT_DIR = join(REPO_ROOT, '.dev/feature-reboot');
const OUT_DATA_DIR = join(GAME_DIR, 'data/reboot');
const LOCALES_DIR = join(GAME_DIR, 'locales');

// ---------- RFC-4180 CSV parser (BOM-safe, CRLF/LF-safe) ----------
export function parseCsv(filePath) {
  let raw = readFileSync(filePath, 'utf8');
  if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inQuotes) {
      if (ch === '"') {
        if (raw[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (raw[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  const nonEmpty = rows.filter((r) => r.length > 1 || (r.length === 1 && r[0] !== ''));
  const headers = nonEmpty[0].map((h) => h.trim());
  return nonEmpty.slice(1).map((cols, idx) => {
    if (cols.length !== headers.length) {
      throw new Error(`${filePath}:${idx + 2}: expected ${headers.length} columns, got ${cols.length}`);
    }
    const obj = {};
    for (let c = 0; c < headers.length; c++) obj[headers[c]] = cols[c].trim();
    return obj;
  });
}

// ---------- Static mappings & localization tables ----------
const PROVINCE_DEFS = [
  { key: 'si_li', zh: '司隶', en: 'Sili', ja: '司隷' },
  { key: 'you_zhou', zh: '幽州', en: 'Youzhou', ja: '幽州' },
  { key: 'bing_zhou', zh: '并州', en: 'Bingzhou', ja: '并州' },
  { key: 'ji_zhou', zh: '冀州', en: 'Jizhou', ja: '冀州' },
  { key: 'qing_zhou', zh: '青州', en: 'Qingzhou', ja: '青州' },
  { key: 'yan_zhou', zh: '兖州', en: 'Yanzhou', ja: '兗州' },
  { key: 'yu_zhou', zh: '豫州', en: 'Yuzhou', ja: '豫州' },
  { key: 'xu_zhou', zh: '徐州', en: 'Xuzhou', ja: '徐州' },
  { key: 'yang_zhou', zh: '扬州', en: 'Yangzhou', ja: '揚州' },
  { key: 'jing_zhou', zh: '荆州', en: 'Jingzhou', ja: '荊州' },
  { key: 'yi_zhou', zh: '益州', en: 'Yizhou', ja: '益州' },
  { key: 'liang_zhou', zh: '凉州', en: 'Liangzhou', ja: '涼州' },
  { key: 'jiao_zhou', zh: '交州', en: 'Jiaozhou', ja: '交州' },
];

const FACTION_DEFS = [
  { id: 0, key: 'dong_zhuo', zh: '董卓', en: 'Dong Zhuo', ja: '董卓', rulerKey: 'dong_zhuo', capitalKey: 'luo_yang', color: '#5a5a66', preferredSuccessors: ['lv_bu', 'li_ru', 'jia_xu', 'xu_rong'] },
  { id: 1, key: 'yuan_shao', zh: '袁绍', en: 'Yuan Shao', ja: '袁紹', rulerKey: 'yuan_shao', capitalKey: 'ji_zhou', color: '#c8402f', preferredSuccessors: ['yuan_tan', 'yuan_xi', 'yan_liang', 'wen_chou'] },
  { id: 2, key: 'cao_cao', zh: '曹操', en: 'Cao Cao', ja: '曹操', rulerKey: 'cao_cao', capitalKey: 'yan_zhou', color: '#7a4ad0', preferredSuccessors: ['cao_pi', 'cao_ren', 'xiahou_dun', 'xiahou_yuan'] },
  { id: 3, key: 'sun_jian', zh: '孙坚', en: 'Sun Jian', ja: '孫堅', rulerKey: 'sun_jian', capitalKey: 'jian_ye', color: '#e0a020', preferredSuccessors: ['sun_ce', 'sun_quan', 'zhou_yu', 'cheng_pu'] },
  { id: 4, key: 'liu_bei', zh: '刘备', en: 'Liu Bei', ja: '劉備', rulerKey: 'liu_bei', capitalKey: 'ping_yuan', color: '#3f8f4f', preferredSuccessors: ['guan_yu', 'zhang_fei', 'liu_feng', 'chen_dao'] },
  { id: 5, key: 'liu_zhang', zh: '刘璋', en: 'Liu Zhang', ja: '劉璋', rulerKey: 'liu_zhang', capitalKey: 'cheng_du', color: '#c060a0', preferredSuccessors: ['zhang_ren', 'yan_yan', 'wu_yi', 'huang_quan'] },
  { id: 6, key: 'ma_teng', zh: '马腾', en: 'Ma Teng', ja: '馬騰', rulerKey: 'ma_teng', capitalKey: 'liang_zhou', color: '#2f9fb0', preferredSuccessors: ['ma_chao', 'ma_dai', 'han_sui', 'ma_tie'] },
  { id: 7, key: 'gongsun_zan', zh: '公孙瓒', en: 'Gongsun Zan', ja: '公孫瓚', rulerKey: 'gongsun_zan', capitalKey: 'you_zhou', color: '#4a89dc', preferredSuccessors: ['gongsun_fan', 'gongsun_yue', 'tian_yu', 'yan_gang'] },
  { id: 8, key: 'yuan_shu', zh: '袁术', en: 'Yuan Shu', ja: '袁術', rulerKey: 'yuan_shu', capitalKey: 'yang_zhou', color: '#d96b27', preferredSuccessors: ['ji_ling', 'qiao_rui', 'zhang_xun', 'yan_xiang'] },
  { id: 9, key: 'liu_biao', zh: '刘表', en: 'Liu Biao', ja: '劉表', rulerKey: 'liu_biao', capitalKey: 'xiang_yang', color: '#2e6e9e', preferredSuccessors: ['wen_pin', 'cai_mao', 'kuai_yue', 'kuai_liang'] },
  { id: 10, key: 'tao_qian', zh: '陶谦', en: 'Tao Qian', ja: '陶謙', rulerKey: 'tao_qian', capitalKey: 'xu_zhou', color: '#8c9e38', preferredSuccessors: ['chen_deng', 'zang_ba', 'mi_zhu', 'chen_gui'] },
  { id: 11, key: 'zhang_lu', zh: '张鲁', en: 'Zhang Lu', ja: '張魯', rulerKey: 'zhang_lu', capitalKey: 'han_zhong', color: '#9a6b3f', preferredSuccessors: ['zhang_wei', 'yang_ren', 'yan_pu'] },
];

const CITY_TIER_MAP = {
  '都城': 'capital',
  '州治/重镇': 'major',
  '县城': 'county',
  '关隘': 'pass',
};

const CITY_TERRAIN_MAP = {
  '平原': 'plain',
  '山地': 'mountain',
  '河川': 'river',
  '林地': 'forest',
};

const CITY_LOCALE = {
  luo_yang: { en: 'Luoyang', ja: '洛陽' },
  chang_an: { en: "Chang'an", ja: '長安' },
  tong_guan: { en: 'Tong Pass', ja: '潼関' },
  hu_lao_guan: { en: 'Hulao Pass', ja: '虎牢関' },
  you_zhou: { en: 'Beiping', ja: '北平' },
  liao_dong: { en: 'Liaodong', ja: '遼東' },
  bing_zhou: { en: 'Jinyang', ja: '晋陽' },
  xi_an_yang: { en: 'Wuyuan', ja: '五原' },
  hu_guan: { en: 'Hu Pass', ja: '壺関' },
  ji_zhou: { en: 'Ye', ja: '鄴' },
  nan_pi: { en: 'Nanpi', ja: '南皮' },
  qing_zhou: { en: 'Beihai', ja: '北海' },
  ping_yuan: { en: 'Pingyuan', ja: '平原' },
  yan_zhou: { en: 'Chenliu', ja: '陳留' },
  pu_yang: { en: 'Puyang', ja: '濮陽' },
  yu_zhou: { en: 'Xuchang', ja: '許昌' },
  ru_nan: { en: 'Runan', ja: '汝南' },
  xu_zhou: { en: 'Xiapi', ja: '下邳' },
  xiao_pei: { en: 'Xiaopei', ja: '小沛' },
  yang_zhou: { en: 'Shouchun', ja: '寿春' },
  lu_jiang: { en: 'Lujiang', ja: '廬江' },
  ru_xu_kou: { en: 'Ruxu Pass', ja: '濡須口' },
  jian_ye: { en: 'Jianye', ja: '建業' },
  wu_jun: { en: 'Wu', ja: '呉郡' },
  chai_sang: { en: 'Chaisang', ja: '柴桑' },
  jian_an: { en: "Jian'an", ja: '建安' },
  wu_guan: { en: 'Wu Pass', ja: '武関' },
  wan_cheng: { en: 'Wancheng', ja: '宛城' },
  xin_ye: { en: 'Xinye', ja: '新野' },
  xiang_yang: { en: 'Xiangyang', ja: '襄陽' },
  jing_zhou: { en: 'Nanjun', ja: '南郡' },
  jiang_xia: { en: 'Jiangxia', ja: '江夏' },
  chang_sha: { en: 'Changsha', ja: '長沙' },
  wu_ling: { en: 'Wuling', ja: '武陵' },
  heng_yang: { en: 'Hengyang', ja: '衡陽' },
  ling_ling: { en: 'Lingling', ja: '零陵' },
  bai_di_guan: { en: 'Baidi Pass', ja: '白帝関' },
  san_guan: { en: 'San Pass', ja: '散関' },
  han_zhong: { en: 'Hanzhong', ja: '漢中' },
  jian_ge: { en: 'Jiange Pass', ja: '剣閣' },
  cheng_du: { en: 'Chengdu', ja: '成都' },
  fu_ling: { en: 'Fuling', ja: '涪陵' },
  yun_nan: { en: 'Yunnan', ja: '雲南' },
  yong_chang: { en: 'Yongchang', ja: '永昌' },
  liang_zhou: { en: 'Wuwei', ja: '武威' },
  an_ding: { en: 'Anding', ja: '安定' },
  tian_shui: { en: 'Tianshui', ja: '天水' },
  xi_ping_guan: { en: 'Xiping Pass', ja: '西平関' },
  jiao_zhou: { en: 'Nanhai', ja: '南海' },
  yu_lin: { en: 'Yulin', ja: '鬱林' },
};

const OFFICE_RANKS = [
  { rank: 0, rankKey: 'none', zh: '无官', en: 'Unranked', ja: '無官', baseTroops: 1000, formalCitiesRequired: 0, slots: null, loyaltyBonus: 0 },
  { rank: 1, rankKey: 'colonel', zh: '校尉', en: 'Colonel', ja: '校尉', baseTroops: 2000, formalCitiesRequired: 1, slots: 2, loyaltyBonus: 2 },
  { rank: 2, rankKey: 'commandant', zh: '都尉', en: 'Commandant', ja: '都尉', baseTroops: 3000, formalCitiesRequired: 3, slots: 2, loyaltyBonus: 4 },
  { rank: 3, rankKey: 'household_general', zh: '中郎将', en: 'General of the Household', ja: '中郎将', baseTroops: 4000, formalCitiesRequired: 3, slots: 1, loyaltyBonus: 6 },
  { rank: 4, rankKey: 'lieutenant_general', zh: '偏将军', en: 'Lieutenant General', ja: '偏将軍', baseTroops: 5000, formalCitiesRequired: 6, slots: 2, loyaltyBonus: 8 },
  { rank: 5, rankKey: 'titled_general', zh: '杂号将军', en: 'Titled General', ja: '雑号将軍', baseTroops: 6000, formalCitiesRequired: 6, slots: 2, loyaltyBonus: 10 },
  { rank: 6, rankKey: 'cardinal_general', zh: '四征/四镇将军', en: 'Cardinal General', ja: '四征・四鎮将軍', baseTroops: 7000, formalCitiesRequired: 6, slots: 1, loyaltyBonus: 12 },
  { rank: 7, rankKey: 'directional_general', zh: '前后左右将军', en: 'Directional General', ja: '前後左右将軍', baseTroops: 8000, formalCitiesRequired: 10, slots: 2, loyaltyBonus: 14 },
  { rank: 8, rankKey: 'cavalry_general', zh: '卫/车骑/骠骑将军', en: 'Chariot & Cavalry General', ja: '衛・車騎・驃騎将軍', baseTroops: 9000, formalCitiesRequired: 10, slots: 1, bonusSlots: [{ formalCitiesRequired: 15, add: 1 }], loyaltyBonus: 16 },
  { rank: 9, rankKey: 'grand_general', zh: '大将军', en: 'Grand General', ja: '大将軍', baseTroops: 10000, formalCitiesRequired: 15, slots: 1, loyaltyBonus: 18 },
];

const OFFICE_ZH_TO_RANK = new Map(OFFICE_RANKS.map((r) => [r.zh, r.rank]));

const OFFICER_SOURCE_MAP = { '原版迁移': 'migrated', '新增': 'added' };
const OFFICER_ENTRY_MAP = { '初始出仕': 'starting', '搜索发现': 'search', '投奔势力': 'auto_join' };
const OFFICER_ARMY_MAP = { '平': 'plain', '山': 'mountain', '水': 'water' };

// 63 added officers (id 237..299) English & Japanese names + deterministic legacy portrait fallbacks (0..236).
const ADDED_OFFICER_META = {
  gongsun_zan: { en: 'Gongsun Zan', ja: '公孫瓚', fallbackLegacyId: 144 },
  gongsun_fan: { en: 'Gongsun Fan', ja: '公孫範', fallbackLegacyId: 74 },
  gongsun_yue: { en: 'Gongsun Yue', ja: '公孫越', fallbackLegacyId: 73 },
  tian_yu: { en: 'Tian Yu', ja: '田予', fallbackLegacyId: 166 },
  yuan_shu: { en: 'Yuan Shu', ja: '袁術', fallbackLegacyId: 8 },
  qiao_rui: { en: 'Qiao Rui', ja: '橋蕤', fallbackLegacyId: 59 },
  zhang_xun: { en: 'Zhang Xun', ja: '張勲', fallbackLegacyId: 152 },
  yan_xiang: { en: 'Yan Xiang', ja: '閻象', fallbackLegacyId: 10 },
  yang_hong_ys: { en: 'Yang Hong (Yuan Shu)', ja: '楊弘', fallbackLegacyId: 205 },
  liu_biao: { en: 'Liu Biao', ja: '劉表', fallbackLegacyId: 220 },
  huang_zu: { en: 'Huang Zu', ja: '黄祖', fallbackLegacyId: 67 },
  cai_mao: { en: 'Cai Mao', ja: '蔡瑁', fallbackLegacyId: 83 },
  zhang_yun: { en: 'Zhang Yun', ja: '張允', fallbackLegacyId: 148 },
  huo_jun: { en: 'Huo Jun', ja: '霍峻', fallbackLegacyId: 25 },
  tao_qian: { en: 'Tao Qian', ja: '陶謙', fallbackLegacyId: 221 },
  chen_deng: { en: 'Chen Deng', ja: '陳登', fallbackLegacyId: 157 },
  chen_gui: { en: 'Chen Gui', ja: '陳珪', fallbackLegacyId: 160 },
  jia_kui: { en: 'Jia Kui', ja: '賈逵', fallbackLegacyId: 20 },
  zang_ba: { en: 'Zang Ba', ja: '臧覇', fallbackLegacyId: 5 },
  chen_gong: { en: 'Chen Gong', ja: '陳宮', fallbackLegacyId: 161 },
  gao_shun: { en: 'Gao Shun', ja: '高順', fallbackLegacyId: 156 },
  zhang_lu: { en: 'Zhang Lu', ja: '張魯', fallbackLegacyId: 145 },
  yang_ren: { en: 'Yang Ren', ja: '楊任', fallbackLegacyId: 207 },
  zhang_xiu: { en: 'Zhang Xiu', ja: '張繍', fallbackLegacyId: 143 },
  xun_you: { en: 'Xun You', ja: '荀攸', fallbackLegacyId: 99 },
  xi_zhicai: { en: 'Xi Zhicai', ja: '戯志才', fallbackLegacyId: 24 },
  chen_qun: { en: 'Chen Qun', ja: '陳羣', fallbackLegacyId: 160 },
  zhong_yao: { en: 'Zhong Yao', ja: '鍾繇', fallbackLegacyId: 103 },
  man_chong: { en: 'Man Chong', ja: '満寵', fallbackLegacyId: 130 },
  dong_zhao: { en: 'Dong Zhao', ja: '董昭', fallbackLegacyId: 168 },
  jiang_ji: { en: 'Jiang Ji', ja: '蔣済', fallbackLegacyId: 104 },
  cao_chun: { en: 'Cao Chun', ja: '曹純', fallbackLegacyId: 129 },
  qian_zhao: { en: 'Qian Zhao', ja: '牽招', fallbackLegacyId: 166 },
  wang_ji: { en: 'Wang Ji', ja: '王基', fallbackLegacyId: 15 },
  sun_jian: { en: 'Sun Jian', ja: '孫堅', fallbackLegacyId: 138 },
  zhang_zhao: { en: 'Zhang Zhao', ja: '張昭', fallbackLegacyId: 79 },
  zhang_hong: { en: 'Zhang Hong', ja: '張紘', fallbackLegacyId: 61 },
  kan_ze: { en: 'Kan Ze', ja: '闞沢', fallbackLegacyId: 121 },
  ding_feng: { en: 'Ding Feng', ja: '丁奉', fallbackLegacyId: 91 },
  liu_zan: { en: 'Liu Zan', ja: '留賛', fallbackLegacyId: 223 },
  chen_dao: { en: 'Chen Dao', ja: '陳到', fallbackLegacyId: 144 },
  liu_ba: { en: 'Liu Ba', ja: '劉巴', fallbackLegacyId: 187 },
  xiang_lang: { en: 'Xiang Lang', ja: '向朗', fallbackLegacyId: 105 },
  yang_hu: { en: 'Yang Hu', ja: '羊祜', fallbackLegacyId: 213 },
  du_yu: { en: 'Du Yu', ja: '杜預', fallbackLegacyId: 169 },
  lu_kang: { en: 'Lu Kang', ja: '陸抗', fallbackLegacyId: 213 },
  wen_yang: { en: 'Wen Yang', ja: '文鴦', fallbackLegacyId: 192 },
  zhuge_dan: { en: 'Zhuge Dan', ja: '諸葛誕', fallbackLegacyId: 107 },
  chen_tai: { en: 'Chen Tai', ja: '陳泰', fallbackLegacyId: 28 },
  luo_xian: { en: 'Luo Xian', ja: '羅憲', fallbackLegacyId: 25 },
  zhang_ti: { en: 'Zhang Ti', ja: '張悌', fallbackLegacyId: 199 },
  huangfu_song: { en: 'Huangfu Song', ja: '皇甫嵩', fallbackLegacyId: 163 },
  zhu_jun: { en: 'Zhu Jun', ja: '朱儁', fallbackLegacyId: 96 },
  lu_zhi: { en: 'Lu Zhi', ja: '盧植', fallbackLegacyId: 235 },
  gongsun_du: { en: 'Gongsun Du', ja: '公孫度', fallbackLegacyId: 74 },
  kong_rong: { en: 'Kong Rong', ja: '孔融', fallbackLegacyId: 12 },
  liu_yao: { en: 'Liu Yao', ja: '劉繇', fallbackLegacyId: 221 },
  wang_lang: { en: 'Wang Lang', ja: '王朗', fallbackLegacyId: 21 },
  shi_xie: { en: 'Shi Xie', ja: '士燮', fallbackLegacyId: 220 },
  zhu_rong: { en: 'Lady Zhurong', ja: '祝融', fallbackLegacyId: 200 },
  sha_moke: { en: 'Shamoke', ja: '沙摩柯', fallbackLegacyId: 0 },
  diao_chan: { en: 'Diaochan', ja: '貂蝉', fallbackLegacyId: 128 },
  hua_tuo: { en: 'Hua Tuo', ja: '華佗', fallbackLegacyId: 212 },
};

const ITEM_SYSTEM_MAP = { '制式装备': 'standard', '具名宝物': 'artifact' };
const ITEM_SLOT_MAP = { '武器': 'weapon', '防具': 'armor', '坐骑': 'mount', '兵书': 'book', '珍宝': 'relic' };
const ITEM_TIER_MAP = { '制式': 'standard', '绝世': 'mythic', '稀世': 'rare', '名品': 'fine' };
const ITEM_OWNER_MAP = {
  '武器店售卖': 'shop',
  '初始佩戴': 'officer',
  '城池宝物库': 'vault',
  '城池隐藏搜索': 'hidden_city',
};

const ITEM_SUBCAT_MAP = {
  '剑': 'sword',
  '刀': 'blade',
  '枪': 'spear',
  '巾袍': 'robe',
  '轻甲': 'light_armor',
  '重甲': 'heavy_armor',
  '特甲': 'special_armor',
  '神驹': 'legendary_steed',
  '名马': 'famed_steed',
  '异兽': 'exotic_mount',
  '良马': 'fine_steed',
  '兵家': 'military_treatise',
  '奇门': 'esoteric_manual',
  '纵横': 'diplomacy_treatise',
  '医典': 'medical_classic',
  '守城': 'siegecraft',
  '经史': 'classics',
  '法家': 'legalism',
  '治政': 'statecraft',
  '国宝': 'imperial_regalia',
  '礼器': 'ritual_vessel',
  '玉璧': 'jade_disc',
  '兵符': 'military_tally',
  '名物': 'famed_keepsake',
  '奇物': 'curio',
  '雅器': 'refined_vessel',
  '印绶': 'seal_ribbon',
  '文房': 'scholar_study',
  '典籍': 'scroll',
  '珍奇': 'rarity',
  '服饰': 'attire',
};

const ITEM_LOCALE = {
  std_short_sword: { en: 'Standard Short Sword', ja: '制式短剣' },
  std_long_sword: { en: 'Standard Long Sword', ja: '制式長剣' },
  std_breaker_sword: { en: 'Tempered Breaker Sword', ja: '精鉄破斬剣' },
  std_great_sword: { en: 'Refined Greatsword', ja: '百錬大剣' },
  std_naginata: { en: 'Standard Long Glaive', ja: '制式長刀' },
  std_trident_glaive: { en: 'Standard Three-Point Glaive', ja: '制式三尖刀' },
  std_hook_glaive: { en: 'Tempered Hook Glaive', ja: '精鉄鉤鎌刀' },
  std_crescent_glaive: { en: 'Fine-Steel Crescent Glaive', ja: '精鋼偃月刀' },
  std_spear: { en: 'Standard Long Spear', ja: '制式長矛' },
  std_twin_halberds: { en: 'Tempered Twin Halberds', ja: '精鉄双戟' },
  std_battle_axe: { en: 'Tempered Battle Axe', ja: '精鉄戦斧' },
  std_twin_hook_spear: { en: 'Fine-Steel Twin Hook Spear', ja: '精鋼双鉤槍' },
  std_silk_kerchief: { en: 'Plain Silk Kerchief', ja: '素糸綸巾' },
  std_iron_helmet: { en: 'Dark-Iron Helmet', ja: '玄鉄兜鍪' },
  std_crane_cloak: { en: 'Down Crane Cloak', ja: '羽絨鶴氅' },
  std_plate_armor: { en: 'Fine-Steel Plate Armor', ja: '精鋼甲冑' },
  art_sky_piercer: { en: 'Sky Piercer Halberd', ja: '方天画戟' },
  art_green_dragon: { en: 'Green Dragon Crescent Blade', ja: '青龍偃月刀' },
  art_serpent_spear: { en: 'Eighteen-Foot Serpent Spear', ja: '丈八蛇矛' },
  art_yitian_sword: { en: 'Yitian Sword', ja: '倚天剣' },
  art_qinggang_sword: { en: 'Qinggang Sword', ja: '青釭剣' },
  art_seven_star: { en: 'Seven-Star Precious Blade', ja: '七星宝刀' },
  art_dragon_fang: { en: 'Dragon Fang Glaive', ja: '龍牙刀' },
  art_wolf_fang: { en: 'Wolf Fang Spear', ja: '狼牙槍' },
  art_yajiao_spear: { en: 'Dragon-Heart Silver Spear', ja: '龍胆亮銀槍' },
  art_guding_blade: { en: 'Guding Blade', ja: '古錠刀' },
  art_twin_swords: { en: 'Double-Gender Twin Swords', ja: '雌雄双股剣' },
  art_zhanjin_spear: { en: 'Tiger-Head Gilded Spear', ja: '虎頭湛金槍' },
  art_yangyouji_bow: { en: 'Bow of Yang Youji', ja: '養由基弓' },
  art_dual_iron_halberd: { en: 'Twin Iron Halberds', ja: '双鉄戟' },
  art_xuanhua_axe: { en: 'Great Xuanhua Axe', ja: '大斧' },
  art_sanjian_blade: { en: 'Three-Point Double-Edged Blade', ja: '三尖両刃刀' },
  art_liguang_bow: { en: 'Bow of Li Guang', ja: '李広弓' },
  art_tieji_spear: { en: 'Iron-Spine Serpent Spear', ja: '鉄脊蛇矛' },
  art_baipi_dao: { en: 'Baipi Precious Saber', ja: '百辟宝刀' },
  art_bawang_spear: { en: 'Overlord Spear', ja: '覇王槍' },
  art_huanglong_gou: { en: 'Yellow Dragon Hook Glaive', ja: '黄龍鉤鎌刀' },
  art_shoushe_bow: { en: 'Throwing Halberd', ja: '手戟' },
  art_tietai_bow: { en: 'Iron-Core War Bow', ja: '鉄胎宝弓' },
  art_feidao: { en: 'Fire-God Throwing Knives', ja: '火神飛刀' },
  art_dragon_scale: { en: 'Dragon Scale Armor', ja: '龍鱗の鎧' },
  art_sage_robe: { en: 'Robe of the Sage', ja: '聖者の衣' },
  art_bright_silver: { en: 'Bright Silver Chainmail', ja: '亮銀鎖子甲' },
  art_golden_mail: { en: 'Beast-Mask Linked Mail', ja: '獣面呑頭連環鎧' },
  art_rattan_armor: { en: 'Nanman Rattan Armor', ja: '南蛮藤甲' },
  art_bagua_robe: { en: 'Eight-Trigram Taoist Robe', ja: '八卦道袍' },
  art_silver_lion: { en: 'Silver Lion Helm', ja: '白銀獅子兜' },
  art_mingguang_armor: { en: 'Mingguang Mirror Armor', ja: '明光鎧' },
  art_fish_scale_armor: { en: 'Fine Fish-Scale Armor', ja: '魚鱗細鎧' },
  art_rhino_armor: { en: 'Rhinoceros-Hide Armor', ja: '犀皮宝甲' },
  art_xuan_iron_armor: { en: 'Dark-Iron Heavy Armor', ja: '玄鉄重鎧' },
  art_sichuan_brocade: { en: 'Shu Brocade War Robe', ja: '蜀錦戦袍' },
  art_baihua_robe: { en: 'Hundred-Flower Brocade Robe', ja: '百花錦袍' },
  art_black_cloak: { en: 'Black Fox Fur Cloak', ja: '玄狐大氅' },
  art_red_hare: { en: 'Red Hare', ja: '赤兎馬' },
  art_di_lu: { en: 'Dilu Steed', ja: '的盧' },
  art_jue_ying: { en: 'Shadowless (Jueying)', ja: '絶影' },
  art_zhuahuang: { en: 'Flying Lightning (Zhuahuang)', ja: '爪黄飛電' },
  art_zhaoye_lion: { en: 'Night-Shining Jade Lion', ja: '照夜玉獅子' },
  art_liaoyuan_fire: { en: 'Prairie Fire Steed', ja: '燎原火' },
  art_dayuan_steed: { en: 'Ferghana Blood-Sweating Steed', ja: '汗血馬' },
  art_war_elephant: { en: 'Nanman War Elephant', ja: '南蛮戦象' },
  art_white_horse: { en: 'Youzhou White Steed', ja: '幽州白馬' },
  art_wusun_horse: { en: 'Wusun Courser', ja: '烏孫駿馬' },
  art_xiliang_charger: { en: 'Xiliang Iron Charger', ja: '西涼鉄驄' },
  art_zi_xing: { en: 'Purple Roan (Zixing)', ja: '紫騂' },
  art_kuai_hang: { en: 'Swift Ferry (Kuaihang)', ja: '快航' },
  art_wu_zhui: { en: 'Snow-Treading Dapple', ja: '踏雪烏騅' },
  art_bai_gu: { en: 'White Swan (Baigu)', ja: '白鵠' },
  art_qing_cong: { en: 'Dappled Gray Steed', ja: '青驄馬' },
  art_sunzi_bingfa: { en: 'The Art of War (Sunzi)', ja: '孫子兵法' },
  art_bingfa_24: { en: 'Twenty-Four Chapters of War', ja: '兵法二十四編' },
  art_mengde_xinshu: { en: 'New Book of Mengde', ja: '孟徳新書' },
  art_dunjia_tianshu: { en: 'Celestial Book of Dunjia', ja: '遁甲天書' },
  art_liu_tao: { en: 'Six Secret Teachings', ja: '六韜' },
  art_san_lue: { en: 'Three Strategies of Huang Shigong', ja: '三略' },
  art_wuzi_bingfa: { en: 'Wuzi on the Art of War', ja: '呉子兵法' },
  art_taiping_yaoshu: { en: 'Essential Arts of Great Peace', ja: '太平要術' },
  art_guiguzi: { en: 'Master of Demon Valley (Guiguzi)', ja: '鬼谷子' },
  art_qingnang_shu: { en: 'Book of the Green Satchel', ja: '青嚢書' },
  art_sima_fa: { en: 'Methods of the Sima', ja: '司馬法' },
  art_weiliaozi: { en: 'Weiliaozi Treatise', ja: '尉繚子' },
  art_mozi: { en: 'Mozi Siege Defense Treatise', ja: '墨子守城録' },
  art_zuozhuan: { en: 'Zuo Commentary on Spring & Autumn', ja: '春秋左氏伝' },
  art_zhanguoce: { en: 'Strategies of the Warring States', ja: '戦国策' },
  art_hanfeizi: { en: 'Han Feizi Treatise', ja: '韓非子' },
  art_guanzi: { en: 'Guanzi Statecraft Treatise', ja: '管子' },
  art_taigong_yinfu: { en: 'Taigong Hidden Talisman', ja: '太公陰符' },
  art_imperial_seal: { en: 'Heirloom Seal of the Realm', ja: '伝国玉璽' },
  art_nine_bestowments: { en: 'Nine Bestowments Regalia', ja: '九錫礼器' },
  art_heshi_bi: { en: 'Jade Disc of He', ja: '和氏の璧' },
  art_bronze_tally: { en: 'Han Bronze Tiger Tally', ja: '漢将青銅虎符' },
  art_feather_fan: { en: 'White Crane Feather Fan', ja: '鶴羽白羽扇' },
  art_seven_star_lamp: { en: 'Seven-Star Life-Extending Lamp', ja: '七星続命灯' },
  art_jiaowei_qin: { en: 'Scorched-Tail Zither (Jiaowei)', ja: '焦尾琴' },
  art_han_gold_seal: { en: 'Han Imperial Gold Seal', ja: '漢室金印' },
  art_tongque_inkstone: { en: 'Bronze Sparrow Inkstone', ja: '銅雀古硯' },
  art_boshan_censer: { en: 'Gold-Inlaid Boshan Censer', ja: '錯金博山炉' },
  art_yulong_bi: { en: 'Dragon-Carved Jade Disc', ja: '玉龍紋璧' },
  art_dukang_wine: { en: 'Dukang Fine Wine', ja: '杜康美酒' },
  art_shanhaijing: { en: 'Classic of Mountains and Seas Scroll', ja: '山海経図巻' },
  art_changxin_lamp: { en: 'Changxin Palace Bronze Lamp', ja: '長信宮灯' },
  art_night_pearl: { en: 'Nanhai Night-Shining Pearl', ja: '南海夜明珠' },
  art_jade_belt: { en: 'Imperial Jade Belt', ja: '玉帯' },
  art_bronze_chime: { en: 'Marquis Zeng Bronze Chime Bells', ja: '曾侯青銅編鐘' },
  art_gold_inlaid_coin: { en: 'Gold-Inlaid Knife Coin', ja: '金錯刀銭' },
};

const ITEM_EFFECT_LOCALE = {
  none: { zh: '无特殊效果', en: 'No special effect', ja: '特殊効果なし' },
  dmg_reduce: { zh: '战损减伤', en: 'Damage reduction', ja: '被ダメージ軽減' },
  duel_atk_bonus: { zh: '单挑攻击加成', en: 'Duel attack bonus', ja: '一騎討ち攻撃強化' },
  break_formation: { zh: '破阵伤害加成', en: 'Formation-breaking bonus', ja: '破陣ダメージ強化' },
  morale_shock: { zh: '交锋震慑敌士气', en: 'Morale shock on clash', ja: '交戦時の敵士気低下' },
  command_aura: { zh: '全军统御光环', en: 'Army command aura', ja: '全軍統率オーラ' },
  pierce_armor: { zh: '破甲无视部分防御', en: 'Armor-piercing strike', ja: '貫通・装甲無視' },
  duel_crit_bonus: { zh: '单挑暴击加成', en: 'Duel critical bonus', ja: '一騎討ち会心強化' },
  cav_charge: { zh: '骑兵突击加成', en: 'Cavalry charge bonus', ja: '騎兵突撃強化' },
  duel_def_bonus: { zh: '单挑格挡加成', en: 'Duel guard bonus', ja: '一騎討ち防御強化' },
  bond_boost: { zh: '羁绊连携增幅', en: 'Bond synergy boost', ja: '絆連携強化' },
  archer_bonus: { zh: '弓箭齐射加成', en: 'Archery damage bonus', ja: '弓兵射撃強化' },
  duel_init_bonus: { zh: '单挑先手加成', en: 'Duel initiative bonus', ja: '一騎討ち先制強化' },
  strat_resist: { zh: '计略识破抗性', en: 'Stratagem resistance', ja: '計略看破・耐性' },
  rattan_armor: { zh: '藤甲高物防弱火', en: 'Rattan armor (high physical resist, fire vulnerable)', ja: '藤甲（物理強耐性・火計弱点）' },
  wound_resist: { zh: '降低战伤重创概率', en: 'Severe wound resistance', ja: '重傷耐性' },
  illness_resist: { zh: '降低患病概率', en: 'Illness resistance', ja: '疾病耐性' },
  mount_legend: { zh: '神驹疾行与撤退保障', en: 'Legendary mount (mobility, initiative & retreat)', ja: '神駒（機動・先制・撤退強化）' },
  retreat_safe: { zh: '绝境脱险撤退加成', en: 'Safe retreat bonus', ja: '撤退成功保証' },
  mount_swift: { zh: '名马疾行与先手加成', en: 'Swift mount (mobility & initiative)', ja: '名馬（機動・先制強化）' },
  elephant_crush: { zh: '战象践踏震慑', en: 'War elephant trample shock', ja: '戦象蹂躙・威圧' },
  mount_fast: { zh: '良马机动与先手加成', en: 'Fast mount (mobility & initiative)', ja: '良馬（機動・先制強化）' },
  book_master: { zh: '兵学宗师计略增幅', en: 'Master strategist (stratagem accuracy & insight)', ja: '兵法宗師（計略命中・看破強化）' },
  unlock_qimen: { zh: '解锁奇门高阶计略', en: 'Unlocks Qimen stratagem & insight', ja: '奇門計略解放・看破強化' },
  strat_cd_reduce: { zh: '缩短计略冷却时间', en: 'Stratagem cooldown reduction', ja: '計略クールダウン短縮' },
  weather_boost: { zh: '天象火水计威力增幅', en: 'Elemental stratagem power boost', ja: '火計・水計・天象威力強化' },
  strat_hit_bonus: { zh: '计略命中加成', en: 'Stratagem accuracy bonus', ja: '計略命中強化' },
  morale_boost: { zh: '开战士气加成', en: 'Starting morale boost', ja: '開戦士気強化' },
  diplo_bonus: { zh: '外交与登用成功率加成', en: 'Diplomacy & recruitment bonus', ja: '外交・登用成功率強化' },
  med_aura: { zh: '城池伤病恢复光环', en: 'City medical recovery aura', ja: '都市傷病回復オーラ' },
  siege_def_bonus: { zh: '守城与关隘防御加成', en: 'City & pass defense bonus', ja: '籠城・関隘防御強化' },
  pol_dev_bonus: { zh: '内政开发产出加成', en: 'Domestic development bonus', ja: '内政開発効率強化' },
  imperial_aura: { zh: '传国玉玺全势力忠诚与外交光环', en: 'Imperial aura (faction loyalty cap & diplomacy)', ja: '伝国玉璽（全勢力忠誠上限・外交強化）' },
  pol_aura: { zh: '礼器内政与忠诚上限光环', en: 'Regalia aura (city development & loyalty cap)', ja: '礼器オーラ（開発・忠誠上限強化）' },
  loy_aura: { zh: '忠诚上限加成', en: 'Loyalty cap bonus', ja: '忠誠上限強化' },
};

const RELATION_LOCALE = {
  sworn: {
    zh: '义兄弟/血亲',
    en: 'Sworn Kin',
    ja: '義兄弟・血縁',
    battle: {
      zh: '2格内命中/攻防+8',
      en: '+8 accuracy & attack/defense within 2 tiles',
      ja: '2マス以内で命中・攻防+8',
    },
    skirmish: {
      zh: '齐心援护：当回合全队攻防+15%、士气+10',
      en: 'United Aid: +15% squad attack/defense and +10 morale this turn',
      ja: '一心援護：当ターン全隊攻防+15%・士気+10',
    },
  },
  lord_vassal: {
    zh: '名君良臣',
    en: 'Lord & Vassal',
    ja: '名君・忠臣',
    battle: {
      zh: '2格内命中/攻防+6',
      en: '+6 accuracy & attack/defense within 2 tiles',
      ja: '2マス以内で命中・攻防+6',
    },
    skirmish: {
      zh: '佐命护主：士气+10、本回合减伤10%',
      en: 'Loyal Guard: +10 morale and -10% damage taken this turn',
      ja: '佐命護主：士気+10・当ターン被ダメージ10%軽減',
    },
  },
  mentor: {
    zh: '师徒/薪火',
    en: 'Mentor & Disciple',
    ja: '師弟・継承',
    battle: {
      zh: '2格内计略命中/识破+8',
      en: '+8 stratagem accuracy & insight within 2 tiles',
      ja: '2マス以内で計略命中・看破+8',
    },
    skirmish: {
      zh: '传道授业：战术点TP+4、战法威力+12%',
      en: 'Guided Mastery: +4 tactical points and +12% tactic power',
      ja: '伝道授業：戦術点TP+4・戦法威力+12%',
    },
  },
  comrade: {
    zh: '双璧/挚友',
    en: 'Comrades-in-Arms',
    ja: '双璧・摯友',
    battle: {
      zh: '2格内命中/攻防+5',
      en: '+5 accuracy & attack/defense within 2 tiles',
      ja: '2マス以内で命中・攻防+5',
    },
    skirmish: {
      zh: '并肩合击：触发1次阵外援护齐射/突击',
      en: 'Coordinated Strike: triggers an off-formation volley or charge',
      ja: '並肩合撃：陣外援護射撃または突撃を1回発動',
    },
  },
  rival: {
    zh: '宿敌/死仇',
    en: 'Sworn Rivals',
    ja: '宿敵・仇敵',
    battle: {
      zh: '交锋双方攻+15%/防-10%',
      en: 'On clash, both sides gain +15% attack and -10% defense',
      ja: '交戦時、双方攻撃+15%・防御-10%',
    },
    skirmish: {
      zh: '死斗激昂：攻+15%/防-10%，胜负士气波动±15',
      en: 'Bitter Duel: +15% attack, -10% defense, and +/-15 morale swing on outcome',
      ja: '死闘激昂：攻撃+15%・防御-10%、勝敗士気変動±15',
    },
  },
};

const SCENARIO_LOCALE = {
  '189_coalition': {
    zh: '189年 群雄割据（扩城版）',
    en: '189 AD — Rise of the Warlords (Expanded)',
    ja: '189年 群雄割拠（拡張版）',
    desc: {
      zh: '汉末群雄并起，50城（含9处关隘）、13州、12势力、300武将与90件唯一具名宝物同场逐鹿中原。',
      en: 'Late Han warlords rise across 50 cities (including 9 mountain and river passes), 13 provinces, 12 factions, 300 officers, and 90 unique historical artifacts.',
      ja: '後漢末の群雄が割拠する50都市（9関隘を含む）・13州・12勢力・300武将・90種の固有宝物が織りなす中原争覇。',
    },
  },
};

// Fallback icons map strictly to numeric IDs in game/assets/ai/icon/equip/index.json (0..31).
function fallbackIconForArtifact(slot, subcat) {
  if (slot === 'weapon') {
    if (subcat === 'sword') return 'assets/ai/icon/equip/4.webp';  // great_sword
    if (subcat === 'blade') return 'assets/ai/icon/equip/12.webp'; // crescent_glaive
    return 'assets/ai/icon/equip/20.webp';                         // twin_hook_spear
  }
  if (slot === 'armor') {
    if (subcat === 'robe') return 'assets/ai/icon/equip/28.webp';        // crane_cloak
    if (subcat === 'light_armor') return 'assets/ai/icon/equip/27.webp'; // hard_leather
    return 'assets/ai/icon/equip/29.webp';                               // plate_armor
  }
  if (slot === 'mount') return 'assets/ai/icon/equip/26.webp'; // helmet
  if (slot === 'book') return 'assets/ai/icon/equip/24.webp';  // silk_kerchief
  return 'assets/ai/icon/equip/30.webp';                       // sage_robe
}

// Parse CSV 特效说明 into structured CJK-free effectParams so T-006 items engine consumes real magnitudes.
function parseEffectParams(effect, desc, key) {
  const s = String(desc || '').trim();
  if (effect === 'none') return {};
  const nums = (re) => {
    const m = s.match(re);
    return m ? Number(m[1]) : null;
  };
  const params = {};
  switch (effect) {
    case 'dmg_reduce': {
      const pct = nums(/(\d+)%/);
      if (pct != null) params.dmgReducePct = pct;
      if (s.includes('防重伤')) params.preventSevereWound = true;
      break;
    }
    case 'duel_atk_bonus': params.duelAtkPct = nums(/(\d+)%/); break;
    case 'break_formation': params.breakFormationPct = nums(/(\d+)%/); break;
    case 'morale_shock': params.enemyMoraleDelta = -Math.abs(nums(/(\d+)/)); break;
    case 'command_aura': {
      const atkPct = nums(/\+(\d+)%全军攻/);
      if (atkPct != null) params.armyAtkPct = atkPct;
      const rec = nums(/全军士气恢复\+(\d+)/);
      if (rec != null) params.armyMoraleRecovery = rec;
      if (s.includes('带兵增幅')) params.troopCapAura = true;
      break;
    }
    case 'pierce_armor': params.ignoreArmorPct = nums(/(\d+)%/); break;
    case 'duel_crit_bonus': params.duelCritPct = nums(/(\d+)%/); break;
    case 'cav_charge': params.cavalryDmgPct = nums(/(\d+)%/); break;
    case 'duel_def_bonus': params.duelBlockPct = nums(/(\d+)%/); break;
    case 'bond_boost': params.bondAssistPct = nums(/(\d+)%/); break;
    case 'archer_bonus': params.archerDmgPct = nums(/(\d+)%/); break;
    case 'duel_init_bonus': params.duelInitiative = nums(/(\d+)/); break;
    case 'strat_resist': {
      const resist = nums(/(?:\+(\d+)识破|识破\+(\d+))/);
      const mRes = s.match(/(?:\+(\d+)识破|识破\+(\d+))/);
      if (mRes) params.stratResist = Number(mRes[1] ?? mRes[2]);
      else if (resist != null) params.stratResist = resist;
      const dr = nums(/(\d+)%减伤/);
      if (dr != null) params.dmgReducePct = dr;
      const loy = nums(/忠诚上限\+(\d+)/);
      if (loy != null) params.loyaltyCapBonus = loy;
      break;
    }
    case 'rattan_armor': {
      params.physDmgReducePct = nums(/(\d+)%物理减伤/);
      params.fireDmgTakenPct = nums(/火伤\+(\d+)%/);
      break;
    }
    case 'wound_resist': {
      params.woundRateReducePct = nums(/重伤率-(\d+)%/);
      const dr = nums(/(\d+)%减伤/);
      if (dr != null) params.dmgReducePct = dr;
      break;
    }
    case 'illness_resist': {
      const winRed = nums(/冬病率-(\d+)%/);
      const allRed = nums(/患病率-(\d+)%/);
      if (winRed != null) { params.illnessRateReducePct = winRed; params.winterOnly = true; }
      if (allRed != null) { params.illnessRateReducePct = allRed; params.winterOnly = false; }
      const dr = nums(/(\d+)%减伤/);
      if (dr != null) params.dmgReducePct = dr;
      const crit = nums(/暴击\+(\d+)%/);
      if (crit != null) params.critBonusPct = crit;
      break;
    }
    case 'mount_legend':
    case 'mount_swift':
    case 'mount_fast': {
      params.moveCostDelta = -Math.abs(nums(/移耗-(\d+)/));
      params.duelInitiative = nums(/先手\+(\d+)/);
      params.retreatBonusPct = nums(/撤退\+(\d+)%/);
      break;
    }
    case 'retreat_safe': {
      params.moveCostDelta = -Math.abs(nums(/移耗-(\d+)/));
      const mRet = s.match(/撤退(?:必成)?\+(\d+)%/);
      if (mRet) params.retreatBonusPct = Number(mRet[1]);
      if (s.includes('撤退必成')) params.guaranteedRetreat = true;
      break;
    }
    case 'elephant_crush': {
      params.shockPct = nums(/震慑\+(\d+)%/);
      params.moveCostDelta = 0;
      break;
    }
    case 'book_master': {
      params.stratHitBonus = nums(/全计略命中\+(\d+)/);
      params.stratResist = nums(/识破\+(\d+)/);
      break;
    }
    case 'unlock_qimen': {
      params.unlocks = 'qimen';
      params.stratResist = nums(/识破\+(\d+)/);
      break;
    }
    case 'strat_cd_reduce': {
      params.cooldownDelta = -Math.abs(nums(/冷却-(\d+)/));
      params.stratHitBonus = nums(/命中\+(\d+)/);
      break;
    }
    case 'weather_boost': {
      params.elementDmgPct = nums(/威力\+(\d+)%/);
      params.scope = s.includes('妖术') ? 'arcane_fire_water' : 'wind_fire_water';
      break;
    }
    case 'strat_hit_bonus': {
      params.stratHitBonus = nums(/命中\+(\d+)/);
      const res = nums(/识破\+(\d+)/);
      if (res != null) params.stratResist = res;
      if (s.includes('士气稳固')) params.moraleSteady = true;
      break;
    }
    case 'morale_boost': {
      params.startMoraleBonus = nums(/开战士气\+(\d+)/);
      const hit = nums(/命中\+(\d+)/);
      if (hit != null) params.stratHitBonus = hit;
      if (s.includes('魅力光环')) params.chaAura = true;
      break;
    }
    case 'diplo_bonus': {
      const m = s.match(/\+(\d+)/);
      if (m) params.diploHitBonus = Number(m[1]);
      params.scope = s.includes('离间') ? 'diplo_sow' : 'diplo_recruit';
      break;
    }
    case 'med_aura': params.cityRecoveryPct = nums(/\+(\d+)%/); break;
    case 'siege_def_bonus': params.siegeDefPct = nums(/\+(\d+)%/); break;
    case 'pol_dev_bonus': {
      params.devOutputPct = nums(/\+(\d+)%/);
      params.scope = s.includes('治安/开发') ? 'order_dev'
        : s.includes('商业/农业') ? 'com_agr'
        : s.includes('商业产出') ? 'commerce'
        : s.includes('治安产出') ? 'order'
        : 'all_domestic';
      break;
    }
    case 'imperial_aura': {
      params.factionLoyaltyCapBonus = nums(/全势力忠诚上限\+(\d+)/);
      params.diploHitBonus = nums(/外交\+(\d+)/);
      break;
    }
    case 'pol_aura': {
      params.cityDevPct = nums(/所在城开发\+(\d+)%/);
      params.cityLoyaltyCapBonus = nums(/忠诚上限\+(\d+)/);
      break;
    }
    case 'loy_aura': {
      const val = nums(/忠诚上限\+(\d+)/);
      if (s.includes('所在城')) params.cityLoyaltyCapBonus = val;
      else params.selfLoyaltyCapBonus = val;
      break;
    }
    default:
      throw new Error(`Unhandled effect "${effect}" for item ${key}`);
  }
  const entries = Object.entries(params);
  if (!entries.length || entries.some(([, v]) => v === null || Number.isNaN(v))) {
    throw new Error(`Failed to parse effectParams for ${key} (${effect}: "${s}") -> ${JSON.stringify(params)}`);
  }
  return params;
}

function assertNoCjkDeep(value, pathLabel) {
  if (Array.isArray(value)) {
    value.forEach((v, i) => assertNoCjkDeep(v, `${pathLabel}[${i}]`));
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (CJK.test(k)) throw new Error(`CJK found in JSON key ${pathLabel}.${k}`);
      assertNoCjkDeep(v, `${pathLabel}.${k}`);
    }
  } else if (typeof value === 'string' && CJK.test(value)) {
    throw new Error(`CJK found in JSON value at ${pathLabel}: ${value}`);
  }
}

function writeJson(filePath, data) {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(data, null, 1)}\n`, 'utf8');
}

export function buildAll() {
  const citiesCsv = parseCsv(join(DRAFT_DIR, 'draft-cities.csv'));
  const officersCsv = parseCsv(join(DRAFT_DIR, 'draft-officers.csv'));
  const itemsCsv = parseCsv(join(DRAFT_DIR, 'draft-items.csv'));
  const relationsCsv = parseCsv(join(DRAFT_DIR, 'draft-relations.csv'));

  const legacyData = JSON.parse(readFileSync(join(GAME_DIR, 'data/game-data.json'), 'utf8'));
  const portraitIndex = new Set(JSON.parse(readFileSync(join(GAME_DIR, 'assets/ai/portraits/index.json'), 'utf8')));
  const legacyZhOfficers = JSON.parse(readFileSync(join(LOCALES_DIR, 'zh-Hans/officer.json'), 'utf8'));
  const legacyEnOfficers = JSON.parse(readFileSync(join(LOCALES_DIR, 'en/officer.json'), 'utf8'));
  const legacyJaOfficers = JSON.parse(readFileSync(join(LOCALES_DIR, 'ja/officer.json'), 'utf8'));

  // 1. Meta
  const meta = {
    ruleset: 'reboot',
    schemaVersion: 1,
    none: -1,
    baseMax: 150,
    effMax: 250,
    qualCaps: { S: 150, A: 135, B: 120, C: 105, D: 90 },
    garrisonCap: { formal: 15, pass: 8 },
    battleCap: 10,
    troopCapMin: 1000,
    troopCapMax: 15000,
    troopCapLeadScale: 30,
    officeRanks: OFFICE_RANKS.map(({ zh: _zh, en: _en, ja: _ja, ...rest }) => rest),
    unificationTalentRatio: 0.55,
    talentFailureRatio: 0.12,
    talentFailureFloor: 30,
    itemTierBudgets: {
      standard: { maxSingle: 6, maxTotal: 6 },
      fine: { maxSingle: 10, maxTotal: 12 },
      rare: { maxSingle: 15, maxTotal: 18 },
      mythic: { maxSingle: 20, maxTotal: 26 },
    },
  };

  // 2. Provinces
  const provByZh = new Map();
  const provinces = PROVINCE_DEFS.map((p, id) => {
    const rec = { id, key: p.key, cities: [] };
    provByZh.set(p.zh, rec);
    return rec;
  });

  // 3. Factions lookup
  const factionByZh = new Map();
  const factionByKey = new Map();
  for (const f of FACTION_DEFS) {
    factionByZh.set(f.zh, f);
    factionByKey.set(f.key, f);
  }

  // 4. Cities (two-pass for road IDs)
  const cityByZh = new Map();
  const cityByKey = new Map();
  for (const row of citiesCsv) {
    const id = Number(row.ID);
    cityByZh.set(row['名称'], { id, key: row.key });
    cityByKey.set(row.key, { id, key: row.key });
  }

  const cities = citiesCsv.map((row, idx) => {
    const id = Number(row.ID);
    if (id !== idx) throw new Error(`City ID sequence mismatch at row ${idx}: got ${id}`);
    const prov = provByZh.get(row['所属州']);
    if (!prov) throw new Error(`Unknown province "${row['所属州']}" for city ${row.key}`);
    prov.cities.push(id);

    const tier = CITY_TIER_MAP[row['类型']];
    if (!tier) throw new Error(`Unknown city tier "${row['类型']}" for city ${row.key}`);
    const terrain = CITY_TERRAIN_MAP[row['地形']];
    if (!terrain) throw new Error(`Unknown terrain "${row['地形']}" for city ${row.key}`);

    const facZh = row['189初始势力'];
    const initFaction = facZh === '无主' ? -1 : factionByZh.get(facZh)?.id;
    if (initFaction === undefined) throw new Error(`Unknown city faction "${facZh}" for city ${row.key}`);

    const roads = row['邻接道路']
      .split('/')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((nbZh) => {
        const nb = cityByZh.get(nbZh);
        if (!nb) throw new Error(`Unknown road neighbor "${nbZh}" on city ${row.key}`);
        return nb.id;
      })
      .sort((a, b) => a - b);

    return {
      id,
      key: row.key,
      province: prov.id,
      tier,
      isPass: tier === 'pass',
      lon: Number(row['经度']),
      lat: Number(row['纬度']),
      terrain,
      facilities: {
        weaponShop: row['武器店'] === '有',
        market: row['市集'] === '有',
        clinic: row['医馆'] === '有',
      },
      init: {
        faction: initFaction,
        commerce: Number(row['商业']),
        agriculture: Number(row['农业']),
        flood: Number(row['治水']),
        order: Number(row['治安']),
        defense: Number(row['城防']),
        pop: Number(row['人口']),
        manpower: Number(row['兵役']),
        gold: Number(row['金']),
        rice: Number(row['米']),
      },
      roads,
    };
  });

  // 5. Officers
  const officerByKey = new Map();
  const officerByZh = new Map();
  const officers = officersCsv.map((row, idx) => {
    const id = Number(row.ID);
    if (id !== idx) throw new Error(`Officer ID sequence mismatch at row ${idx}: got ${id}`);
    const source = OFFICER_SOURCE_MAP[row['来源']];
    if (!source) throw new Error(`Unknown officer source "${row['来源']}" for ${row.key}`);

    let legacyId = null;
    let portraitKey;
    if (source === 'migrated') {
      const leg = legacyData.officers[id];
      if (!leg || leg.key !== row.key) {
        throw new Error(`Legacy officer mismatch at id ${id}: csv=${row.key}, legacy=${leg?.key}`);
      }
      legacyId = leg.id;
      if (!portraitIndex.has(legacyId)) {
        throw new Error(`Legacy portrait ${legacyId} missing from portraits/index.json`);
      }
      portraitKey = `portrait_${legacyId}`;
    } else {
      const addedMeta = ADDED_OFFICER_META[row.key];
      if (!addedMeta) throw new Error(`Missing ADDED_OFFICER_META for added officer ${row.key}`);
      if (!portraitIndex.has(addedMeta.fallbackLegacyId)) {
        throw new Error(`Invalid fallbackLegacyId ${addedMeta.fallbackLegacyId} for ${row.key}`);
      }
      portraitKey = `portrait_${addedMeta.fallbackLegacyId}`;
    }

    const entryMode = OFFICER_ENTRY_MAP[row['登场方式']];
    if (!entryMode) throw new Error(`Unknown entryMode "${row['登场方式']}" for ${row.key}`);
    const army = OFFICER_ARMY_MAP[row['兵种']];
    if (!army) throw new Error(`Unknown army "${row['兵种']}" for ${row.key}`);

    const facZh = row['189势力'];
    const initFaction = facZh === '在野' ? -1 : factionByZh.get(facZh)?.id;
    if (initFaction === undefined) throw new Error(`Unknown officer faction "${facZh}" for ${row.key}`);

    let initCity = null;
    if (row['所在城']) {
      const c = cityByZh.get(row['所在城']);
      if (!c) throw new Error(`Unknown officer city "${row['所在城']}" for ${row.key}`);
      initCity = c.id;
    } else if (entryMode !== 'auto_join') {
      throw new Error(`Officer ${row.key} (${entryMode}) missing city`);
    }

    const initOfficeRank = OFFICE_ZH_TO_RANK.get(row['初始官职']);
    if (initOfficeRank === undefined) throw new Error(`Unknown office "${row['初始官职']}" for ${row.key}`);

    const rec = {
      id,
      key: row.key,
      source,
      legacyId,
      portraitKey,
      entryMode,
      appearYear: Number(row['登场年']),
      deathYear: Number(row['卒年']),
      army,
      base: {
        war: Number(row['武力']),
        lead: Number(row['统率']),
        int: Number(row['智谋']),
        pol: Number(row['政务']),
        cha: Number(row['魅力']),
        luck: Number(row['运气']),
      },
      qual: {
        war: row['武资'],
        lead: row['统资'],
        int: row['智资'],
        pol: row['政资'],
        cha: row['魅资'],
        luck: row['运资'],
      },
      initOfficeRank,
      initSoldiers: Number(row['初始兵力']),
      initTroopCap: Number(row['带兵上限']),
      initFaction,
      initCity,
    };
    officerByKey.set(rec.key, rec);
    if (!officerByZh.has(row['姓名'])) officerByZh.set(row['姓名'], rec);
    return rec;
  });

  // 6. Factions (populated with ruler id, capital id, cities, successors)
  const factions = FACTION_DEFS.map((f) => {
    const ruler = officerByKey.get(f.rulerKey);
    if (!ruler) throw new Error(`Missing ruler ${f.rulerKey} for faction ${f.key}`);
    const capital = cityByKey.get(f.capitalKey);
    if (!capital) throw new Error(`Missing capital ${f.capitalKey} for faction ${f.key}`);
    const facCities = cities.filter((c) => c.init.faction === f.id).map((c) => c.id);

    const members = officers.filter((o) => o.initFaction === f.id && o.id !== ruler.id);
    const memberIds = new Set(members.map((m) => m.id));
    const successors = [];
    for (const sk of f.preferredSuccessors) {
      const so = officerByKey.get(sk);
      if (so && memberIds.has(so.id) && !successors.includes(so.id)) successors.push(so.id);
    }
    const remaining = members
      .filter((m) => !successors.includes(m.id))
      .sort((a, b) => {
        const modeA = a.entryMode === 'starting' ? 0 : 1;
        const modeB = b.entryMode === 'starting' ? 0 : 1;
        if (modeA !== modeB) return modeA - modeB;
        if (b.initOfficeRank !== a.initOfficeRank) return b.initOfficeRank - a.initOfficeRank;
        if (b.base.lead !== a.base.lead) return b.base.lead - a.base.lead;
        if (b.base.cha !== a.base.cha) return b.base.cha - a.base.cha;
        return a.id - b.id;
      });
    for (const m of remaining) {
      if (successors.length >= 4) break;
      successors.push(m.id);
    }

    return {
      id: f.id,
      key: f.key,
      ruler: ruler.id,
      color: f.color,
      capital: capital.id,
      cities: facCities,
      successors,
    };
  });

  // 7. Items
  const items = itemsCsv.map((row, idx) => {
    const id = Number(row.ID);
    if (id !== idx) throw new Error(`Item ID sequence mismatch at row ${idx}: got ${id}`);
    const system = ITEM_SYSTEM_MAP[row['体系']];
    const slot = ITEM_SLOT_MAP[row['槽位']];
    const subcat = ITEM_SUBCAT_MAP[row['子分类']];
    const tier = ITEM_TIER_MAP[row['品质']];
    const ownerType = ITEM_OWNER_MAP[row['初始归属方式']];
    if (!system) throw new Error(`Unknown item system "${row['体系']}" on ${row.key}`);
    if (!slot) throw new Error(`Unknown item slot "${row['槽位']}" on ${row.key}`);
    if (!subcat) throw new Error(`Unknown item subcat "${row['子分类']}" on ${row.key}`);
    if (!tier) throw new Error(`Unknown item tier "${row['品质']}" on ${row.key}`);
    if (!ownerType) throw new Error(`Unknown item ownerType "${row['初始归属方式']}" on ${row.key}`);

    let ownerTarget = null;
    if (ownerType === 'officer') {
      const off = officerByZh.get(row['归属目标']);
      if (!off) throw new Error(`Unknown officer owner "${row['归属目标']}" on item ${row.key}`);
      ownerTarget = off.id;
    } else if (ownerType === 'vault' || ownerType === 'hidden_city') {
      const c = cityByZh.get(row['归属目标']);
      if (!c) throw new Error(`Unknown city owner "${row['归属目标']}" on item ${row.key}`);
      ownerTarget = c.id;
    }

    const legacyIds = row['原版32件映射ID']
      ? row['原版32件映射ID'].split('/').map((s) => s.trim()).filter(Boolean).map(Number)
      : [];

    const effect = row['特效枚举'] || 'none';
    if (!ITEM_EFFECT_LOCALE[effect]) {
      throw new Error(`Missing ITEM_EFFECT_LOCALE for effect "${effect}" on ${row.key}`);
    }
    const effectParams = parseEffectParams(effect, row['特效说明'], row.key);

    return {
      id,
      key: row.key,
      system,
      slot,
      subcat,
      tier,
      price: Number(row['商店价格']),
      stats: {
        war: Number(row['武力+']),
        lead: Number(row['统率+']),
        int: Number(row['智谋+']),
        pol: Number(row['政务+']),
        cha: Number(row['魅力+']),
        luck: Number(row['运气+']),
      },
      effect,
      effectParams,
      ownerType,
      ownerTarget,
      legacyIds,
    };
  });

  // 7b. Recompute each officer's initTroopCap using effective leadership (base.lead + equipped starting artifacts' lead)
  // per SPEC-office.md: troopCap = clamp(1000, 15000, round((officeBase(rank) + effLead * 30) / 1000) * 1000).
  const equippedLeadBonus = new Map();
  for (const it of items) {
    if (it.ownerType === 'officer' && it.stats.lead) {
      equippedLeadBonus.set(it.ownerTarget, (equippedLeadBonus.get(it.ownerTarget) || 0) + it.stats.lead);
    }
  }
  for (const o of officers) {
    const officeBase = meta.officeRanks[o.initOfficeRank]?.baseTroops ?? 1000;
    const effLead = o.base.lead + (equippedLeadBonus.get(o.id) || 0);
    o.initTroopCap = Math.max(
      meta.troopCapMin,
      Math.min(meta.troopCapMax, Math.round((officeBase + effLead * meta.troopCapLeadScale) / 1000) * 1000),
    );
  }

  // 8. Relations
  const relations = relationsCsv.map((row, idx) => {
    const id = Number(row.ID);
    if (id !== idx) throw new Error(`Relation ID sequence mismatch at row ${idx}: got ${id}`);
    const aOff = officerByKey.get(row['武将A_key']);
    const bOff = officerByKey.get(row['武将B_key']);
    if (!aOff) throw new Error(`Unknown relation officer A "${row['武将A_key']}"`);
    if (!bOff) throw new Error(`Unknown relation officer B "${row['武将B_key']}"`);
    const type = row['关系类型'];
    if (!RELATION_LOCALE[type]) throw new Error(`Unknown relation type "${type}"`);
    const loyaltyMod = Number(row['忠诚上限修正(君臣同阵营)']);
    if (!Number.isInteger(loyaltyMod)) throw new Error(`Invalid loyaltyMod on relation ${id}`);
    return {
      id,
      a: aOff.id,
      b: bOff.id,
      aKey: aOff.key,
      bKey: bOff.key,
      type,
      loyaltyMod,
    };
  });

  // 9. Scenario: 189_coalition
  const totalOfficers = officers.length;
  const talentFailureThreshold = Math.max(
    meta.talentFailureFloor,
    Math.floor(totalOfficers * meta.talentFailureRatio),
  );
  const scenario189 = {
    id: '189_coalition',
    year: 189,
    month: 0,
    ruleset: 'reboot',
    schemaVersion: 1,
    factions: factions.map((f) => {
      const ownedCities = cities.filter((c) => c.init.faction === f.id);
      const formalCityCount = ownedCities.filter((c) => !c.isPass).length;
      const passCount = ownedCities.filter((c) => c.isPass).length;
      return {
        id: f.id,
        key: f.key,
        ruler: f.ruler,
        capital: f.capital,
        cities: f.cities,
        formalCityCount,
        passCount,
      };
    }),
    cityControl: cities.map((c) => ({
      cityId: c.id,
      cityKey: c.key,
      faction: c.init.faction,
      isPass: c.isPass,
    })),
    startingOfficers: officers
      .filter((o) => o.entryMode === 'starting')
      .map((o) => ({
        officerId: o.id,
        key: o.key,
        faction: o.initFaction,
        city: o.initCity,
        officeRank: o.initOfficeRank,
        soldiers: o.initSoldiers,
        troopCap: o.initTroopCap,
      })),
    autoJoinQueue: officers
      .filter((o) => o.entryMode === 'auto_join')
      .map((o) => ({
        officerId: o.id,
        key: o.key,
        faction: o.initFaction,
        appearYear: o.appearYear,
      }))
      .sort((a, b) => a.appearYear - b.appearYear || a.officerId - b.officerId),
    startingItems: items
      .filter((it) => it.system === 'artifact')
      .map((it) => ({
        itemId: it.id,
        key: it.key,
        slot: it.slot,
        ownerType: it.ownerType,
        ownerTarget: it.ownerTarget,
      })),
    diplomacy: [],
    rules: {
      totalOfficers,
      unificationTalentRatio: meta.unificationTalentRatio,
      unificationTalentDenominator: Math.floor(totalOfficers * meta.unificationTalentRatio),
      talentFailureRatio: meta.talentFailureRatio,
      talentFailureFloor: meta.talentFailureFloor,
      talentFailureThreshold,
    },
  };

  // 10. Missing-art manifest
  const missingOfficers = officers
    .filter((o) => o.source === 'added')
    .map((o) => {
      const addedMeta = ADDED_OFFICER_META[o.key];
      const fallbackOff = officers[addedMeta.fallbackLegacyId];
      return {
        id: o.id,
        key: o.key,
        portraitKey: o.portraitKey,
        fallbackLegacyOfficerId: addedMeta.fallbackLegacyId,
        fallbackLegacyOfficerKey: fallbackOff.key,
        fallbackPortrait: `assets/ai/portraits/${addedMeta.fallbackLegacyId}.webp`,
      };
    });

  const missingPasses = cities
    .filter((c) => c.isPass)
    .map((c) => ({
      id: c.id,
      key: c.key,
      terrain: c.terrain,
      fallbackIcon: 'assets/ai/citygate/gate.webp',
    }));

  const missingArtifacts = items
    .filter((it) => it.system === 'artifact' && it.legacyIds.length === 0)
    .map((it) => ({
      id: it.id,
      key: it.key,
      slot: it.slot,
      subcat: it.subcat,
      tier: it.tier,
      fallbackIcon: fallbackIconForArtifact(it.slot, it.subcat),
    }));

  const missingArtManifest = {
    schemaVersion: 1,
    ruleset: 'reboot',
    summary: {
      addedOfficers: missingOfficers.length,
      passes: missingPasses.length,
      artifacts: missingArtifacts.length,
      totalMissing: missingOfficers.length + missingPasses.length + missingArtifacts.length,
    },
    officers: missingOfficers,
    passes: missingPasses,
    artifacts: missingArtifacts,
  };

  // Guard: zero CJK anywhere in data/reboot/**/*.json
  const dataOutputs = {
    'meta.json': meta,
    'provinces.json': provinces,
    'cities.json': cities,
    'factions.json': factions,
    'officers.json': officers,
    'items.json': items,
    'relations.json': relations,
    'scenarios/189_coalition.json': scenario189,
    'missing-art-manifest.json': missingArtManifest,
  };
  for (const [rel, payload] of Object.entries(dataOutputs)) {
    assertNoCjkDeep(payload, rel);
  }

  // 11. Build tri-lingual locale tables (9 namespaces x 3 locales)
  const locales = {
    'zh-Hans': {},
    en: {},
    ja: {},
  };
  const NAMESPACES = [
    'reboot_provinces',
    'reboot_cities',
    'reboot_factions',
    'reboot_officers',
    'reboot_items',
    'reboot_scenarios',
    'reboot_offices',
    'reboot_item_effects',
    'reboot_relations',
  ];
  for (const loc of Object.keys(locales)) {
    for (const ns of NAMESPACES) locales[loc][ns] = {};
  }

  // Provinces
  for (const p of PROVINCE_DEFS) {
    locales['zh-Hans'].reboot_provinces[`reboot_provinces.${p.key}`] = p.zh;
    locales.en.reboot_provinces[`reboot_provinces.${p.key}`] = p.en;
    locales.ja.reboot_provinces[`reboot_provinces.${p.key}`] = p.ja;
  }

  // Cities
  for (const row of citiesCsv) {
    const loc = CITY_LOCALE[row.key];
    if (!loc) throw new Error(`Missing CITY_LOCALE for city ${row.key}`);
    locales['zh-Hans'].reboot_cities[`reboot_cities.${row.key}`] = row['名称'];
    locales.en.reboot_cities[`reboot_cities.${row.key}`] = loc.en;
    locales.ja.reboot_cities[`reboot_cities.${row.key}`] = loc.ja;
  }

  // Factions
  for (const f of FACTION_DEFS) {
    locales['zh-Hans'].reboot_factions[`reboot_factions.${f.key}`] = f.zh;
    locales.en.reboot_factions[`reboot_factions.${f.key}`] = f.en;
    locales.ja.reboot_factions[`reboot_factions.${f.key}`] = f.ja;
  }

  // Officers
  for (const row of officersCsv) {
    const key = row.key;
    const isMigrated = row['来源'] === '原版迁移';
    if (isMigrated) {
      const legacyKey = `officer.${key}`;
      const zh = legacyZhOfficers[legacyKey];
      const en = legacyEnOfficers[legacyKey];
      const ja = legacyJaOfficers[legacyKey];
      if (!zh || !en || !ja) {
        throw new Error(`Missing legacy tri-lingual officer name for ${legacyKey}`);
      }
      if (zh !== row['姓名']) {
        throw new Error(`Legacy zh officer name mismatch for ${key}: csv=${row['姓名']}, locale=${zh}`);
      }
      locales['zh-Hans'].reboot_officers[`reboot_officers.${key}`] = zh;
      locales.en.reboot_officers[`reboot_officers.${key}`] = en;
      locales.ja.reboot_officers[`reboot_officers.${key}`] = ja;
    } else {
      const addedMeta = ADDED_OFFICER_META[key];
      if (!addedMeta) throw new Error(`Missing ADDED_OFFICER_META for ${key}`);
      locales['zh-Hans'].reboot_officers[`reboot_officers.${key}`] = row['姓名'];
      locales.en.reboot_officers[`reboot_officers.${key}`] = addedMeta.en;
      locales.ja.reboot_officers[`reboot_officers.${key}`] = addedMeta.ja;
    }
  }

  // Items
  for (const row of itemsCsv) {
    const loc = ITEM_LOCALE[row.key];
    if (!loc) throw new Error(`Missing ITEM_LOCALE for item ${row.key}`);
    locales['zh-Hans'].reboot_items[`reboot_items.${row.key}`] = row['名称'];
    locales.en.reboot_items[`reboot_items.${row.key}`] = loc.en;
    locales.ja.reboot_items[`reboot_items.${row.key}`] = loc.ja;
  }

  // Scenarios
  for (const [sid, s] of Object.entries(SCENARIO_LOCALE)) {
    locales['zh-Hans'].reboot_scenarios[`reboot_scenarios.${sid}`] = s.zh;
    locales.en.reboot_scenarios[`reboot_scenarios.${sid}`] = s.en;
    locales.ja.reboot_scenarios[`reboot_scenarios.${sid}`] = s.ja;
    locales['zh-Hans'].reboot_scenarios[`reboot_scenarios.${sid}.desc`] = s.desc.zh;
    locales.en.reboot_scenarios[`reboot_scenarios.${sid}.desc`] = s.desc.en;
    locales.ja.reboot_scenarios[`reboot_scenarios.${sid}.desc`] = s.desc.ja;
  }

  // Offices
  for (const r of OFFICE_RANKS) {
    locales['zh-Hans'].reboot_offices[`reboot_offices.${r.rankKey}`] = r.zh;
    locales.en.reboot_offices[`reboot_offices.${r.rankKey}`] = r.en;
    locales.ja.reboot_offices[`reboot_offices.${r.rankKey}`] = r.ja;
  }

  // Item effects
  for (const [effKey, loc] of Object.entries(ITEM_EFFECT_LOCALE)) {
    locales['zh-Hans'].reboot_item_effects[`reboot_item_effects.${effKey}`] = loc.zh;
    locales.en.reboot_item_effects[`reboot_item_effects.${effKey}`] = loc.en;
    locales.ja.reboot_item_effects[`reboot_item_effects.${effKey}`] = loc.ja;
  }

  // Relations
  for (const [typeKey, loc] of Object.entries(RELATION_LOCALE)) {
    locales['zh-Hans'].reboot_relations[`reboot_relations.${typeKey}`] = loc.zh;
    locales.en.reboot_relations[`reboot_relations.${typeKey}`] = loc.en;
    locales.ja.reboot_relations[`reboot_relations.${typeKey}`] = loc.ja;
    locales['zh-Hans'].reboot_relations[`reboot_relations.${typeKey}.battle`] = loc.battle.zh;
    locales.en.reboot_relations[`reboot_relations.${typeKey}.battle`] = loc.battle.en;
    locales.ja.reboot_relations[`reboot_relations.${typeKey}.battle`] = loc.battle.ja;
    locales['zh-Hans'].reboot_relations[`reboot_relations.${typeKey}.skirmish`] = loc.skirmish.zh;
    locales.en.reboot_relations[`reboot_relations.${typeKey}.skirmish`] = loc.skirmish.en;
    locales.ja.reboot_relations[`reboot_relations.${typeKey}.skirmish`] = loc.skirmish.ja;
  }

  // Guard: zero CJK in English locales, exact key parity across all 3 locales
  for (const ns of NAMESPACES) {
    const zhKeys = Object.keys(locales['zh-Hans'][ns]);
    for (const loc of ['en', 'ja']) {
      const keys = Object.keys(locales[loc][ns]);
      if (keys.length !== zhKeys.length || keys.some((k, i) => k !== zhKeys[i])) {
        throw new Error(`Locale key mismatch in ${loc}/${ns}.json`);
      }
    }
    for (const [k, v] of Object.entries(locales.en[ns])) {
      if (CJK.test(v)) throw new Error(`CJK/full-width char in en/${ns}.json at ${k}: ${v}`);
    }
  }

  // Write data files
  for (const [rel, payload] of Object.entries(dataOutputs)) {
    writeJson(join(OUT_DATA_DIR, rel), payload);
  }

  // Write locale files in exact i18n_build.mjs layout() format
  for (const loc of ['zh-Hans', 'en', 'ja']) {
    for (const ns of NAMESPACES) {
      const file = join(LOCALES_DIR, loc, `${ns}.json`);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, layout(locales[loc][ns]), 'utf8');
    }
  }

  return {
    counts: {
      provinces: provinces.length,
      cities: cities.length,
      formalCities: cities.filter((c) => !c.isPass).length,
      passes: cities.filter((c) => c.isPass).length,
      factions: factions.length,
      officers: officers.length,
      migratedOfficers: officers.filter((o) => o.source === 'migrated').length,
      addedOfficers: officers.filter((o) => o.source === 'added').length,
      items: items.length,
      standardItems: items.filter((i) => i.system === 'standard').length,
      artifacts: items.filter((i) => i.system === 'artifact').length,
      relations: relations.length,
      missingArt: missingArtManifest.summary.totalMissing,
    },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const { counts } = buildAll();
  console.log(
    `Built game/data/reboot/ and 27 locale tables: `
    + `${counts.provinces} provinces, ${counts.cities} cities (${counts.formalCities} formal + ${counts.passes} passes), `
    + `${counts.factions} factions, ${counts.officers} officers (${counts.migratedOfficers} migrated + ${counts.addedOfficers} added), `
    + `${counts.items} items (${counts.standardItems} std + ${counts.artifacts} artifacts), `
    + `${counts.relations} relations, ${counts.missingArt} missing-art entries.`,
  );
}
