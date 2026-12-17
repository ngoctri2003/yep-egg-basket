# Rổ trứng may mắn · YEP 2026

Tool quay thưởng cho phần trao quà YEP 2026: rổ trứng 3D trên màn hình LED, member đập trứng trên điện thoại (lượt 1, 2) và lên sân khấu đập trứng (lượt 3).

| Trang | Đường dẫn | Ai dùng |
| --- | --- | --- |
| Điện thoại | `/` (mã QR trên LED trỏ tới đây) | Member |
| Màn hình LED | `/screen` | Laptop nối LED |
| Điều khiển | `/admin` (cần mã PIN) | Người điều khiển |

## Luật quay

- **Lượt 1 (quà remote), lượt 2 (quà ăn uống):** người điều khiển mở check-in, LED hiện QR. Member quét mã, nhập email công ty. Khi đóng rổ, máy chủ bốc ngẫu nhiên người trúng trong số người đã check-in lượt đó và ghép ngẫu nhiên với quà. Mỗi người tự đập trứng trên điện thoại; ai trúng thì LED cho trứng nở và hiện tên + quà. Một người có thể trúng ở cả lượt 1 và lượt 2.
- **Lượt 3 (nghỉ ngơi thư giãn):** bốc 8 người từ những người **chưa trúng** ở lượt 1–2, ưu tiên người đã check-in ít nhất một lần (đang có mặt). Nếu số người có mặt chưa trúng ít hơn số quà thì lấy từ toàn bộ danh sách chưa trúng. Cùng lúc, máy chủ giấu ngẫu nhiên 8 món quà vào 8 quả trứng đánh số; người điều khiển cũng không biết quả nào chứa quà gì. LED hiện danh sách quà, thứ tự người lên sân khấu và 8 quả trứng. Từng người lên chọn một quả: bấm vào quả đó trên LED (mở khoá LED bằng phím `P` và PIN), hoặc người điều khiển chọn số quả trên trang điều khiển rồi bấm "Đập trứng". Quà trong quả nào thì người đó nhận quà đó.
- **Người trúng vắng mặt:** nút "Vắng: bốc người khác" bốc người thay thế (lượt 1–2: cho đúng món quà đó, khi quà chưa lộ; lượt 3: giữ chỗ trong thứ tự lên sân khấu, khi người đó chưa đập trứng).
- **Dự phòng không cần điện thoại:** nút "Dự phòng: bốc không cần điện thoại" bốc từ toàn bộ danh sách, rồi "Nở 1 trứng" / "Nở tất cả" để LED hiện từng người.
- **Mất mạng hoàn toàn:** bật "Chế độ offline" ở trang điều khiển. Bốc thăm chạy trên laptop bằng danh sách đã lưu từ lần mở trang gần nhất, LED phải mở **cùng trình duyệt trên cùng laptop**. Kết quả offline chỉ có trong file CSV.

Mọi lần bốc đều chạy trên máy chủ (hàm SQL), điện thoại chỉ hiển thị kết quả, nên không ai can thiệp được từ máy mình. Quà chỉ trả về điện thoại sau khi đập trứng.

## Dữ liệu

Trong trang điều khiển, mục **Dữ liệu**, dán vùng đã copy từ Google Sheet (có dòng tiêu đề):

- Member: cột `email`, `name`, `team` (team không bắt buộc)
- Quà: cột `round` (1, 2 hoặc 3), `name`, `note`

Nếu Sheet đang có tiêu đề tiếng Việt, sửa dòng tiêu đề khi dán. Nạp lại dữ liệu chỉ được khi chưa có kết quả nào (xoá kết quả các lượt trước).

Không publish Google Sheet ra web để tool đọc trực tiếp: danh sách có email nhân viên.

## Triển khai

### 1. Supabase

1. Tạo project (hoặc dùng project có sẵn).
2. SQL Editor → chạy toàn bộ `supabase/schema.sql`.
3. Đặt PIN người điều khiển (ít nhất 10 ký tự), cũng trong SQL Editor:

   ```sql
   select yep_set_pin('<mã PIN>');
   ```

4. Lấy `Project URL` và khoá `anon`/publishable trong Project Settings → API.

Khoá anon là khoá công khai theo thiết kế của Supabase. Mọi bảng bật RLS và bị thu hồi quyền; client chỉ gọi được các hàm `yep_*`, hàm admin cần PIN.

### 2. Vercel

1. Import repo, framework preset: Other. `vercel.json` đã khai báo build command và thư mục `public`.
2. Environment Variables:
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
   - `YEP_PLAY_URL` (không bắt buộc): URL in trong mã QR, mặc định là địa chỉ trang.
3. Deploy.

### 3. Trước đêm Gala

- Mở `/admin`, nạp danh sách thật, chạy thử 3 lượt, rồi bấm "Xoá kết quả lượt (tập dượt)" theo thứ tự lượt 3 → 2 → 1.
- Trên laptop nối LED: mở `/admin` một lần khi có mạng (để lưu danh sách dự phòng offline), mở `/screen`, bấm vào màn hình một lần để bật âm thanh, F11 toàn màn hình.
- Kiểm tra QR bằng vài điện thoại thật qua mạng 4G và Wi-Fi hội trường.

## Chạy thử trên máy

```bash
npm install
YEP_DEV_PIN=<pin-từ-10-ký-tự> npm run dev    # http://localhost:5173, dữ liệu mẫu 70 member, 38 quà
npm test                                      # test luật bốc thăm trên database
```

Dev server dùng PostgreSQL chạy trong bộ nhớ (PGlite) với đúng file `supabase/schema.sql`, dữ liệu mất khi tắt.

`dev/e2e.mjs` chạy toàn bộ kịch bản 3 lượt bằng trình duyệt headless và chụp màn hình (cần Chrome/Playwright).

`npm run build:preview` tạo `dist-preview/`: bản xem trước chạy hoàn toàn trong trình duyệt (LED, trang điều khiển và vài điện thoại giả lập trên một trang). Luật bốc thăm của bản này nằm ở `preview/memory-backend.js`; `npm test` chạy cùng bộ test trên cả bản SQL và bản này để hai bên luôn khớp nhau.

## Cấu trúc

```
public/            trang tĩnh (deploy lên Vercel)
  index.html       điện thoại
  screen.html      LED
  admin.html       điều khiển
  assets/          egg3d.js (trứng, gà, rổ 3D), sfx.js (âm thanh), offline.js, i18n.vi.js
supabase/schema.sql  bảng, RLS, hàm RPC
dev/               dev server, test, kịch bản e2e, dữ liệu mẫu
scripts/           copy thư viện vào public/vendor, sinh public/config.js
```

Ngôn ngữ: mã nguồn viết bằng tiếng Anh; toàn bộ chữ hiển thị tiếng Việt nằm trong `public/assets/i18n.vi.js` (file bản địa hoá, ngoại lệ hợp lệ theo chuẩn code của công ty).

## Giới hạn đã biết

- Ai biết email đồng nghiệp đều có thể check-in hộ (đã chặn trùng: mỗi email một lượt check-in). Muốn chặn hẳn cần mã xác thực gửi email, tốn thời gian hơn.
- Trang check-in trả về tên khi email đúng, nên có thể dò email nào có trong danh sách. Chỉ để lộ URL trong lúc diễn ra sự kiện.
- Chế độ offline không đồng bộ ngược lên máy chủ.
