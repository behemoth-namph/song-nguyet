# Thêm model 3D vào game

## Model đang dùng

Từ 12/2026, toàn bộ tướng, sinh vật, vũ khí và vật thể chiêu thức là model **do Tripo tạo riêng cho game** từ mô tả bằng chữ
(phong cách tả thực, texture 4K ở file gốc), thay cho bộ model tải từ kho công khai trước đó. File gốc nằm trong `generated/`;
`npm run models` tối ưu rồi ghi sang đây. Bộ cũ đã tối ưu được giữ ở `backups/models-v1/` (chép đè lên `public/models/` là quay lại được),
file gốc của bộ cũ vẫn nằm nguyên trong `characters/`, `animals/`, `weapons/`.

| Tướng | File trong game | File gốc | Hình dáng |
|-------|-----------------|----------|-----------|
| Bàn Sơn | `ban_son.glb` | `generated/characters/ban_son.glb` | orc núi da xanh rêu, mũ sừng đỏ, giáp đá viền đồng |
| Hỏa Ly | `hoa_ly.glb` | `generated/characters/hoa_ly.glb` | hồ ly tóc trắng, váy ngắn đỏ – ngà thêu lửa, một đuôi chót đỏ |
| Vô Ảnh | `vo_anh.glb` | `generated/characters/vo_anh.glb` | nữ sát thủ tiên bóng tối, giáp da đen, tóc đuôi ngựa |
| Phong Linh | `phong_linh.glb` | `generated/characters/phong_linh.glb` | tiên cung thủ tóc tím nhạt, cánh bướm, váy lá |
| Nguyệt Tâm | `nguyet_tam.glb` | `generated/characters/nguyet_tam.glb` | nữ tu thiên thần tóc vàng, cánh lông vũ, áo giáp trắng – vàng |
| Lôi Chấn | `loi_chan.glb` | `generated/characters/loi_chan.glb` | nữ đấu sĩ tóc cam, kính bảo hộ, quần túi hộp cam |
| Tuyết Cơ | `tuyet_co.glb` | `generated/characters/tuyet_co.glb` | pháp sư băng tóc bạc, váy gothic đen – xanh đêm |
| Cơ Giáp | `co_giap.glb` | `generated/characters/co_giap.glb` | cỗ máy chiến xanh navy viền vàng, lõi năng lượng xanh ngọc |
| Mộc Linh | `moc_linh.glb` | `generated/characters/moc_linh.glb` | pháp sư rừng đầu hươu, áo choàng lá |
| Xích Vũ | `xich_vu.glb` | `generated/characters/xich_vu.glb` | chỉ huy kỵ sĩ tóc bạc, giáp thép chạm khắc, áo choàng đỏ |

`generated/characters/hoa_ly_ao_dai_loi.glb` là bản Hỏa Ly đầu tiên (áo dài chấm gót, tay áo rộng): bị kéo méo khi chạy nên không dùng.

### Lính, quái rừng, rồng (`units/`, file gốc trong `generated/creatures/`)

| Đơn vị | File trong game | Hình dáng |
|--------|-----------------|-----------|
| Lính cận chiến (`minion_melee`) | `units/goblin_melee.glb` | goblin da vàng đất, mũ trùm gai, áo đỏ rách |
| Lính đánh xa (`minion_ranged`) | `units/goblin_ranged.glb` | goblin da xanh, mũ trùm da, khăn che mặt tím |
| Lính công thành (`minion_siege`) | `units/spider.glb` | nhện khổng lồ bụng đỏ thẫm |
| Sói Đá (`wolves`) | `units/bone_hound.glb` | chó xương có sừng, khoác vải liệm đen |
| Thạch Quái (`golems`) | `units/rock_beast.glb` | quái đá dáng khỉ đột, phủ rêu và lá |
| Linh Thú (`spirit`), bãi nửa trên | `units/moss_elk.glb` | nai sừng tấm mặt sọ, lông xù, rêu và dương xỉ trên lưng |
| Linh Thú (`spirit`), bãi nửa dưới | `units/sky_beast.glb` | hươu trắng có cánh lông vũ trắng – xanh, giáp vàng |
| Nguyệt Long (`moon_dragon`) | `units/moon_dragon.glb` | rồng bốn chân vảy bạc ánh xanh, bờm tinh thể |
| Tinh Quy (`star_tortoise`) | `units/star_tortoise.glb` | rùa khổng lồ mai đá phủ rêu, đính tinh thể xanh |

