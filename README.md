# Song Nguyệt

Game MOBA 5 đấu 5 chạy trên trình duyệt (Three.js + TypeScript): 10 tướng nguyên bản, 1 bản đồ ba đường
"Thung Lũng Song Nguyệt", lính, trụ, quái rừng, cửa hàng. Chơi một mình với 9 tướng máy, hoặc tạo trận rồi mời
tối đa 10 người vào cùng một trận (chỗ nào không có người thì máy điều khiển).

## Chạy

```bash
npm install
npm run dev        # mở http://localhost:5183
```

Lệnh khác: `npm run build` (đóng gói trang web vào `dist/` và máy chủ vào `dist-server/`), `npm start` (chạy bản
đã đóng gói: trang web + máy chủ phòng chơi trên một cổng), `npm run sim -- 7 45` (chạy một trận toàn máy không giao
diện, hạt giống 7, tối đa 45 phút), `npm run sim -- --map` (in bản đồ và kiểm tra mọi điểm đều tới được),
`npm run test:net` (kiểm thử chơi mạng bằng người chơi giả lập: phòng chờ, đồng bộ trận, rớt mạng, vào lại, đổi tab,
lệch phiên bản), `npm run test:engines` (chạy cùng một trận trên V8 và JavaScriptCore rồi so kết quả — cần lệnh `jsc`,
có sẵn trên macOS), `npm run balance -- 100` (cho máy đấu máy 100 trận rồi in tỉ lệ thắng, K/D/A, vàng của từng tướng
— dùng khi chỉnh chỉ số).

## Tên người chơi

Màn hình chính có **thẻ người chơi**: nhập tên (tối đa 16 ký tự) và xem trước bảng tên sẽ hiện trên đầu tướng. Tên
được nhớ cho lần sau, dùng cho cả ba cách vào trận (đấu với máy, tạo trận, tham gia trận) và hiện trên đầu tướng,
ở dải thông tin phía trên màn hình và trong bảng điểm.

## Xem thử chiêu khi chọn tướng

Ở màn chọn tướng (đấu với máy lẫn phòng chờ chơi mạng), **bấm vào một chiêu** trong bộ chiêu của tướng: khung tướng
chuyển sang một bãi tập, tướng thi triển đúng chiêu đó lên một hình nộm rồi lặp lại — đường đạn, vùng phép, cú lướt,
khiên, choáng, sát thương đều y như trong trận vì chạy bằng chính bộ mô phỏng và bộ hiển thị của trận đấu. Chiêu hồi
máu / che chắn có thêm một đồng đội đang mất máu đứng cạnh; chiêu cường hoá đòn đánh thì tướng đánh thường vài phát.
Bấm chiêu khác để đổi, bấm ô **nội tại** hoặc nút **✕** để quay lại mô hình tướng. Tiếng chiêu chỉ phát ở lượt diễn đầu.

## Chơi nhiều người

1. Ở màn hình chính, nhập **tên người chơi** rồi bấm **Tạo trận**. Phòng chờ hiện **mã trận** 5 ký tự và
   **đường dẫn mời** (dạng `http://<địa chỉ máy bạn>:5183/?room=MÃ`).
2. Người khác mở đường dẫn đó, hoặc mở game rồi nhập mã ở ô **Tham gia trận**.
3. Trong phòng chờ, mỗi người chọn đội + vị trí (bấm vào một ô trống) và chọn tướng. Khi mọi người đã chọn
   tướng, chủ phòng bấm **Bắt đầu trận**. Hết trận, cả phòng quay về phòng chờ để đấu tiếp.

Máy chủ phòng chơi chạy chung cổng với trang web (WebSocket ở `/ws`), nên `npm run dev` là đủ để người
**cùng mạng nội bộ** vào chơi.

Rớt mạng, tải lại trang hoặc lỡ đóng tab giữa trận thì máy điều khiển thay; mạng có lại là game tự vào lại trận, còn
nếu đã đóng tab thì mở lại đường dẫn mời rồi bấm **Tham gia**. Mở thêm một tab trên cùng máy không giành chỗ của tab
đang chơi. Chưa hỗ trợ: người mới vào giữa chừng một trận đã bắt đầu, và tạm dừng khi chơi mạng.

### Đưa lên môi trường thật (chơi qua Internet)

Game là **một dịch vụ Node duy nhất**: phục vụ trang web và WebSocket `/ws` trên cùng một cổng.

