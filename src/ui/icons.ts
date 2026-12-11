// Biểu tượng vẽ (SVG một màu) cho chiêu, trang bị, chỉ số và giao diện, thay cho emoji.
// Hình nằm trong icon-data.ts (tự sinh bằng `npm run icons` từ bộ game-icons.net, CC BY 3.0).

import { ICON_BODIES } from './icon-data';
import type { ChampionDef } from '../sim/champions';
import type { BuildKind } from '../sim/items';

let installed = false;

/** Chèn bảng hình vào trang một lần; mọi biểu tượng sau đó chỉ là một thẻ <use> trỏ tới đây. */
function install() {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  const sheet = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  sheet.setAttribute('aria-hidden', 'true');
  sheet.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
  sheet.innerHTML = Object.entries(ICON_BODIES)
    .map(([name, body]) => `<symbol id="gi-${name}" viewBox="0 0 512 512">${body}</symbol>`)
    .join('');
  document.body.prepend(sheet);
}

/** HTML của một biểu tượng. Màu lấy theo `color` của phần tử chứa, cỡ theo CSS (mặc định 1em). */
export function icon(name: string, cls = ''): string {
  install();
  if (!ICON_BODIES[name]) return '';
  return `<svg class="gi${cls ? ' ' + cls : ''}" viewBox="0 0 512 512" aria-hidden="true" focusable="false"><use href="#gi-${name}"/></svg>`;
}

const ABILITY_ICONS: Record<string, [string, string, string, string]> = {
  ban_son: ['earth-crack', 'layered-armor', 'boulder-dash', 'falling-rocks'],
  hoa_ly: ['fireball', 'fire-zone', 'fox-tail', 'burning-meteor'],
  vo_anh: ['thrown-daggers', 'running-ninja', 'shadow-follower', 'death-skull'],
  phong_linh: ['supersonic-arrow', 'wingfoot', 'whirlwind', 'arrow-cluster'],
  nguyet_tam: ['moon', 'crossed-chains', 'healing-shield', 'eclipse-flare'],
  loi_chan: ['fulguro-punch', 'lightning-storm', 'thunder-struck', 'lightning-dome'],
  tuyet_co: ['ice-bolt', 'frozen-ring', 'frozen-body', 'snowing'],
  co_giap: ['harpoon-chain', 'energy-shield', 'cannon-shot', 'vortex'],
  moc_linh: ['thorny-vine', 'lotus-flower', 'vine-whip', 'evil-tree'],
  xich_vu: ['quick-slash', 'static-guard', 'winged-sword', 'bloody-sword'],
};

const PASSIVE_ICONS: Record<string, string> = {
  ban_son: 'stone-block', hoa_ly: 'burning-embers', vo_anh: 'backstab', phong_linh: 'feather', nguyet_tam: 'moon-orbit',
  loi_chan: 'lightning-arc', tuyet_co: 'snowflake-1', co_giap: 'power-generator', moc_linh: 'sprout', xich_vu: 'bleeding-wound',
};

/** Biểu tượng nội tại của tướng. */
export function passiveIcon(def: ChampionDef): string {
  return icon(PASSIVE_ICONS[def.id] ?? 'sparkles') || '<span class="emoji">✦</span>';
}

const ITEM_ICONS: Record<string, string> = {
  ward: 'eyeball',
  boots: 'boots', steel_sword: 'broadsword', wind_bow: 'bow-arrow', blood_blade: 'dripping-sword', night_scythe: 'scythe',
  blue_gem: 'cut-diamond', star_staff: 'crystal-wand', old_tome: 'spell-book', void_scepter: 'orb-wand',
  stone_armor: 'chest-armor', frost_cloak: 'cape', ancient_heart: 'shining-heart', guardian: 'winged-shield',
  short_sword: 'gladius', dagger: 'plain-dagger', fang: 'fangs', spell_page: 'scroll-unfurled', mana_shard: 'saphir', red_shard: 'rupee',
  cloth: 'leather-armor', veil: 'hood', sandals: 'sandal', hourglass: 'sands-of-time', sprout: 'oak-leaf',
  chain_vest: 'mail-shirt', spirit_cape: 'cloak', giant_belt: 'belt-armor',
};

const ROLE_ICONS: Record<BuildKind, string> = {
  tank: 'shield', mage: 'wizard-staff', assassin: 'daggers', marksman: 'bow-arrow', support: 'healing', fighter: 'fist',
};

export const SUMMONER_ICONS = ['teleport', 'healing'];
export const RECALL_ICON = 'magic-portal';
export const WARD_ICON = 'eyeball';

/** Biểu tượng hiệu ứng đang có trên tướng, theo mã `fx` của hiệu ứng. */
export const BUFF_ICONS: Record<string, string> = {
  stun: 'knocked-out-stars', root: 'plant-roots', slow: 'snail', shield: 'shield', burn: 'flame', haste: 'sprint',
  rage: 'enrage', guard: 'bordered-shield', poison: 'poison', epic: 'laurel-crown',
};

/** Biểu tượng chiêu; tướng chưa có hình vẽ thì dùng emoji khai báo trong dữ liệu tướng. */
export function abilityIcon(def: ChampionDef, slot: number): string {
  const name = ABILITY_ICONS[def.id]?.[slot];
  return (name && icon(name)) || `<span class="emoji">${def.abilities[slot].icon}</span>`;
}

export function itemIcon(id: string, fallback = ''): string {
  const name = ITEM_ICONS[id];
  return (name && icon(name)) || `<span class="emoji">${fallback}</span>`;
}

export function roleIcon(def: ChampionDef): string {
  return icon(ROLE_ICONS[def.build] ?? 'crossed-swords');
}