Goblin có xương kiểu Mixamo, các con còn lại có xương mặc định của Tripo (bốn chân / tám chân); tất cả dùng chuyển động do game tự tạo.
`generated/creatures/moon_dragon_dung_hai_chan.glb` là bản rồng đầu tiên (Tripo tạo dáng đứng hai chân): không dùng.

### Vũ khí (`weapons/`, file gốc trong `generated/weapons/`)

| Tướng / lính | Vũ khí trong game | Hình dáng |
|--------------|-------------------|-----------|
| Bàn Sơn | `weapons/war_hammer.glb` (tay phải) | búa đá hai đầu, đai đồng, gai đỏ |
| Hỏa Ly | `weapons/mage_staff.glb` | gậy sơn đỏ, đầu vàng hình ngọn lửa ôm ngọc lửa |
| Vô Ảnh | `weapons/dagger.glb` (hai tay) | dao găm thép đen, rãnh chữ tím |
| Lôi Chấn | `weapons/gauntlet.glb` (hai tay, kiểu `fist`) | găng máy cam – xám, vòng cuộn đồng, pin năng lượng xanh |
| Phong Linh | `weapons/wind_bow.glb` (tay trái) | cung gỗ bạch dương và bạc, cánh bướm, tinh thể tím |
| Nguyệt Tâm | `weapons/moon_scythe.glb` | trượng trăng khuyết trắng – vàng ôm ngọc xanh |
| Tuyết Cơ | `weapons/ice_sword.glb` | kiếm băng, chuôi thép đen hình gai hồng |
| Cơ Giáp | `weapons/battle_axe.glb` (phải) + `weapons/scifi_gun.glb` (trái) | rìu máy lưỡi năng lượng xanh ngọc, pháo năng lượng |
| Mộc Linh | `weapons/spear.glb` | gậy gỗ sống quấn dây leo, mũi tinh thể xanh lá |
| Xích Vũ | `weapons/knight_sword.glb` | đại kiếm thép đen rãnh dung nham, chắn tay vàng (`xich_vu_sword_v4.glb`) |
| Lính cận chiến | `weapons/goblin_axe.glb` | rìu sắt sứt mẻ buộc dây da |
| Lính đánh xa | `weapons/goblin_crossbow.glb` | nỏ gỗ thô ghép sừng và xương |

`generated/weapons/xich_vu_sword.glb` (lưỡi bạc trơn) và `xich_vu_sword_v3.glb` (Tripo tạo thành hai thanh kiếm chéo nhau) là các bản thử không dùng;
`crossbow.glb` là nỏ của đợt tạo trước.

### Vật thể chiêu thức (`fx/`, file gốc trong `generated/fx/`)

Game đọc ở `src/render/fxmodels.ts`; ánh sáng, khói, vệt lửa quanh vật thể vẫn do mã tạo (`src/render/vfx.ts`). Thiếu file nào thì chỗ đó vẽ hình khối đơn giản như trước.

| File | Dùng cho |
|------|----------|
| `fx/fireball.glb` | cầu lửa và thiên thạch rơi của Hỏa Ly (khối đá nóng chảy) |
| `fx/ice_shard.glb` | mảnh băng bay và gai băng mọc từ đất (Tuyết Cơ) |
| `fx/shuriken.glb` | phi tiêu của Vô Ảnh |
| `fx/arrow.glb` | mũi tên của Phong Linh |
| `fx/crescent.glb` | lưỡi trăng khuyết của Nguyệt Tâm |
| `fx/hook.glb` | móc vuốt của Cơ Giáp |
| `fx/seed.glb` | hạt giống phép của Mộc Linh |
| `fx/rock_spike.glb` | gai đá trồi lên (Bàn Sơn, sóng chấn động) |
| `fx/thorn.glb` | gai rừng trồi lên (Mộc Linh) |

### Công trình (`units/`, file gốc trong `generated/buildings/` — do Tripo tạo từ mô tả bằng chữ)

