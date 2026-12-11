// Trang bị. Như Liên Minh, đồ chia ba bậc: mảnh ghép rẻ tiền mua được ngay từ đầu trận, đồ trung cấp ghép từ
// các mảnh, và đồ hoàn chỉnh ghép từ mảnh + đồ trung cấp. Mua một món khi đang có sẵn mảnh của nó thì các mảnh
// ấy được gộp vào và chỉ phải trả phần còn thiếu, nên sức mạnh tăng dần theo từng lần về căn cứ.

export interface ItemStats {
  ad?: number;
  ap?: number;
  hp?: number;
  mp?: number;
  armor?: number;
  mr?: number;
  asPct?: number;
  ms?: number;
  lifesteal?: number;
  haste?: number;
  hpRegen?: number;
  mpRegen?: number;
}

export interface ItemDef extends ItemStats {
  id: string;
  name: string;
  /** Emoji dự phòng khi chưa có hình vẽ. */
  icon: string;
  /** 1 = mảnh ghép, 2 = trung cấp, 3 = hoàn chỉnh. */
  tier: 1 | 2 | 3;
  /** Tổng giá: giá các mảnh cộng phí ghép. */
  cost: number;
  /** Phí ghép (với mảnh ghép thì chính là giá mua). */
  fee: number;
  /** Các món phải có để ghép thành món này. */
  from?: string[];
  /** Nhóm "chỉ mang được một": hai món cùng nhóm không mang chung được (ví dụ giày). */
  unique?: string;
  desc: string;
}

type Raw = Omit<ItemDef, 'cost' | 'desc' | 'tier'>;

const RAW: Raw[] = [
  // ---- mảnh ghép
  { id: 'short_sword', name: 'Đoản Kiếm', icon: '🗡️', fee: 350, ad: 9 },
  { id: 'dagger', name: 'Dao Găm', icon: '🔪', fee: 300, asPct: 0.12 },
  { id: 'fang', name: 'Nanh Sói', icon: '🦷', fee: 450, ad: 6, lifesteal: 0.04 },
  { id: 'spell_page', name: 'Trang Sách Phép', icon: '📜', fee: 400, ap: 16 },
  { id: 'mana_shard', name: 'Mảnh Ngọc Lam', icon: '🔹', fee: 350, mp: 180, mpRegen: 0.8 },
  { id: 'red_shard', name: 'Mảnh Hồng Ngọc', icon: '♦️', fee: 400, hp: 140 },
  { id: 'cloth', name: 'Giáp Vải', icon: '👕', fee: 300, armor: 14 },
  { id: 'veil', name: 'Khăn Sương', icon: '🧣', fee: 350, mr: 16 },
  { id: 'sandals', name: 'Giày Cỏ', icon: '🥿', fee: 300, ms: 0.4, unique: 'giày' },
  { id: 'hourglass', name: 'Đồng Hồ Cát', icon: '⏳', fee: 350, haste: 8 },
  { id: 'sprout', name: 'Mầm Cổ Thụ', icon: '🌱', fee: 300, hpRegen: 2 },

  // ---- trung cấp
  { id: 'boots', name: 'Giày Gió', icon: '👢', from: ['sandals'], fee: 600, ms: 1.0, unique: 'giày' },
  { id: 'steel_sword', name: 'Trường Kiếm Thép', icon: '⚔️', from: ['short_sword', 'short_sword'], fee: 300, ad: 25 },
  { id: 'star_staff', name: 'Trượng Tinh Tú', icon: '✨', from: ['spell_page', 'spell_page'], fee: 300, ap: 40 },
  { id: 'blue_gem', name: 'Ngọc Lam', icon: '💎', from: ['spell_page', 'mana_shard'], fee: 150, ap: 20, mp: 300, mpRegen: 1.5 },
  { id: 'chain_vest', name: 'Giáp Lưới', icon: '🦺', from: ['cloth', 'cloth'], fee: 200, armor: 32 },
  { id: 'spirit_cape', name: 'Áo Choàng Linh Khí', icon: '🧥', from: ['veil', 'veil'], fee: 150, mr: 34 },
  { id: 'giant_belt', name: 'Đai Khổng Lồ', icon: '🎗️', from: ['red_shard', 'red_shard'], fee: 100, hp: 300 },

  // ---- hoàn chỉnh
  { id: 'wind_bow', name: 'Cung Gió Lốc', icon: '🏹', from: ['steel_sword', 'dagger', 'dagger'], fee: 800, ad: 25, asPct: 0.3 },
  { id: 'blood_blade', name: 'Đại Kiếm Huyết Nguyệt', icon: '🩸', from: ['steel_sword', 'steel_sword', 'fang'], fee: 350, ad: 60, lifesteal: 0.12 },
  { id: 'night_scythe', name: 'Lưỡi Hái Bóng Đêm', icon: '🌙', from: ['steel_sword', 'hourglass', 'short_sword'], fee: 800, ad: 45, haste: 15, ms: 0.3 },
  { id: 'old_tome', name: 'Sách Phép Cổ', icon: '📖', from: ['blue_gem', 'hourglass', 'spell_page'], fee: 750, ap: 60, mp: 300, mpRegen: 1.5, haste: 20 },
  { id: 'void_scepter', name: 'Vương Trượng Hư Không', icon: '🔮', from: ['star_staff', 'star_staff'], fee: 800, ap: 110 },
  { id: 'stone_armor', name: 'Giáp Thạch Bì', icon: '🛡️', from: ['chain_vest', 'red_shard', 'cloth'], fee: 700, armor: 50, hp: 250 },
  { id: 'frost_cloak', name: 'Áo Choàng Sương', icon: '❄️', from: ['spirit_cape', 'red_shard', 'veil'], fee: 600, mr: 50, hp: 250 },
  { id: 'ancient_heart', name: 'Tim Cổ Thụ', icon: '💚', from: ['giant_belt', 'red_shard', 'sprout'], fee: 900, hp: 600, hpRegen: 6 },
  { id: 'guardian', name: 'Khiên Vệ Thần', icon: '🔰', from: ['giant_belt', 'cloth', 'veil', 'hourglass'], fee: 800, armor: 30, mr: 30, hp: 300, haste: 10 },
];

