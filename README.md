# Egg Roulette · YEP 2026

Tool quay thưởng cho phần trao quà YEP 2026: rổ trứng 3D trên màn hình LED, mọi người check-in một lần, đập trứng trên điện thoại ở lượt 1 và 2, người vào vòng cuối lên sân khấu đập trứng.

| Trang | Đường dẫn | Ai dùng |
| --- | --- | --- |
| Điện thoại | `/` (mã QR trên LED trỏ tới đây) | Member |
| Màn hình LED | `/screen` | Laptop nối LED |
| Điều khiển | ẩn trên `/screen`, bấm phím **P** rồi nhập PIN một lần (`/admin` chuyển về `/screen`) | Người điều khiển |

## Luật quay

- **Check-in một lần:** người điều khiển bấm "Mở check-in", LED hiện QR. Mọi người quét mã, nhập email công ty một lần cho cả sự kiện. Check-in vẫn mở cho người đến muộn trong lượt 1 (họ chơi từ lượt 2) và tự đóng khi bắt đầu lượt 2.
- **Lượt 1 (quà remote):** bấm "Bắt đầu lượt 1". Máy chủ bốc ngẫu nhiên 15 người trúng trong số người đã check-in và ghép ngẫu nhiên với quà. Mọi người đập trứng trên điện thoại: người trúng thấy món quà, người còn lại thấy "Chúc bạn may mắn lần sau". Người trúng hiện dần lên LED khi họ đập trứng.
- **Lượt 2 (quà ăn uống):** bấm "Bắt đầu lượt 2". Chỉ người chưa trúng lượt 1 được chơi; người đã trúng chỉ thấy lại món quà của mình. Máy chủ bốc 15 người trúng, đồng thời bốc danh sách vòng cuối (tối đa 8 người, bằng số quà vòng cuối) trong số người không trúng lượt 2. Sau khi đập trứng, người vào vòng cuối thấy "Chúc mừng bạn đã vào vòng cuối cùng". Nếu còn nhiều hơn 8 người, 8 người được bốc ngẫu nhiên, số còn lại thấy "Chúc bạn may mắn lần sau"; nếu ít hơn 8 người, ai còn lại cũng vào vòng cuối và quả trứng thừa không ai đập.
- **Vòng cuối (nghỉ ngơi thư giãn):** quà được giấu ngẫu nhiên trong 8 quả trứng đánh số; người điều khiển cũng không biết quả nào chứa quà gì. Bấm "Mở vòng cuối lên LED": LED hiện danh sách quà, thứ tự lên sân khấu và 8 quả trứng. Từng người lên chọn một quả: bấm vào quả đó trên LED (mở khoá LED bằng phím `P` và PIN), hoặc người điều khiển chọn số quả trên trang điều khiển rồi bấm "Đập trứng". Quà trong quả nào thì người đó nhận quà đó, và điện thoại của họ cũng hiện món quà.
- **Người vắng mặt:** nút "Vắng: bốc người khác" bốc người thay thế. Lượt 1–2: cho đúng món quà đó, khi quà chưa lộ và lượt sau chưa bốc. Vòng cuối: giữ chỗ trong thứ tự lên sân khấu, chọn trong số người không trúng lượt 2 và chưa vào vòng cuối.
- **Dự phòng không cần điện thoại:** nút "Dự phòng: bốc không cần điện thoại" bốc từ toàn bộ danh sách (lượt 2 bỏ người đã trúng lượt 1), rồi "Nở 1 trứng" / "Nở tất cả" để LED hiện từng người.
- **Mất mạng hoàn toàn:** không còn chế độ offline; cần có mạng ở hội trường (nên chuẩn bị điểm phát 4G dự phòng).

Mọi lần bốc đều chạy trên máy chủ (hàm SQL), điện thoại chỉ hiển thị kết quả, nên không ai can thiệp được từ máy mình. Quà và chỗ ở vòng cuối chỉ trả về điện thoại sau khi đập trứng.

## Dữ liệu

### Danh sách người tham gia: nút đồng bộ trong Google Sheet

Cài một lần (khoảng 3 phút):