| Trong game | File | Khoá trong `manifest.json` |
|------------|------|----------------------------|
| Trụ: nhuộm nhẹ màu đội, có quầng sáng màu đội quanh tinh thể trên đỉnh | `units/tower.glb` | `tower` (từ `generated/buildings/tower_ornate.glb`, bản có trang trí; bản đầu đơn giản hơn vẫn còn ở `tower.glb` cùng thư mục) |
| Trụ đã sập: trụ sụp xuống rồi đống đổ nát này thay chỗ | `units/tower_ruin.glb` | `tower_ruin` |
| Nhà chính (Tinh Hạch) | `units/core.glb` | `core` |
| Đài hồi máu, đặt sau điểm hồi sinh | `units/fountain.glb` | `fountain` |
| Quầy hàng cạnh điểm hồi sinh (chỉ để trang trí; cửa hàng vẫn mở bằng phím P) | `units/shop.glb` | `shop` |

Thiếu file nào thì game dùng lại mô hình tạm dựng bằng khối cơ bản của phần đó.

### Cảnh vật (`scenery/`, file gốc trong `naturals/` và `generated/scenery/`)

| Trong game | File | File gốc |
|------------|------|----------|
| Cây rừng: lớn ở lõi rừng, nhỏ dần ra bìa | phần lớn do game tự dựng tán lá (`src/render/flora.ts`); khoảng 1/10 số cây lớn dùng `scenery/tree_round.glb` | `generated/scenery/tree_round.glb` (Tripo tạo) |
| Cụm núi đá liền khối phủ rêu ở giữa các dải vách đá: khối bè, dải dài (tự xoay dọc theo dải đá), khối cao | `scenery/rock_crag_a.glb`, `rock_crag_b.glb`, `rock_crag_c.glb` | `generated/scenery/rock_crag_*.glb` (Tripo tạo) |
| Đá nhỏ lấp phần còn lại và viền chân các cụm đá lớn: cụm đá tròn, phiến đá, chỏm đá nhọn | `scenery/rock_boulders.glb`, `rock_slab.glb`, `rock_spire.glb` | `generated/scenery/rock_*.glb` (Tripo tạo) |
| Bụi lá viền bìa rừng (chỗ không đi qua được) | `scenery/fern.glb` | `fibrous grass 3d model.glb` |
| Mảng cỏ trên nền rừng đi được (tránh đường lính, sông, căn cứ, bãi quái) | `scenery/grass.glb` | `grass patch 3d model_Clone1.glb` |

- Cây rừng hiện do game tự dựng (3 dáng cây tán tròn, lá đung đưa theo gió, có đổ bóng). Ba file `scenery/banyan.glb`, `pine.glb`,
  `oak.glb` vẫn nằm trong thư mục nhưng game không còn tải: cây đa gốc không có texture màu, cây thông và sồi Tripo tạo có
  tán thưa và lệch màu so với bãi cỏ mới.
- Mảng cỏ gốc là một tấm vuông có đế đất: bản trong game bỏ đế, cắt tròn và chìm một phần xuống đất.
- `naturals/fantasy deer 3d model.glb` trùng hoàn toàn với file trong `animals/` (đã dùng cho Linh Thú) nên không dùng lại.
- Cảnh vật không khai báo trong `manifest.json`: game tự tải các file trên (`src/render/scenery.ts`) và tự đặt theo địa hình;
  thiếu file nào thì phần đó giữ nguyên như cũ (khối đá dựng sẵn).
- Đá được đặt chìm một phần vào gò đất và phủ rêu ở mặt trên (shader trong `scenery.ts`).
- Mặt đất, nước sông, cầu gỗ, khóm cỏ, hoa, sỏi, lá súng đều do game tự dựng, không cần file model (xem `README.md` ở gốc dự án).

**Đổi model:** sửa bảng `PICKS` trong `tools/optimize-models.mjs` (id → file gốc, số tam giác mong muốn)
rồi chạy `npm run models` (hoặc `node tools/optimize-models.mjs <id>` cho riêng một mục). Lệnh này đọc file gốc, giảm số
tam giác, thu texture 8K/4K xuống 2K (lính 1K) rồi ghi vào đây; file gốc không bị sửa. Vũ khí còn được chuẩn hoá:
dựng thẳng theo +Y, mũi/đầu vũ khí ở trên, gốc toạ độ đặt tại chỗ cầm (`grip` = vị trí chỗ cầm tính từ chuôi, 0..1), dài đúng 1 đơn vị.
`npm run inspect-models` in thông số từng file gốc.

**Xem trước:** khi `npm run dev` đang chạy:
- `/tools/preview-game.html?keys=ban_son,minion_melee@1,spirit%231&views=front34:idle:0,side:run:0.25,front34:attack:0.5` —
  vẽ đúng như game dựng (vũ khí trên tay, màu đội, hoạt ảnh). Khoá: `<id>[@đội 0|1][#biến thể]`.
