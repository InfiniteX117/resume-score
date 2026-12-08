/**
 * 数据生成脚本：生成全量院校清单 data/schools.ts。
 *
 * 数据分工（重要）：
 * - 985 / 211 / 双一流 用**官方名单**：985 与「非 211 的双一流」是下面硬编码的常量，
 *   211 每次运行从教育部 2005 年名单页（HTML 表格）在线抓取；接口自报的
 *   f985 / f211 / dual_class 字段自相矛盾（is_dual_class=1 返回 164 条），一律不用。
 * - 全部院校名称、省份、办学层次（本/专科）、办学性质（公办/民办/中外合作）用掌上高考（eol）接口。
 * - 一本 / 二本：教育部从未发布名单，按「大学 → 一本、学院 → 二本、职业本科 → 二本、白名单单科强校 → 一本」
 *   推算，全部标 approximate，页面提示可按实际批次手动改。
 *
 * 运行：node scripts/build-schools.ts
 */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { SchoolRecord, SchoolTier } from '../lib/scoring/types.ts';
import { SCHOOLS as EXISTING } from '../data/schools.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * 中国教育在线转载的《全国普通高等学校名单》（教育部 2024-06-20 版，2868 所）。
 *
 * 为什么不用掌上高考的 JSON 接口：那个接口限流很凶（code=1069），每页还要 30 条翻 100 页，
 * 跑一次要几分钟且经常中途失败。这张静态表格一次请求拿全，字段也够用：
 * 序号 | 学校名称 | 学校标识码 | 主管部门 | 所在地 | 办学层次 | 备注。
 */
const EOL_LIST_URL = 'https://www.eol.cn/m/gaokao/202406/t20240622_2618304.shtml';

/** 教育部名单的实际规模，用来校验抓下来的是完整表格而不是残缺页面。 */
const EXPECTED_TOTAL = 2868;
const EXPECTED_BACHELOR = 1308;

/** 校名是「学院」，但实际为一本 / 特殊单科强校。 */
const COLLEGE_WHITELIST = new Set([
  '外交学院',
  '国际关系学院',
  '中央美术学院',
  '中国美术学院',
  '中央戏剧学院',
  '上海戏剧学院',
  '北京电影学院',
  '中央音乐学院',
  '上海音乐学院',
  '中国音乐学院',
  '北京舞蹈学院',
  '中国戏曲学院',
  '上海海关学院',
  '中央司法警官学院',
  '北京电子科技学院',
  '中国消防救援学院',
]);

const OFFICIAL_TIERS: SchoolTier[] = ['c9', 'project985', 'project211', 'doubleFirstClass'];

interface EolItem {
  name: string;
  province_name?: string;
  level_name?: string;
  nature_name?: string;
}

const stripTags = (html: string): string =>
  html
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

const PROVINCE_HEADER = /^(北京|天津|河北|山西|内蒙古|辽宁|吉林|黑龙江|上海|江苏|浙江|安徽|福建|江西|山东|河南|湖北|湖南|广东|广西|海南|重庆|四川|贵州|云南|西藏|陕西|甘肃|青海|宁夏|新疆)[省市自治区]*（\d+所）$/;