const STAT_TEXT: [keyof ItemStats, (v: number) => string][] = [
  ['ad', (v) => `+${v} công vật lý`],
  ['ap', (v) => `+${v} sức mạnh phép`],
  ['asPct', (v) => `+${Math.round(v * 100)}% tốc đánh`],
  ['lifesteal', (v) => `+${Math.round(v * 100)}% hút máu`],
  ['hp', (v) => `+${v} máu`],
  ['armor', (v) => `+${v} giáp`],
  ['mr', (v) => `+${v} kháng phép`],
  ['mp', (v) => `+${v} năng lượng`],
  ['haste', (v) => `+${v} hồi chiêu`],
  ['ms', (v) => `+${v.toFixed(1)} tốc chạy`],
  ['hpRegen', (v) => `+${v} hồi máu/giây`],
  ['mpRegen', (v) => `+${v} hồi năng lượng/giây`],
];

/** Từng dòng chỉ số của một món đồ, để hiện trong cửa hàng. */
export function statLines(it: ItemStats): string[] {
  const out: string[] = [];
  for (const [k, text] of STAT_TEXT) if (it[k]) out.push(text(it[k]!));
  return out;
}

export const ITEMS: ItemDef[] = [];
export const ITEM_BY_ID: Record<string, ItemDef> = {};
// Mảnh luôn được khai báo trước món ghép từ nó, nên tính giá và bậc theo thứ tự khai báo là đủ
for (const r of RAW) {
  const parts = (r.from ?? []).map((id) => ITEM_BY_ID[id]);
  const item: ItemDef = {
    ...r,
    cost: r.fee + parts.reduce((s, p) => s + p.cost, 0),
    tier: (parts.length ? Math.min(3, 1 + Math.max(...parts.map((p) => p.tier))) : 1) as 1 | 2 | 3,
    desc: statLines(r).join(', '),
  };
  // Món ghép từ đồ trung cấp luôn là đồ hoàn chỉnh; riêng giày chỉ có hai bậc
  ITEMS.push(item);
  ITEM_BY_ID[item.id] = item;
}

/** Những món ghép được từ một món (để cửa hàng gợi ý "ghép thành"). */
export const BUILDS_INTO: Record<string, string[]> = {};
for (const it of ITEMS) for (const part of new Set(it.from ?? [])) (BUILDS_INTO[part] ??= []).push(it.id);

export const MAX_ITEMS = 6;

/**
 * Mắt: phụ kiện lấy ở cửa hàng với giá 0 vàng, không chiếm ô trang bị. Cắm xuống đất để soi sáng một vùng,
 * kể cả bên trong bụi cỏ. Mỗi lần cắm phải chờ hồi.
 */
export const WARD = {
  id: 'ward',
  name: 'Mắt Canh',
  icon: '👁️',
  cost: 0,
  /** Thời gian hồi sau mỗi lần cắm (giây). */
  cd: 45,
  /** Mắt tồn tại bao lâu (giây). */
  life: 90,
  /** Cắm xa nhất bao nhiêu tính từ chỗ đứng. */
  range: 8,
  /** Mỗi tướng giữ được tối đa bấy nhiêu mắt cùng lúc; cắm thêm thì mắt cũ nhất biến mất. */
  max: 2,
  desc: 'Cắm xuống đất để soi sáng một vùng trong 90 giây, nhìn được cả vào trong bụi cỏ. Kẻ địch không thấy mắt.',
} as const;
/** Bán lại được bấy nhiêu phần giá. */
export const SELL_RATE = 0.6;

export const sellPrice = (id: string) => Math.round(ITEM_BY_ID[id].cost * SELL_RATE);

export interface BuyPlan {
  /** Số vàng phải trả, sau khi trừ các mảnh đang có. */
  price: number;
  /** Vị trí trong túi đồ của các mảnh sẽ được gộp vào món mới. */
  consume: number[];
}

/**
 * Cách mua một món với túi đồ hiện có: mảnh nào (kể cả mảnh của mảnh) đang có thì đem ra ghép,
 * mảnh nào thiếu thì mua luôn, cộng phí ghép.
 */