```bash
# Cách 1 — Docker (khuyên dùng)
docker build -t song-nguyet .
docker run -d --restart unless-stopped -p 8080:8080 song-nguyet

# Cách 2 — chạy thẳng bằng Node ≥ 20.19
npm ci && npm run build
PORT=8080 npm start
```

| Biến môi trường | Mặc định | Ý nghĩa |
|-----------------|----------|---------|
| `PORT` | `5183` (Docker: `8080`) | Cổng lắng nghe |
| `HOST` | `0.0.0.0` | Địa chỉ lắng nghe |
| `ALLOWED_ORIGINS` | (trống = mọi nguồn) | Danh sách nguồn được mở WebSocket, cách nhau bằng dấu phẩy, ví dụ `https://game.example.com` |
| `VITE_WS_URL` (lúc build) | cùng máy chủ với trang web | Chỉ cần khi trang web và máy chủ phòng chơi nằm ở hai nơi: `wss://…/ws` |
| `EXTERNAL_WEB` | (trống) | Đặt `1` khi trang web được build và phục vụ ở nơi khác: máy chủ thôi so mã bản build của trình duyệt với bản của mình (người cùng phòng vẫn phải cùng bản) |

#### Tách đôi: trang web trên Vercel, máy chủ phòng chơi trên Fly.io

Vercel phục vụ file tĩnh (trang web, model) qua CDN; Fly.io chạy tiến trình Node giữ phòng chơi. Kho đã có sẵn
`vercel.json` và `fly.toml`.

```bash
# 1. Máy chủ phòng chơi trên Fly.io (làm trước, để có địa chỉ wss://)
fly apps create <tên-app>            # tên chưa ai dùng; sửa dòng `app` trong fly.toml cho khớp
fly deploy --ha=false                # --ha=false: chỉ MỘT máy (phòng nằm trong bộ nhớ)
curl https://<tên-app>.fly.dev/healthz

# 2. Trang web trên Vercel
vercel link                          # chọn team và tạo / nối dự án
vercel env add VITE_WS_URL --environment production    # giá trị: wss://<tên-app>.fly.dev/ws
vercel --prod

# 3. Khoá máy chủ chỉ nhận trang của bạn: bỏ dấu # ở ALLOWED_ORIGINS trong fly.toml, điền tên miền Vercel, rồi
fly deploy
```

- `VITE_WS_URL` được ghi vào mã lúc build: đổi giá trị thì phải deploy lại Vercel. Thiếu biến này thì trang vẫn chạy và
  chơi với máy được, nhưng tạo / vào phòng báo "Không kết nối được tới máy chủ trận đấu".
- Sửa giao diện, tướng, cân bằng: chỉ cần deploy Vercel, máy chủ Fly không phải khởi động lại nên các trận đang chơi
  không bị ngắt. Chỉ khi sửa `server/` hoặc `src/net/protocol.ts` mới cần `fly deploy`.
- Bản xem trước (preview) của Vercel có tên miền riêng cho từng lần deploy: khi đã đặt `ALLOWED_ORIGINS` thì các bản
  đó không chơi mạng được (chơi với máy vẫn được).
- Image trên Fly vẫn chứa cả trang web, nên `https://<tên-app>.fly.dev` cũng mở được game; đặt `ALLOWED_ORIGINS` rồi thì
  bản ở địa chỉ đó chỉ chơi với máy.

Những điều cần biết khi triển khai:

- **Chọn nơi chạy được tiến trình Node sống lâu và hỗ trợ WebSocket**: VPS, hoặc dịch vụ chạy container (Fly.io,
  Railway, Render, Cloud Run…). Nơi chỉ phục vụ file tĩnh hoặc hàm serverless (GitHub Pages, Vercel, Netlify) **không**
  chạy được máy chủ phòng chơi; muốn dùng thì chỉ đặt trang web ở đó, xem mục "Tách đôi" phía trên.
- **Chỉ chạy một bản (1 instance)**: phòng và trận nằm trong bộ nhớ của tiến trình. Chạy nhiều bản sau bộ cân bằng tải
  thì người cùng mã trận có thể rơi vào hai bản khác nhau. Một bản phục vụ được hàng nghìn kết nối vì máy chủ không
  mô phỏng trận, chỉ chuyển tiếp lệnh.