- `/tools/preview.html?dir=animals&files=...` — xem riêng một file (`dir=characters`, `animals`, `weapons`, `public/models/units`…).
- Thêm `&wrap=6` vào `preview-game.html` để xuống dòng sau mỗi 6 góc nhìn (xem cả chuỗi khung hình của một động tác).

## Tự thêm model

Đơn vị nào không khai báo thì game dùng **mô hình tạm** (dựng từ khối cơ bản). Để thay bằng model thật:

1. Chép file `.glb` vào thư mục này (`public/models/`).
2. Khai báo file trong `manifest.json`.
3. Tải lại trang. Nếu file thiếu hoặc hỏng, màn chọn tướng sẽ báo và game vẫn dùng mô hình tạm.

## manifest.json

```json
{
  "champions": {
    "ban_son": { "file": "ban_son.glb" },
    "hoa_ly":  { "file": "hoa_ly.glb", "height": 2.4, "rotY": 180 },
    "vo_anh":  {
      "file": "vo_anh.glb",
      "anims": { "idle": "Idle_01", "run": "Run_Fast", "attack": "Slash", "cast": "Spell", "death": "Die" }
    }
  },
  "units": {
    "minion_melee": { "file": "linh_can_chien.glb" },
    "tower": { "file": "tru.glb", "height": 6 }
  }
}
```

| Trường    | Ý nghĩa | Mặc định |
|-----------|---------|----------|
| `file`    | Tên file trong thư mục này | bắt buộc |
| `height`  | Chiều cao trong game (đơn vị thế giới). Model được tự co giãn về chiều cao này và tự đặt chân xuống mặt đất, nên kích thước gốc của file không quan trọng | tướng 2.3 |
| `rotY`    | Xoay quanh trục đứng (độ). Dùng khi model không quay mặt về **+Z** (ví dụ `180` nếu nó quay lưng lại) | 0 |
| `offsetY` | Nâng / hạ model nếu chân bị lún hoặc lơ lửng | 0 |
| `anims`   | Tên clip hoạt ảnh trong file cho từng trạng thái | tự dò |
| `motion`  | Chỉnh hoạt ảnh tự tạo (xem dưới): `style` = `"melee"` / `"ranged"` / `"bow"`, `armDown` = góc hạ tay khi đứng (độ, tính từ phương ngang), `rig` = `"humanoid"` / `"creature"` để ép kiểu bộ xương, `off` = `true` để tắt | theo tướng, 62, tự nhận |
| `weapons` | Danh sách vũ khí gắn vào tay (chỉ với model dáng người) — xem dưới | không có |
| `tint`    | Nhuộm nhẹ màu đội (xanh / đỏ) lên model | bật cho lính, tắt cho đơn vị khác |

Mỗi mục trong `weapons`:

| Trường   | Ý nghĩa | Mặc định |
|----------|---------|----------|
| `file`   | File vũ khí đã chuẩn hoá, ví dụ `weapons/knight_sword.glb` | bắt buộc |
| `hand`   | Tay cầm: `"R"` hoặc `"L"` (mỗi tay một vũ khí) | `"R"` |
| `hold`   | Kiểu cầm, quyết định hướng vũ khí trong từng động tác: `"blade"` (kiếm, rìu, búa), `"staff"` (gậy, giáo, lưỡi hái — dựng đứng), `"bow"` (cung; đòn đánh thành động tác giương cung), `"gun"` (chĩa ra trước), `"fist"` (găng bọc bàn tay: nằm dọc cẳng tay, gốc đặt tại cổ tay) | `"blade"` |
| `length` | Chiều dài vũ khí so với chiều cao model | 0.6 |
| `roll`   | Xoay vũ khí quanh trục dọc của nó (độ) | 0 |

Một khoá trong `units` có thể là **mảng** nhiều model: bãi quái ở nửa trên bản đồ dùng model đầu, nửa dưới dùng model thứ hai
(đang dùng cho `spirit`).

## Khoá của từng đơn vị

**Tướng** (`champions`): `ban_son`, `hoa_ly`, `vo_anh`, `phong_linh`, `nguyet_tam`, `loi_chan`, `tuyet_co`, `co_giap`, `moc_linh`, `xich_vu`

**Đơn vị khác** (`units`): `minion_melee`, `minion_ranged`, `minion_siege`, `tower`, `tower_ruin`, `core`, `fountain`, `shop`, `wolves`, `golems`, `spirit`, `moon_dragon`, `star_tortoise`