1. Mở Google Sheet danh sách (tab đầu tiên: cột A họ tên, cột B email công ty, cột C team nếu có; dòng tiêu đề không bắt buộc).
2. Menu **Tiện ích mở rộng → Apps Script**. Xoá nội dung có sẵn, dán `tools/google-sheet-sync/Code.gs` vào file `Code.gs`.
3. Bấm **+ → Tập lệnh**, đặt tên `Strings`, dán `tools/google-sheet-sync/Strings.gs`. Bấm Lưu.
4. Tải lại Sheet. Menu **YEP** xuất hiện. Lần đầu bấm **YEP → Đồng bộ danh sách lên tool Egg Roulette**, Google hỏi quyền (đọc Sheet, gọi máy chủ ngoài): chấp nhận. Nhập mã PIN điều khiển một lần; mã chỉ lưu riêng cho tài khoản Google của bạn.

Mỗi lần sửa Sheet, bấm lại **YEP → Đồng bộ danh sách lên tool Egg Roulette**. Email mới được thêm, tên được cập nhật, email bị xoá khỏi Sheet bị xoá khỏi tool; ai đã check-in vẫn giữ check-in. Người đã trúng hoặc đã vào vòng cuối không xoá được. Đồng bộ được cả trong lúc sự kiện đang diễn ra.

Sheet vẫn để riêng tư. Không publish Google Sheet ra web: danh sách có email nhân viên.

### Danh sách quà

Trong trang điều khiển, mục **Dữ liệu**, dán vùng đã copy từ Google Sheet có dòng tiêu đề `round` (1, 2 hoặc 3), `name`, `note`. Ô member ở đó cũng nhận dán (cột `email`, `name`, `team`) nhưng thay toàn bộ danh sách và xoá check-in. Nạp lại dữ liệu chỉ được khi chưa có kết quả nào.

## Triển khai

### 1. Supabase

1. Tạo project (hoặc dùng project có sẵn).
2. SQL Editor → chạy toàn bộ `supabase/schema.sql`. Database đã cài bản check-in theo từng lượt (bản đầu, 17/12) thì chạy `supabase/upgrade-2026-12-17-single-checkin.sql` trước: file này xoá toàn bộ danh sách và kết quả, giữ mã PIN.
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

- Đồng bộ danh sách thật từ Google Sheet, nạp danh sách quà, chạy thử 3 lượt, rồi bấm "Xoá kết quả từ lượt này (tập dượt)" ở lượt 1 (xoá luôn lượt 2 và vòng cuối) và "Xoá toàn bộ check-in (tập dượt)".
- Trên laptop nối LED: mở `/screen`, bấm phím P, nhập PIN một lần (lưu 12 giờ, dùng chung các tab cùng trình duyệt), bấm vào màn hình một lần để bật âm thanh, F11 toàn màn hình. Từ đó tool tự chạy: mở check-in, bốc lượt 1 khi mọi người đã check-in, kết thúc lượt khi mọi người đã đập (hoặc bạn bấm "Kết thúc lượt" sau khi hết giờ đếm), tự bốc lượt 2, tự mở vòng cuối lên LED. Có người vắng thì bấm "Bắt đầu lượt 1 ngay" trong bảng điều khiển.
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
  assets/          egg3d.js (trứng, gà, rổ 3D), sfx.js (âm thanh), control.js (điều khiển ẩn + tự chuyển lượt), i18n.vi.js
supabase/schema.sql  bảng, RLS, hàm RPC
dev/               dev server, test, kịch bản e2e, dữ liệu mẫu
scripts/           copy thư viện vào public/vendor, sinh public/config.js
tools/google-sheet-sync/  Apps Script cho nút đồng bộ danh sách trong Google Sheet
```

Ngôn ngữ: mã nguồn viết bằng tiếng Anh; toàn bộ chữ hiển thị tiếng Việt nằm trong `public/assets/i18n.vi.js` (file bản địa hoá, ngoại lệ hợp lệ theo chuẩn code của công ty).

## Giới hạn đã biết

- Ai biết email đồng nghiệp đều có thể check-in hộ (đã chặn trùng: mỗi email một check-in). Muốn chặn hẳn cần mã xác thực gửi email, tốn thời gian hơn.
- Trang check-in trả về tên khi email đúng, nên có thể dò email nào có trong danh sách. Chỉ để lộ URL trong lúc diễn ra sự kiện.