- **HTTPS**: đặt sau reverse proxy có chứng chỉ (Caddy, nginx, hoặc proxy sẵn có của nền tảng). Proxy phải chuyển tiếp
  nâng cấp WebSocket cho `/ws`, gửi `X-Forwarded-For` (dùng để giới hạn 40 kết nối mỗi IP) và không cắt kết nối rảnh
  dưới 30 giây. Trang mở bằng `https://` tự dùng `wss://`.
- **Theo dõi**: `GET /healthz` trả về phiên bản, số kết nối, số phòng, số trận đang chơi. Nhật ký in ra stdout.
- **Cập nhật phiên bản**: khởi động lại máy chủ sẽ kết thúc các trận đang chơi (xem `playing` ở `/healthz` để chọn
  lúc vắng). Mỗi bản build có một mã riêng; tab còn mở bản cũ sẽ tự tải lại khi kết nối, và người dùng hai bản khác
  nhau không vào chung phòng được (vì mô phỏng trận phải giống hệt nhau trên mọi máy).
- **Giới hạn chống lạm dụng** có sẵn: 3000 kết nối toàn máy chủ, 40 kết nối mỗi IP, 120 tin / giây và 20 lệnh / giây
  mỗi kết nối, tin tối đa 8 KB, phòng bỏ hoang tự dọn sau 2 phút.
- **Độ trễ**: game tự điều chỉnh bộ đệm theo chất lượng mạng của từng người (mạng tốt ≈ trễ thêm 1 nhịp = 33 ms; mạng
  chập chờn thì đệm nhiều hơn để hình không giật). Đặt máy chủ gần người chơi để lệnh phản hồi nhanh.

## Lối chơi

Hai đội năm tướng đẩy ba đường, phá trụ ngoài rồi trụ trong để mở lối vào Tinh Hạch của đối phương. Vài luật đáng biết:

- **Tầm nhìn (sương mù chiến tranh).** Bạn chỉ thấy những gì nằm trong tầm nhìn của đội mình: tướng (14 đơn vị),
  lính (10), trụ (14), Tinh Hạch (16) và mắt (10) của đội. Phần còn lại của bản đồ phủ tối; tướng, lính, đường đạn
  và chiêu thức của địch ở đó đều không hiện, kể cả trên bản đồ nhỏ. Công trình của địch thì luôn hiện. **Cây và đá
  chắn tầm nhìn**, nên không nhìn được qua tường. Không thấy thì cũng không nhắm được: chiêu chỉ định và đòn đánh
  thường cần thấy mục tiêu (chiêu định hướng, chiêu diện rộng vẫn trúng kẻ đang khuất). Tướng máy, lính và trụ tuân
  theo đúng luật này.
- **Bụi cỏ.** Đứng trong bụi cỏ cao thì kẻ ở ngoài không thấy bạn, còn bạn vẫn nhìn ra ngoài bình thường. Chỉ kẻ
  đứng cùng bụi mới thấy nhau. Ra đòn hay dùng chiêu từ trong bụi thì lộ diện 1,2 giây. Trụ soi được bụi cỏ nằm trong
  tầm bắn của nó.
- **Mắt.** Muốn nhìn vào bụi cỏ thì cắm **Mắt Canh**: lấy ở cửa hàng với giá **0 vàng** (phụ kiện, không chiếm ô
  trang bị), bấm **4** để cắm tại con trỏ (xa nhất 8 đơn vị). Mắt soi sáng một vùng bán kính 10 trong 90 giây, nhìn
  được cả vào trong bụi cỏ; mỗi lần cắm hồi 45 giây và mỗi tướng giữ được 2 mắt cùng lúc. Kẻ địch không thấy và
  không phá được mắt.
- **Nội tại.** Mỗi tướng có một nội tại luôn hoạt động bên cạnh bốn chiêu (ô vuông đầu thanh kỹ năng, rê chuột để đọc):
  Bàn Sơn tự hồi máu khi không bị tướng đánh, Hỏa Ly thiêu đốt mục tiêu trúng chiêu, Vô Ảnh đánh đau hơn lên tướng
  sắp gục, Phong Linh càng bắn càng nhanh, Nguyệt Tâm hồi máu cho đồng minh đứng gần, Lôi Chấn phóng điện ở đòn thứ ba,
  Tuyết Cơ đánh đau hơn lên mục tiêu đang bị khống chế, Cơ Giáp bật lá chắn khi sắp gục, Mộc Linh hồi máu mỗi lần
  dùng chiêu, Xích Vũ hồi máu khi hạ gục.