const collectAll = async (): Promise<EolItem[]> => {
  const response = await fetch(EOL_LIST_URL, {
    signal: AbortSignal.timeout(40000),
    headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
  });
  if (!response.ok) throw new Error(`名单页抓取失败：HTTP ${response.status}`);
  const html = Buffer.from(await response.arrayBuffer()).toString('utf8');
  const rows = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map((match) =>
    [...(match[1] ?? '').matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((cell) => stripTags(cell[1] ?? '')),
  );

  const items: EolItem[] = [];
  let province = '';
  for (const cells of rows) {
    if (cells.length === 1 && cells[0]) {
      const header = PROVINCE_HEADER.exec(cells[0]);
      if (header?.[1]) province = header[1];
      continue;
    }
    if (cells.length < 7 || !/^\d+$/.test(cells[0] ?? '')) continue;
    const [, name, , , location, level, remark] = cells;
    if (!name) continue;
    const item: EolItem = {
      name,
      province_name: location || province || undefined,
      level_name: level || undefined,
    };
    if ((remark ?? '').includes('民办')) item.nature_name = '民办';
    else if ((remark ?? '').includes('中外合作')) item.nature_name = '中外合作办学';
    else item.nature_name = '公办';
    items.push(item);
  }

  const bachelor = items.filter((item) => (item.level_name ?? '') === '本科').length;
  if (items.length !== EXPECTED_TOTAL || bachelor !== EXPECTED_BACHELOR) {
    throw new Error(
      `名单规模不对：共 ${items.length} 所（应 ${EXPECTED_TOTAL}）、本科 ${bachelor} 所（应 ${EXPECTED_BACHELOR}）；页面可能改版了`,
    );
  }
  return items;
};

/* ============================================================================
 * 官方名单：三份硬编码 + 一份在线抓取，拼出 985 / 211 / 双一流。
 *
 * 为什么不从「人工库里已有的档次」反推：那种做法一旦中间文件被污染就永远对不上，
 * 而且没法验证。这里改成「名单是常量，档次是名单的函数」，每次跑都重新校验数量。
 * ========================================================================== */

const C9 = [
  '北京大学',
  '清华大学',
  '复旦大学',
  '上海交通大学',
  '浙江大学',
  '中国科学技术大学',
  '南京大学',
  '西安交通大学',
  '哈尔滨工业大学',
] as const;

/** 985 工程 39 所（含 4 个 C9 之外的…准确说 C9 是 985 的子集，这里要求正好 39 个名字）。 */
const OFFICIAL_985 = [
  '北京大学',
  '中国人民大学',
  '清华大学',
  '北京航空航天大学',
  '北京理工大学',
  '中国农业大学',
  '北京师范大学',
  '中央民族大学',
  '南开大学',
  '天津大学',
  '大连理工大学',
  '东北大学',
  '吉林大学',
  '哈尔滨工业大学',
  '复旦大学',
  '同济大学',
  '上海交通大学',
  '华东师范大学',
  '南京大学',
  '东南大学',
  '浙江大学',
  '中国科学技术大学',
  '厦门大学',
  '山东大学',
  '中国海洋大学',
  '武汉大学',
  '华中科技大学',
  '湖南大学',
  '中南大学',
  '中山大学',
  '华南理工大学',
  '四川大学',
  '重庆大学',
  '电子科技大学',
  '西安交通大学',
  '西北工业大学',
  '西北农林科技大学',
  '兰州大学',
  '国防科学技术大学',
] as const;

/**
 * 非 211 的双一流 32 所（第二轮名单口径）。
 *
 * 教育部 147 所口径不含「中国科学院大学」（它不是高考招生的普通本科高校），
 * 本库里把它一并按双一流收录，所以双一流合计 148 个名字，其中非 211 的是 32 个。
 */
const DFC_EXTRA = [
  '中国科学院大学',
  '北京协和医学院',
  '首都师范大学',
  '外交学院',
  '中国人民公安大学',
  '中国音乐学院',
  '中央美术学院',
  '中央戏剧学院',
  '天津工业大学',
  '天津中医药大学',
  '山西大学',
  '上海科技大学',
  '上海海洋大学',
  '上海中医药大学',
  '上海体育大学',
  '上海音乐学院',
  '南京邮电大学',
  '南京信息工程大学',
  '南京医科大学',
  '南京中医药大学',
  '南京林业大学',
  '中国美术学院',
  '河南大学',
  '湘潭大学',
  '华南农业大学',
  '南方科技大学',
  '广州医科大学',
  '广州中医药大学',
  '西南石油大学',
  '成都理工大学',
  '成都中医药大学',
  '宁波大学',
] as const;

/** 教育部 2005 年公布的 211 名单页（HTML 表格，112 个单位）。 */
const MOE_211_URL = 'http://www.moe.gov.cn/srcsite/A22/s7065/200512/t20051223_82762.html';

/** 名单里按部门合并、现实中两个独立招生的校区。 */
const CAMPUS_VARIANTS: Record<string, string[]> = {
  华北电力大学: ['华北电力大学（保定）', '华北电力大学（北京）'],
  中国石油大学: ['中国石油大学（北京）', '中国石油大学（华东）'],
  中国地质大学: ['中国地质大学（武汉）', '中国地质大学（北京）'],
  中国矿业大学: ['中国矿业大学', '中国矿业大学（北京）'],
};

/** 名单用旧称、院校已改名的映射。 */
const RENAMES: Record<string, string> = {
  第二军医大学: '海军军医大学',
  第四军医大学: '空军军医大学',
  国防科学技术大学: '国防科技大学',
  上海体育学院: '上海体育大学',
};

const htmlToNames = (html: string): string[] => {
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|tr|li|h\d|td)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ');
  const names: string[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim().replace(/^[\d.\s]+/, '');
    const cleaned = line.replace(/[：:].*$/, '').trim();
    if (/(大学|学院)$/.test(cleaned) && cleaned.length >= 3 && cleaned.length <= 30) names.push(cleaned);
  }
  return [...new Set(names)];
};