## Hoạt ảnh

Game dùng 5 trạng thái: `idle` (đứng), `run` (chạy), `attack` (đánh thường), `cast` (dùng chiêu), `death` (chết).

- Nếu không khai báo `anims`, game tự dò theo tên clip (không phân biệt hoa thường): tên chứa `idle`/`stand`, `run`/`walk`, `attack`/`slash`/`punch`/`shoot`, `cast`/`spell`/`skill`, `death`/`die`.
- **Model có xương nhưng không kèm clip** (như các file Tripo ở tư thế chữ T / chữ A): game tự tạo hoạt ảnh từ bộ xương
  (`src/render/procanim.ts`). Dáng người: nhận được xương đặt tên kiểu Mixamo (`mixamorig:LeftArm`), Unreal (`upperarm_l`) và `L_Upperarm`;
  có đủ 5 clip, cổ tay tự xoay để vũ khí chỉ đúng hướng. Sinh vật (bốn chân, nhện, rồng…): chân, cổ, đuôi được nhận ra bằng hình học
  nên không cần tên xương chuẩn; có 4 clip (không có `cast`), cánh đứng yên.
  Đây là chuyển động dựng bằng công thức nên đơn giản hơn hoạt ảnh do người làm; file nào có sẵn clip thì clip trong file được ưu tiên.
  Model có tay áo dài / váy rộng nên giảm `motion.armDown` (ví dụ 30) để tay không xuyên vào người.
- **Hoạt ảnh của 10 tướng** lấy từ bộ động tác có sẵn của Tripo (đứng, chạy, chém, đấm, ném, tung chiêu, ngã) và được ghi thẳng vào file
  `.glb` của tướng lúc chạy `npm run models`:
  - Clip nguồn nằm trong `animations/xich_vu_v2/` (chỉ có xương, không có lưới): Tripo ghép 7 động tác lên bộ xương của Xích Vũ bản mới.
  - 9 tướng còn lại cùng kiểu xương Mixamo nên bước tối ưu chuyển clip của Xích Vũ sang bộ xương của họ
    (`animsFrom: 'xich_vu'` trong bảng `PICKS`; khớp xương theo tên). File Tripo xuất ra quay mặt về +X nên các tướng đều khai `rotY: -90`.
  - Các thư mục `animations/xich_vu`, `ban_son`, `loi_chan`, `co_giap` là clip của bộ model cũ, giữ lại để quay về bộ cũ khi cần.
  - Trong `PICKS`: `anims` = trạng thái → `{ clip, from, to, loop, inPlace, speed }` (cắt đoạn [from, to] giây của clip);
    `wield` = tay cầm vũ khí dài, để gậy / giáo / lưỡi hái / cung dựng đứng khi đứng và chĩa tới khi ra đòn.
  - `node tools/clip-motion.mjs <id>` in thời lượng và nhịp chuyển động của từng clip để chọn đoạn cắt; `node tools/list-bones.mjs <file.glb>` in tên xương.
  - Phong Linh không lấy clip `attack`: đòn bắn cung vẫn do game tự tạo (kéo dây, thả tên).
- Thiếu clip nào mà cũng không tạo được (model không có xương) thì trạng thái đó dùng clip gần nhất (không có `cast` thì dùng `attack`; không có `run` thì đứng `idle`), hoặc đứng yên.
- Clip `attack` được tự chỉnh tốc độ theo tốc độ đánh của tướng.

## Yêu cầu với file

- Định dạng **glTF nhị phân (`.glb`)**, trục Y hướng lên, mặt quay về +Z.
- Nên dưới ~30 nghìn tam giác mỗi tướng, ~4 nghìn mỗi lính (mỗi đợt có cả chục con) và texture tối đa 1024–2048 px để giữ 60 khung hình/giây khi có 10 tướng và hàng chục lính.
- Ảnh chân dung ở menu và HUD được chụp tự động từ model lúc tải (cần một xương/nút tên kết thúc bằng `head` để canh mặt).
- Một file cho một đơn vị; hoạt ảnh nằm chung trong file đó.

Muốn kiểm tra nhanh đường nạp model, chạy `npx tsx tools/make-test-model.ts public/models/_test.glb` để sinh một model thử có sẵn 4 clip, rồi khai báo `"xich_vu": { "file": "_test.glb" }`.