- **Lính bênh tướng.** Đánh thường vào tướng địch khi đứng gần lính của họ thì lính quay sang đánh bạn trong 2 giây.
- **Trụ bắn đau dần.** Trụ bắn liên tiếp cùng một tướng thì mỗi phát đau thêm 35% (tối đa gấp đôi). Trong 4 phút
  đầu trụ được gia cố, chỉ chịu 60% sát thương.
- **Tiền thưởng hạ gục.** 300 vàng, cộng 100 cho chiến công đầu; hạ tướng đang có chuỗi 3 mạng trở lên được thêm
  tới 400, hạ tướng vừa gục nhiều lần liên tiếp thì ít dần (thấp nhất 140). Hồi máu, che chắn hay cường hoá cho người
  hạ gục cũng được tính hỗ trợ. Tướng hỗ trợ đứng gần được chia nửa số vàng lính mà đồng đội hạ.
- **Trang bị ghép dần.** Mỗi tướng vào trận với 650 vàng, đủ mua hai **mảnh ghép** (300–450 vàng mỗi mảnh). Mảnh ghép
  thành **đồ trung cấp**, rồi thành **đồ hoàn chỉnh**; mua một món khi đã có mảnh của nó thì chỉ trả phần còn thiếu
  (giá các mảnh chưa có cộng phí ghép) và các mảnh được gộp lại thành một ô. Cửa hàng hiện cây công thức, món nào ghép
  thành món nào và gợi ý lên đồ theo vai trò của tướng. Bán lại được 60% giá.
- **Cuối trận.** Từ phút 20 thời gian chờ hồi sinh dài dần (tối đa +60%), sau phút 28 lính mạnh lên nhanh và sau
  phút 30 công trình chịu thêm sát thương, nên trận giằng co rồi cũng phải ngã ngũ.
- **Máy chia đường theo vai trò.** Người chơi đi đường theo chỗ ngồi; tướng máy nhận các đường còn lại: pháp sư, sát
  thủ, đấu sĩ đi một mình, đỡ đòn và hỗ trợ đi kèm.

## Điều khiển

Phím mặc định theo bộ phím mặc định của Liên Minh Huyền Thoại. Đổi được mọi phím ở **Cài đặt** (nút trên màn
hình chính, hoặc bấm Esc trong trận); cài đặt lưu trong trình duyệt.

| Phím mặc định | Tác dụng |
|---------------|----------|
| Chuột phải | Di chuyển / tấn công mục tiêu |
| Q W E R | Dùng chiêu: hiện vùng ngắm, bấm chuột trái để dùng, chuột phải để huỷ |
| Shift + Q W E R | Dùng chiêu nhanh tại con trỏ (bỏ qua bước ngắm) |
| Ctrl + Q W E R (hoặc Alt + Q W E R) | Nâng cấp chiêu (hoặc bấm nút + trên thanh kỹ năng) |
| D · F | Tốc Biến · Hồi Phục |
| 4 | Cắm mắt tại con trỏ (lấy Mắt Canh ở cửa hàng trước, giá 0 vàng) |
| A (hoặc X) rồi chuột trái · Shift + chuột phải | Di chuyển tấn công — trong lúc ngắm hiện vòng tròn tầm đánh của tướng |
| S (hoặc H) · B | Dừng lại · Biến về căn cứ |
| P · Tab (hoặc O, giữ) | Cửa hàng · Bảng điểm |
| Y · Space (giữ) · phím mũi tên | Khoá / mở camera · Đưa camera về tướng · Cuộn camera |
| / | Ẩn / hiện bảng phím tắt |
| Lăn chuột · Esc | Phóng to, thu nhỏ · Tạm dừng (chơi mạng: bảng tuỳ chọn / rời trận) |

Tướng đứng yên sẽ **tự đánh** kẻ địch (lính, tướng, trụ trong tầm) lọt vào tầm quan sát quanh chỗ đang đứng, kể cả
sau khi bấm S; tướng không tự đuổi theo xa và không tự đánh quái rừng.