export function buyPlan(owned: readonly string[], id: string): BuyPlan {
  const used = owned.map(() => false);
  const take = (itemId: string): number => {
    const item = ITEM_BY_ID[itemId];
    let price = item.fee;
    for (const part of item.from ?? []) {
      const i = owned.findIndex((o, k) => o === part && !used[k]);
      if (i >= 0) used[i] = true;
      else price += take(part);
    }
    return price;
  };
  const price = take(id);
  const consume: number[] = [];
  used.forEach((u, i) => u && consume.push(i));
  return { price, consume };
}

/** Một nút trong cây công thức: `have` = mảnh này đang có trong túi và sẽ được đem ra ghép. */
export interface RecipeNode {
  id: string;
  have: boolean;
  parts: RecipeNode[];
}

/** Cây công thức của một món, đánh dấu mảnh đang có (cùng cách chọn mảnh với `buyPlan`). */
export function recipeTree(owned: readonly string[], id: string): RecipeNode {
  const used = owned.map(() => false);
  const walk = (itemId: string): RecipeNode => {
    const node: RecipeNode = { id: itemId, have: false, parts: [] };
    for (const part of ITEM_BY_ID[itemId].from ?? []) {
      const i = owned.findIndex((o, k) => o === part && !used[k]);
      if (i >= 0) {
        used[i] = true;
        node.parts.push({ id: part, have: true, parts: [] });
      } else node.parts.push(walk(part));
    }
    return node;
  };
  return walk(id);
}

/**
 * Kiểm tra có mua được không. `slots` là số ô túi đồ đang dùng (mặc định bằng số món đang có).
 * Trả về kế hoạch mua và lý do không mua được (null nếu mua được).
 */
export function buyCheck(
  owned: readonly string[], gold: number, id: string, slots = owned.length,
): { plan: BuyPlan; error: string | null; why: 'unique' | 'full' | 'gold' | null } {
  const item = ITEM_BY_ID[id];
  const plan = buyPlan(owned, id);
  if (item.unique && owned.some((o, i) => !plan.consume.includes(i) && ITEM_BY_ID[o].unique === item.unique)) {
    return { plan, error: `Chỉ mang được một đôi ${item.unique}`, why: 'unique' };
  }
  if (slots - plan.consume.length + 1 > MAX_ITEMS) return { plan, error: 'Túi đồ đã đầy', why: 'full' };
  if (gold < plan.price) return { plan, error: 'Không đủ vàng', why: 'gold' };
  return { plan, error: null, why: null };
}

/**
 * Món nên mua tiếp theo để tiến tới `id` với số vàng đang có: chính món đó nếu đủ tiền, không thì mảnh còn thiếu
 * đầu tiên (theo thứ tự công thức) mà mua nổi. Null nếu chưa mua được gì. Máy dùng hàm này để lên đồ.
 */
export function nextPurchase(owned: readonly string[], gold: number, id: string, slots = owned.length): string | null {
  if (!buyCheck(owned, gold, id, slots).error) return id;
  const item = ITEM_BY_ID[id];
  // Mảnh đang có thì để dành cho món này; chỉ tìm mua các mảnh còn thiếu
  const pool = owned.slice();
  for (const part of item.from ?? []) {
    const i = pool.indexOf(part);
    if (i >= 0) {
      pool.splice(i, 1);
      continue;
    }
    const step = nextPurchase(pool, gold, part, slots);
    if (step) return step;
  }
  return null;
}

export type BuildKind = 'tank' | 'mage' | 'assassin' | 'marksman' | 'support' | 'fighter';

/** Lối lên đồ gợi ý theo vai trò (máy mua theo thứ tự này; đồ trung cấp đứng trước sẽ được ghép vào đồ lớn phía sau). */
export const BUILDS: Record<BuildKind, string[]> = {
  tank: ['chain_vest', 'boots', 'stone_armor', 'frost_cloak', 'ancient_heart', 'guardian', 'night_scythe'],
  mage: ['blue_gem', 'boots', 'star_staff', 'old_tome', 'void_scepter', 'frost_cloak', 'void_scepter', 'stone_armor'],
  assassin: ['steel_sword', 'boots', 'night_scythe', 'blood_blade', 'stone_armor', 'night_scythe', 'frost_cloak'],
  marksman: ['steel_sword', 'boots', 'wind_bow', 'blood_blade', 'night_scythe', 'wind_bow', 'stone_armor'],
  support: ['blue_gem', 'boots', 'old_tome', 'guardian', 'star_staff', 'ancient_heart', 'void_scepter', 'frost_cloak'],
  fighter: ['steel_sword', 'boots', 'blood_blade', 'stone_armor', 'night_scythe', 'frost_cloak', 'ancient_heart'],
};

/** Sáu món hoàn chỉnh (kể cả giày) mà một lối lên đồ hướng tới, bỏ các món trung cấp chỉ để ghép. */
export function finalBuild(kind: BuildKind): string[] {
  return BUILDS[kind].filter((id) => ITEM_BY_ID[id].tier === 3 || id === 'boots');
}