const fetchOfficial211 = async (): Promise<string[]> => {
  const response = await fetch(MOE_211_URL, {
    signal: AbortSignal.timeout(30000),
    redirect: 'follow',
    headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
  });
  if (!response.ok) throw new Error(`教育部 211 名单抓取失败：HTTP ${response.status}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  const utf8 = buffer.toString('utf8');
  const names = htmlToNames(/大学/.test(utf8) ? utf8 : buffer.toString('latin1'));
  const expanded = names.flatMap((name) => CAMPUS_VARIANTS[name] ?? [name]);
  if (expanded.length !== 116) {
    throw new Error(`教育部 211 名单解析成 ${expanded.length} 所（应 116），名单页可能改版了`);
  }
  return expanded;
};

interface Official {
  byName: Map<string, SchoolTier>;
  canonical: { name: string; tier: SchoolTier }[];
  counts: { c9: number; project985: number; project211: number; doubleFirstClass: number };
}

const buildOfficial = async (): Promise<Official> => {
  const list211 = await fetchOfficial211();
  const byName = new Map<string, SchoolTier>();
  const add = (raw: string, tier: SchoolTier, upgrade = false): void => {
    const name = RENAMES[raw] ?? raw;
    if (!upgrade && byName.has(name)) return;
    byName.set(name, tier);
  };
  for (const raw of list211) add(raw, 'project211');
  for (const raw of DFC_EXTRA) add(raw, 'doubleFirstClass');
  for (const raw of OFFICIAL_985) add(raw, 'project985', true);
  for (const raw of C9) add(raw, 'c9', true);

  const canonical = [...byName].map(([name, tier]) => ({ name, tier }));
  const counts = {
    c9: canonical.filter((record) => record.tier === 'c9').length,
    project985: canonical.filter((record) => record.tier === 'project985').length,
    project211: canonical.filter((record) => record.tier === 'project211').length,
    doubleFirstClass: canonical.filter((record) => record.tier === 'doubleFirstClass').length,
  };
  const c985 = counts.c9 + counts.project985;
  const c211 = c985 + counts.project211;
  const total = c211 + counts.doubleFirstClass;
  if (c985 !== 39 || c211 !== 116 || total !== 148) {
    throw new Error(
      `官方名单数量不对：985=${c985}（应 39）、211=${c211}（应 116）、双一流=${total}（应 148）；` +
        `明细 ${JSON.stringify(counts)}`,
    );
  }
  return { byName, canonical, counts };
};

const official = await buildOfficial();
console.log('官方名单', JSON.stringify(official.counts));

/** 校区 / 附属单位的名字尾巴，只有这些尾巴才允许继承主体校档次。 */
const CAMPUS_SUFFIX =
  /^(?:（[^）]*）|\([^)]*\)|校区|分校|医学部|医学部|医学院|研究生院|研究院|克拉玛依|深圳|威海|苏州|盘锦|宣城|东莞|珠海|昆山|广州|上海医学院)/;

interface OfficialHit {
  tier: SchoolTier;
  inherited: string | null;
}

/** 全名 / 去掉尾部括号后的名字，与官方名单精确相等才算。 */
const matchOfficialExact = (name: string): OfficialHit | null => {
  const renamed = RENAMES[name];
  if (renamed) {
    const tier = official.byName.get(renamed);
    if (tier) return { tier, inherited: null };
  }
  const direct = official.byName.get(name);
  if (direct) return { tier: direct, inherited: null };

  const stripped = name.replace(/（[^）]*）$|\([^)]*\)$/, '');
  if (stripped !== name) {
    const tier = official.byName.get(stripped);
    if (tier) return { tier, inherited: null };
  }
  return null;
};

/**
 * 主体校前缀继承：只在尾巴确属校区/附属单位时成立。
 *
 * 这一步必须排在「民办 / 中外合作」判断之后 —— 北京师范大学珠海分校、北京邮电大学世纪学院
 * 这类独立学院名字里含母体校名，但办学性质和定级都不同，不能继承母体校的 985/211。
 */
const matchOfficialByParent = (name: string): OfficialHit | null => {
  let best: { key: string; tier: SchoolTier } | null = null;
  for (const [key, tier] of official.byName) {
    if (key.length < 4 || key.length >= name.length) continue;
    if (!name.startsWith(key)) continue;
    if (!CAMPUS_SUFFIX.test(name.slice(key.length))) continue;
    if (!best || key.length > best.key.length) best = { key, tier };
  }
  return best ? { tier: best.tier, inherited: best.key } : null;
};

const deriveTier = (item: EolItem): { tier: SchoolTier; approximate: boolean; note?: string } => {
  const name = item.name;
  const nature = item.nature_name ?? '';

  // 1) 官方名单全名命中（含改名映射）——这是唯一可以「确定」的档次
  const exact = matchOfficialExact(name);
  if (exact) return { tier: exact.tier, approximate: false };

  // 2) 民办 / 中外合作 / 专科：办学性质先于「母体校前缀继承」，
  //    否则「北京师范大学珠海分校」「北京邮电大学世纪学院」会被当成 985 / 211
  if (nature.includes('民办')) return { tier: 'minban', approximate: false };
  if (nature.includes('中外合作')) {
    return { tier: 'ben1', approximate: true, note: '中外合作办学，按一本近似' };
  }
  if ((item.level_name ?? '').includes('专科')) return { tier: 'vocational', approximate: false };

  // 3) 主体校 + 校区/附属单位后缀：只在公办本科、且尾巴像校区时才继承
  const inherited = matchOfficialByParent(name);
  if (inherited) {
    return { tier: inherited.tier, approximate: false, note: `按主体校「${inherited.inherited}」定级` };
  }

  const isHkMacau = /香港|澳门|澳門|台湾|台灣/.test(name);
  const mainlandCampus = /深圳|东莞|珠海|广州|昆山|苏州/.test(name);
  if (isHkMacau && !mainlandCampus) {
    return { tier: 'overseas', approximate: false, note: '港澳台院校，按 QS 排名分档' };
  }

  if (name.includes('职业')) {
    return { tier: 'ben2', approximate: true, note: '职业本科，按二本近似' };
  }
  if (COLLEGE_WHITELIST.has(name)) {
    return { tier: 'ben1', approximate: true, note: '单科性院校，按一本近似' };
  }
  if (name.endsWith('大学')) return { tier: 'ben1', approximate: true };
  return { tier: 'ben2', approximate: true };
};

const TIER_ORDER: Record<SchoolTier, number> = {
  c9: 0,
  project985: 1,
  project211: 2,
  doubleFirstClass: 3,
  ben1: 4,
  ben2: 5,
  minban: 6,
  vocational: 7,
  overseas: 8,
};

const main = async (): Promise<void> => {
  console.log('抓取院校列表…');
  const items = await collectAll();
  console.log(`共 ${items.length} 条`);

  const aliasByName = new Map<string, string[]>();
  const provinceByName = new Map<string, string>();
  for (const record of EXISTING) {
    if (record.aliases && record.aliases.length > 0) aliasByName.set(record.name, record.aliases);
    if (record.province) provinceByName.set(record.name, record.province);
  }

  const byName = new Map<string, SchoolRecord>();
  // 官方名单先落进结果：名单页偶发漏条目也不会让 985/211/双一流 少人
  for (const record of official.canonical) {
    const clean: SchoolRecord = { name: record.name, tier: record.tier };
    const province = provinceByName.get(record.name);
    if (province) clean.province = province;
    const aliases = aliasByName.get(record.name);
    if (aliases && aliases.length > 0) clean.aliases = aliases;
    byName.set(record.name, clean);
  }
  // 改名映射的旧称并进新称当别名，用户手打旧名也能认出来
  for (const [oldName, newName] of Object.entries(RENAMES)) {
    const target = byName.get(newName);
    if (target && !(target.aliases ?? []).includes(oldName)) {
      target.aliases = [...(target.aliases ?? []), oldName];
    }
  }
  // 老库里只保留「港澳台 / 海外」条目：教育部名单只收内地高校，这些得靠旧库补；
  // 其余旧条目（校区、独立学院、专科）一律重算，避免把接口噪音带进来
  for (const record of EXISTING) {
    if (record.tier !== 'overseas') continue;
    if (byName.has(record.name)) continue;
    byName.set(record.name, { ...record });
  }

  if (items.length < 2000) {
    throw new Error(`只抓到 ${items.length} 条院校，像是被限流了；已中止，避免写出残缺数据`);
  }

  for (const item of items) {
    const name = (item.name ?? '').trim();
    if (!name) continue;
    const canonical = RENAMES[name] ?? name;
    if (byName.has(canonical)) {
      // 旧称条目（如「上海体育学院」）并进现名记录当别名，不再单占一行
      if (canonical !== name) {
        const target = byName.get(canonical);
        if (target && !(target.aliases ?? []).includes(name)) {
          target.aliases = [...(target.aliases ?? []), name];
        }
      }
      continue;
    }
    const { tier, approximate, note } = deriveTier(item);
    const record: SchoolRecord = { name, tier };
    const province = item.province_name || provinceByName.get(name);
    if (province) record.province = province;
    const aliases = aliasByName.get(name);
    if (aliases && aliases.length > 0) record.aliases = aliases;
    if (approximate) record.approximate = true;
    if (note) record.note = note;
    byName.set(name, record);
  }

  const records = [...byName.values()].sort(
    (a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier] || a.name.localeCompare(b.name, 'zh-Hans-CN'),
  );

  const counts = records.reduce<Record<string, number>>((acc, record) => {
    acc[record.tier] = (acc[record.tier] ?? 0) + 1;
    return acc;
  }, {});

  const lines: string[] = [];
  lines.push('/**');
  lines.push(' * 全国普通高校清单（自动生成，勿手改）');
  lines.push(' *');
  lines.push(' * 生成命令：node scripts/build-schools.ts');
  lines.push(' * 数据来源：掌上高考（eol）院校库接口，只取「名称 / 省份 / 本专科 / 公办民办」这些名单事实；');
  lines.push(' *           985 / 211 / 双一流 来自官方名单（教育部 211 名单页在线抓取 + 985 / 双一流常量），');
  lines.push(' *           接口自报的 f985 / f211 / dual_class 自相矛盾（is_dual_class=1 返回 164 条），一律不用。');
  lines.push(' *');
  lines.push(' * 分档口径：');
  lines.push(' * - C9 / 985 / 211 / 双一流：官方名单，事实；');
  lines.push(' * - 民办 / 专科（高职）/ 港澳台：名单事实；');
  lines.push(' * - 一本 / 二本：教育部从未发布名单，按「大学→一本、学院→二本、职业本科→二本、单科强校→一本」推算，');
  lines.push(' *   带 approximate 标记 —— 页面必须提示「近似值，可按实际批次手动纠正」。');
  lines.push(' * - 未收录院校：不得猜，按缺失 60 分并记录原因。');
  lines.push(' */');
  lines.push('');
  lines.push("import type { SchoolRecord } from '../lib/scoring/types.ts';");
  lines.push('');
  lines.push(`/** 生成时间：${new Date().toISOString().slice(0, 10)} */`);
  lines.push('export const SCHOOLS_META = {');
  lines.push(`  total: ${records.length},`);
  lines.push("  source: '掌上高考（eol）院校库接口 + 教育部 985/211/双一流 官方名单',");
  lines.push('  counts: {');
  for (const tier of Object.keys(TIER_ORDER) as SchoolTier[]) {
    if (!counts[tier]) continue;
    lines.push(`    ${tier}: ${counts[tier]},`);
  }
  lines.push('  },');
  lines.push('} as const;');
  lines.push('');
  lines.push('export const SCHOOLS: SchoolRecord[] = [');

  let currentTier: SchoolTier | null = null;
  for (const record of records) {
    if (record.tier !== currentTier) {
      currentTier = record.tier;
      lines.push(`  // ===== ${currentTier}（${counts[currentTier] ?? 0} 所） =====`);
    }
    const parts = [`name: '${record.name.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`];
    if (record.aliases && record.aliases.length > 0) {
      const aliases = record.aliases.map((alias) => `'${alias.replace(/'/g, "\\'")}'`).join(', ');
      parts.push(`aliases: [${aliases}]`);
    }
    if (record.province) parts.push(`province: '${record.province}'`);
    parts.push(`tier: '${record.tier}'`);
    if (record.approximate) parts.push('approximate: true');
    if (record.note) parts.push(`note: '${record.note.replace(/'/g, "\\'")}'`);
    lines.push(`  { ${parts.join(', ')} },`);
  }
  lines.push('];');
  lines.push('');

  writeFileSync(join(ROOT, 'data', 'schools.ts'), lines.join('\n'), 'utf8');
  console.log('已写入 data/schools.ts', counts);
};

await main();