Trong **Cài đặt** còn chỉnh được **âm lượng** tiếng động và nhạc nền, chọn được mức **đồ hoạ** (Tự động / Cao / Thấp — mức thấp tắt quầng sáng và bóng đổ, giảm hạt
và độ phân giải; Tự động sẽ tự hạ nếu máy không giữ nổi 35 khung hình mỗi giây), kiểu dùng chiêu như Liên Minh: **Thường** (mặc định), **Nhanh** (bấm là dùng
ngay tại con trỏ), **Nhanh có vùng ngắm** (giữ phím để ngắm, thả để dùng); và cho phím di chuyển tấn công ra lệnh
ngay không cần bấm chuột trái. Mỗi hành động gán được hai phím, kể cả tổ hợp với Ctrl / Alt / Shift.

Lưu ý khi chơi trên trình duyệt ở Windows / Linux: `Ctrl+W` là phím đóng tab của trình duyệt và trang web không chặn
được, nên muốn nâng chiêu W hãy dùng `Alt+W`, hoặc bật **Toàn màn hình** trong Cài đặt (Chrome / Edge khi toàn
màn hình cho game nhận cả `Ctrl+W`). Đang giữa trận mà đóng hay tải lại tab thì trình duyệt sẽ hỏi lại.

## Cấu trúc

```
src/sim/        Lõi trận đấu, không phụ thuộc giao diện (chạy được trong Node)
  world.ts        vòng lặp, chiến đấu, lính, trụ, quái, vàng / kinh nghiệm
  commands.ts     lệnh của người chơi (di chuyển, dùng chiêu, mua đồ…): mọi điều khiển đều đi qua đây
  dmath.ts        sin / cos / atan2 / hypot cho kết quả giống hệt nhau trên mọi máy (xem "Cách đồng bộ")
  champions.ts    10 tướng: chỉ số, hệ (lửa, băng, đất...), nội tại và bộ chiêu (dữ liệu + hàm cast)
  ai.ts           tướng máy
  map.ts          bố cục bản đồ: đường, trụ, vật cản, bãi quái
  navgrid.ts      lưới tìm đường A*, kèm các ô bụi cỏ
  vision.ts       tầm nhìn từng đội theo lưới ô: tầm nhìn tròn, tường chắn, bụi cỏ che (xem "Tầm nhìn")
  items.ts        trang bị ba bậc (mảnh ghép → trung cấp → hoàn chỉnh), công thức ghép và lối lên đồ của máy
src/render/     Hiển thị 3D: scene.ts (camera, đơn vị), vfx.ts (hiệu ứng chiêu thức: hạt, sóng xung kích, gai đá / băng,
                sét, vệt chém — chọn theo hệ của tướng), post.ts (hậu kỳ: quầng sáng, chỉnh màu, mép đỏ khi mất máu), fog.ts (lớp sương mù phủ vùng không thấy, hình con mắt), brush.ts (bụi cỏ cao), models.ts (mô hình tạm + nạp .glb + ảnh chân dung),
                procanim.ts (tự tạo hoạt ảnh cho model có xương nhưng không kèm clip), scenery.ts (đá, bụi, cỏ từ model; đặt cây), ground.ts (ảnh nền cho bản đồ nhỏ và đường bờ sông), environment.ts (dựng cảnh bản đồ: ánh nắng, bóng đổ, rải cỏ hoa sỏi), terrain.ts (mặt đất có độ cao: cỏ, đường đất, đá lát, lòng sông), water.ts (nước sông theo độ sâu, bọt bờ), flora.ts (cây tán lá, bụi, khóm cỏ, hoa, lá súng, cầu gỗ)
src/audio.ts    Âm thanh: tiếng chiêu thức theo hệ, đòn đánh, sự kiện, tiếng nền và nhạc nền — tổng hợp bằng WebAudio, không dùng tệp âm thanh
src/ui/         HUD, cửa hàng, bảng điểm (hud.ts), màn hình chính (home.ts), phòng chờ (lobby.ts), màn chọn tướng (menu.ts);
                draft.ts (khung giới thiệu tướng dùng chung cho phòng chờ và chọn tướng), showcase.ts (tướng 3D xoay được
                ở các màn ngoài trận), skillpreview.ts (xem thử chiêu: kịch bản diễn từng chiêu trên bãi tập), backdrop.ts (cảnh đêm hai vầng trăng), icons.ts (biểu tượng chiêu, trang bị, vai trò;
                icon-data.ts do `npm run icons` sinh ra, đừng sửa tay)
src/styles/     Giao diện: base.css (màu, chữ, nút, hộp thoại), screens.css (màn ngoài trận), match.css (trong trận)
src/net/        Chơi mạng phía trình duyệt: protocol.ts (tin nhắn dùng chung với máy chủ), client.ts (WebSocket),
                lockstep.ts (chạy trận theo nhịp của máy chủ)
server/         Máy chủ phòng chơi: rooms.ts (phòng chờ + giữ nhịp trận), attach.ts (gắn WebSocket vào máy chủ HTTP),
                vite-plugin.ts (chạy kèm `npm run dev`), index.ts (máy chủ độc lập cho `npm start`)
src/input.ts    Chuột và bàn phím (đọc phím tắt từ settings.ts)
src/settings.ts Phím tắt và kiểu dùng chiêu: mặc định kiểu Liên Minh, lưu trong trình duyệt; bảng cài đặt ở src/ui/settings.ts
Dockerfile      Đóng gói trang web + máy chủ phòng chơi thành một container
public/models/  Model .glb game đang dùng (10 tướng kèm hoạt ảnh, units/ = lính + quái rừng + rồng + trụ, nhà chính, đài hồi máu, cửa hàng; weapons/ = vũ khí, fx/ = vật thể chiêu thức, scenery/ = cây, đá, cỏ) + manifest.json — xem public/models/README.md
characters/ animals/ weapons/ naturals/   File model gốc bạn cung cấp (bộ tướng, sinh vật, vũ khí cũ không còn dùng trong game; naturals/ vẫn dùng cho cảnh vật)
generated/      Model gốc do Tripo tạo riêng cho game từ mô tả bằng chữ: characters/ (10 tướng), creatures/ (lính, quái rừng, rồng), weapons/ (vũ khí), fx/ (vật thể chiêu thức), buildings/, scenery/; `npm run models` tối ưu rồi ghi sang public/models/
backups/models-v1/  Bộ model đã tối ưu trước khi làm lại (12/2026), để quay về khi cần
animations/     Clip động tác do Tripo ghép lên bộ xương của tướng (đứng, chạy, chém, đấm, ném, tung chiêu, ngã); bộ đang dùng là xich_vu_v2/, `npm run models` cắt và chuyển sang cả 10 tướng
tools/          headless.ts (trận máy đấu máy), balance.ts (thống kê cân bằng qua nhiều trận máy), net-test.ts (kiểm thử chơi mạng), cross-engine.mjs + determinism.ts (so kết quả giữa các bộ máy JavaScript), optimize-models.mjs, build-icons.mjs (chọn biểu tượng từ bộ game-icons và ghi ra src/ui/icon-data.ts), inspect-glb.mjs, clip-motion.mjs + list-bones.mjs (xem clip và tên xương), preview.html + preview-game.html (xem trước model)
```

