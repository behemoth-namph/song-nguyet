// Tạo src/ui/icon-data.ts: chỉ lấy những biểu tượng game dùng từ bộ game-icons.net (giấy phép CC BY 3.0,
// tác giả: Lorc, Delapouite và những người khác — https://game-icons.net), để bản build không phải mang cả bộ 4000 hình.
// Dùng: npm run icons   (chạy lại khi thêm tên vào danh sách dưới đây)
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const set = JSON.parse(readFileSync(require.resolve('@iconify-json/game-icons/icons.json'), 'utf8'));

const NAMES = [
  // chiêu của 10 tướng
  'earth-crack', 'layered-armor', 'boulder-dash', 'falling-rocks',
  'fireball', 'fire-zone', 'fox-tail', 'burning-meteor',
  'thrown-daggers', 'running-ninja', 'shadow-follower', 'death-skull',
  'supersonic-arrow', 'wingfoot', 'whirlwind', 'arrow-cluster',
  'moon', 'crossed-chains', 'healing-shield', 'eclipse-flare',
  'fulguro-punch', 'lightning-storm', 'thunder-struck', 'lightning-dome',
  'ice-bolt', 'frozen-ring', 'frozen-body', 'snowing',
  'harpoon-chain', 'energy-shield', 'cannon-shot', 'vortex',
  'thorny-vine', 'lotus-flower', 'vine-whip', 'evil-tree',
  'quick-slash', 'static-guard', 'winged-sword', 'bloody-sword',
  // nội tại của 10 tướng
  'stone-block', 'burning-embers', 'backstab', 'feather', 'moon-orbit', 'lightning-arc', 'snowflake-1', 'power-generator', 'sprout', 'bleeding-wound', 'sparkles',
  // phép bổ trợ, biến về, mắt
  'teleport', 'healing', 'magic-portal', 'eyeball', 'high-grass',
  // trang bị
  'boots', 'broadsword', 'bow-arrow', 'dripping-sword', 'scythe', 'cut-diamond', 'crystal-wand', 'spell-book', 'orb-wand',
  'chest-armor', 'cape', 'shining-heart', 'winged-shield',
  'gladius', 'plain-dagger', 'fangs', 'scroll-unfurled', 'saphir', 'rupee', 'leather-armor', 'hood', 'sandal', 'sands-of-time', 'oak-leaf',
  'mail-shirt', 'cloak', 'belt-armor', 'anvil',
  // chỉ số
  'crossed-swords', 'magic-swirl', 'shield', 'rosa-shield', 'fast-arrow', 'run',
  // hiệu ứng
  'knocked-out-stars', 'plant-roots', 'snail', 'flame', 'sprint', 'enrage', 'bordered-shield', 'poison', 'laurel-crown',
  // vai trò
  'wizard-staff', 'daggers', 'fist',
  // giao diện
  'perspective-dice-six-faces-random',
  'two-coins', 'tombstone', 'cog', 'keyboard', 'vintage-robot', 'person', 'crown', 'exit-door', 'check-mark', 'cross-mark',
  'hourglass', 'swordman', 'stone-tower', 'laurels-trophy', 'crosshair', 'linked-rings', 'padlock', 'broken-shield', 'trophy',
];

const missing = NAMES.filter((n) => !set.icons[n]);
if (missing.length) {
  console.error('Không có trong bộ biểu tượng: ' + missing.join(', '));
  process.exit(1);
}
const unique = [...new Set(NAMES)].sort();
const body = unique.map((n) => `  ${JSON.stringify(n)}: ${JSON.stringify(set.icons[n].body.replace(/ fill="currentColor"/g, ''))},`).join('\n');
const out = `// TỆP TỰ SINH bởi tools/build-icons.mjs — đừng sửa tay. Chạy \`npm run icons\` để tạo lại.
// Hình lấy từ game-icons.net, giấy phép CC BY 3.0 (Lorc, Delapouite và những người đóng góp khác).

/** Nội dung SVG (khung ${set.width ?? 512}×${set.height ?? 512}) theo tên biểu tượng. */
export const ICON_BODIES: Record<string, string> = {
${body}
};
`;
writeFileSync(new URL('../src/ui/icon-data.ts', import.meta.url), out);
console.log(`Đã ghi ${unique.length} biểu tượng (${(out.length / 1024).toFixed(0)} KB) vào src/ui/icon-data.ts`);