**Kho mã không chứa model gốc.** Các thư mục `characters/`, `animals/`, `weapons/`, `naturals/`, `generated/`,
`animations/`, `backups/` (khoảng 1 GB) nằm trong `.gitignore`: chạy, build và deploy game chỉ cần `public/models/`.
Riêng `npm run models` (tối ưu lại model) thì cần các thư mục đó ở máy.

**Cách đồng bộ khi chơi mạng.** Dùng mô hình "lockstep": máy chủ không mô phỏng trận đấu. Mỗi trình duyệt tự chạy
cùng một `World` từ cùng hạt giống; lệnh của người chơi gửi lên máy chủ, máy chủ gắn số bước rồi phát lại cho cả phòng,
và mọi máy áp dụng lệnh ở đúng bước đó. Vì vậy phần `src/sim/` phải **tất định**: chỉ dùng `world.rng` (không
`Math.random`), chỉ dùng hàm lượng giác trong `dmath.ts` (không `Math.sin/cos/atan2/hypot`), và không để trạng thái mô
phỏng phụ thuộc vào `world.human` (người chơi ở máy này) hay bất cứ thứ gì thuộc phần hiển thị. Cứ 5 giây mỗi máy gửi
mã băm trạng thái (`World.hash()`); nếu khác nhau máy chủ báo "lệch trận".

Thêm tướng mới: thêm một mục `ChampionDef` vào `src/sim/champions.ts` (chỉ số, hệ `element` để chọn kiểu hiệu ứng,
nội tại `passive`, và 4 chiêu dựng từ các khối `projectile`, `area`, `dash`, `blink`, `addBuff`, `damage`, `heal`,
`burst`, `bolt` của `World`) và một nhánh mô hình tạm trong
`buildChampion` ở `src/render/models.ts` (hoặc khai báo file `.glb`). Biểu tượng bốn chiêu và nội tại khai báo trong `ABILITY_ICONS`,
`PASSIVE_ICONS` ở `src/ui/icons.ts`; cần hình chưa có thì thêm tên vào `tools/build-icons.mjs` rồi chạy `npm run icons`.

**Tầm nhìn.** `World.vision` (sim/vision.ts) tính lại mỗi 3 bước (0,1 giây): với từng tướng, lính, trụ, mắt còn
sống, lấy các ô trong tầm mà đường thẳng tới đó không vướng cây hay đá, gộp vào lưới của đội. `world.sees(đội, đơn vị)`
là câu hỏi duy nhất mọi nơi dùng: mô phỏng (chọn mục tiêu của tướng, lính, trụ, máy; lệnh đánh và chiêu chỉ định) và
hiển thị (ẩn đơn vị, đường đạn, hiệu ứng, tiếng động, chấm trên bản đồ nhỏ). Bụi cỏ khai báo trong `QUAD_BRUSH` ở
`map.ts` (một phần tư bản đồ, tự lấy đối xứng). Tầm nhìn nằm trong mô phỏng nên giống nhau trên mọi máy; lưu ý là mỗi
trình duyệt vẫn giữ toàn bộ trạng thái trận (mô hình lockstep), nên sương mù chỉ che ở phần hiển thị, không chống được
người cố tình sửa mã để nhìn xuyên.

**Xem thử chiêu.** `src/ui/skillpreview.ts` không dựng lại hiệu ứng riêng mà chạy một `World` thật ở chế độ sân tập
(`new World({ sandbox: true })`: bãi trống, không trụ, không lính, không quái, không sương mù) và vẽ bằng `GameRenderer`
ở chế độ sân khấu (`{ stage: true }`: nền đá lát thay cho bản đồ). Mỗi lượt diễn gọi `world.restore()` để đưa mọi thứ
về trạng thái sạch, đặt tướng và hình nộm vào chỗ rồi gọi `world.cast()` như trong trận. Nhờ vậy thêm tướng hay sửa
chiêu trong `champions.ts` là phần xem thử tự đúng theo; chỉ cần để ý trường `ai` của chiêu (`steroid`, `heal`,
`ally_shield`, `escape`...) vì kịch bản dựa vào đó để chọn chỗ đứng và mục tiêu.

**Giao diện.** Mọi kích thước tính bằng `rem`, và `1rem` co giãn theo cửa sổ (16px ở 1920×1080, không nhỏ hơn 13.5px),
nên HUD và các màn hình giữ nguyên tỉ lệ từ laptop 1366×768 tới màn 4K. Màu và phông chữ nằm cả trong `:root` của
`src/styles/base.css`: vàng lá cho người chơi, xanh ngọc trai cho đội Bình Minh, đỏ son cho đội Hoàng Hôn.

## Ghi công

- Biểu tượng chiêu thức, trang bị và chỉ số lấy từ [game-icons.net](https://game-icons.net) của Lorc, Delapouite và các
  tác giả khác, giấy phép [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). Giấy phép này yêu cầu ghi tên tác
  giả, nên khi phát hành game hãy giữ dòng ghi công này (hoặc đưa vào màn giới thiệu của game).
- Phông chữ Philosopher (Jovanny Lemonad) và Be Vietnam Pro (Lâm Bảo, Tony Le, ViệtAnh Nguyễn), giấy phép SIL Open Font
  License 1.1, đóng gói kèm bản build qua `@fontsource`.

## Chưa có trong bản này

Mắt chưa phá được và chưa có mắt soi mắt, lồng tiếng tướng và nhạc thu sẵn (âm thanh hiện là tổng hợp), nội tại riêng cho trang bị, máy đi rừng (tướng máy chưa đánh quái), vào giữa chừng một trận
chơi mạng đang diễn ra.
Tướng dùng động tác lấy từ bộ có sẵn của Tripo (không làm riêng cho từng tướng; cánh, tóc, váy đứng yên); lính và quái rừng vẫn dùng chuyển động tự tạo.
