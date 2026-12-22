// Vietnamese UI strings (localization file; the only place with Vietnamese text in the codebase).
export const STRINGS = {
  appName: 'Egg Roulette',
  eventName: 'YEP 2026 · DSS Cannes',
  roundTitle1: 'Lượt 1 · Quà remote',
  roundTitle2: 'Lượt 2 · Quà ăn uống',
  roundTitle3: 'Vòng cuối · Nghỉ ngơi thư giãn',
  roundShort: 'Lượt {n}',

  // LED screen
  ledIdle: 'Sắp mở Egg Roulette!',
  ledLobbyTitle: 'Bỏ trứng vào rổ',
  ledTicketHead: 'Vé vào Egg Roulette',
  ledScan: 'Quét mã, nhập email công ty để bỏ trứng vào rổ',
  ledCheckins: 'quả trứng đã vào rổ',
  ledClosed: 'Mở điện thoại và đập trứng của bạn!',
  ledHatched: 'quả đã nở',
  ledDrawnBackup: 'Egg Roulette đang nở...',
  ledStage: 'Mời các bạn có tên lên sân khấu đập trứng!',
  ledStageNow: 'Mời {name} lên chọn và đập một quả trứng!',
  ledStagePrizes: 'Quà trong các quả trứng',
  ledStageQueue: 'Thứ tự lên sân khấu',
  ledEggNo: 'Quả {n}',
  ledCongrats: 'Chúc mừng!',
  ledDone: 'Chúc mừng các bạn đã trúng thưởng!',
  ledSound: 'Bấm vào màn hình để bật âm thanh',

  // LED page controls (hidden, press P)
  ctlTitle: 'Điều khiển',
  ctlTab: 'Điều khiển',
  ctlFinishHint: 'Các quả chưa đập sẽ tự mở, rồi lượt sau tự bắt đầu',
  ctlFabUnlock: 'Mở điều khiển (nhập PIN)',
  ctlPin: 'Mã PIN điều khiển',
  ctlUnlock: 'Mở khoá',
  ctlUnlocked: 'Đã mở khoá điều khiển',
  ctlLock: 'Đăng xuất (xoá PIN)',
  ctlAuto: 'Tự động chuyển lượt',
  simTitle: 'Chạy thử tự động',
  simStop: 'Dừng',
  simStopped: 'Đã dừng. Dữ liệu thử vẫn còn: dùng "Đặt lại" ở bảng điều khiển để xoá.',
  simNoPin: 'Chưa có mã PIN. Mở trang màn hình LED, nhập PIN một lần rồi bấm lại nút chạy thử.',
  simNotFresh: 'Sự kiện đã có check-in hoặc lượt đã chạy. Đặt lại (xoá sạch, chơi lại từ đầu) ở bảng điều khiển rồi chạy thử.',
  simNoMembers: 'Danh sách thành viên đang trống.',
  simStarting: 'Đang chạy thử với {n} điện thoại...',
  simCheckin: 'Check-in {n}/{total}',
  simRound: 'Lượt {n}: đã đập {smashed}/{players}',
  simNext: 'Đang chuyển lượt...',
  simFinal: 'Vòng cuối: đã mở {done}/{total} quả trên sân khấu',
  simDone: 'Hoàn tất. Dữ liệu thử vẫn còn: dùng "Đặt lại" ở bảng điều khiển để xoá.',
  simError: 'Lỗi: {code}',
  ctlSim: 'Chạy thử tự động (mở tab mới)',
  ctlSeconds: 'Thời gian mỗi lượt (giây)',
  ctlStartRound: 'Bắt đầu lượt {n}',
  ctlFinishRound: 'Kết thúc lượt {n}',
  ctlOpenFinal: 'Mở vòng cuối lên LED',
  ctlFinishFinal: 'Kết thúc vòng cuối',
  ctlStarted: 'Đã bốc lượt {n}: {drawn}/{prizes} quà',
  ctlWaiting: 'Chờ check-in: {have}/{need} người',
  ctlRunning: 'Lượt {n} đang chạy: {smashed}/{players} người đã đập',
  ctlFinalRunning: 'Vòng cuối: {smashed}/{eggs} quả đã đập',
  ctlBetween: 'Đang chuyển lượt',
  ctlAllDone: 'Đã xong tất cả các lượt',
  ctlTimeUp: 'Hết giờ',
  ctlResetCheckins: 'Xoá sạch, chơi lại từ đầu',
  ctlResetRound: 'Từ lượt {n} trở đi',
  ctlReset: 'Đặt lại',
  ctlResetConfirm: 'Xoá kết quả từ lượt {n} trở đi (giữ check-in)? Bấm Đặt lại lần nữa để xác nhận.',
  ctlResetCheckinsConfirm: 'Xoá sạch check-in và kết quả, mở lại check-in? Bấm Đặt lại lần nữa để xác nhận. Không hoàn tác được.',
  ctlResetSure: 'Bấm lần nữa để xoá',
  ctlResetDone: 'Đã đặt lại. Tự động chuyển lượt đang tắt, bật lại ở ô "Tự động chuyển lượt".',
  ctlExport: 'Tải CSV kết quả',
  ctlPrizes: 'Nạp danh sách quà',
  ctlPrizesHelp: 'Dán có dòng tiêu đề: round, name, note (round = 1, 2 hoặc 3)',
  ctlImport: 'Nạp quà',
  ctlImportOk: 'Đã nạp {prizes} quà',

  // Phone
  phoneNotOpen: 'Egg Roulette chưa mở. Chờ MC mở check-in nhé!',
  phoneCheckinClosed: 'Đã hết giờ bỏ trứng vào rổ. Cảm ơn bạn đã ghé!',
  phoneMissed: 'Bạn vào rổ sau khi lượt 2 đã bắt đầu nên không kịp chơi. Cảm ơn bạn!',
  phoneLobbyTitle: 'Bỏ trứng vào rổ',
  phoneOffline: 'Mạng chập chờn, đang thử kết nối lại...',
  phoneEmailLabel: 'Email công ty',
  phoneEmailPlaceholder: 'ten@dssolution.jp',
  phoneJoin: 'Bỏ trứng vào rổ',
  phoneTicket: 'Vé vào Egg Roulette',
  phoneTicketSub: 'Check-in một lần, chơi cả các lượt',
  phoneJoining: 'Đang bỏ trứng...',
  phoneHello: 'Chào {name}!',
  phoneWaiting: 'Trứng của bạn đã vào rổ. Chờ MC bắt đầu lượt 1 nhé...',
  phoneLateJoin: 'Lượt 1 đã bắt đầu trước khi bạn vào rổ. Chờ lượt 2 nhé!',
  phoneSmashHint: 'Gõ vào quả trứng để đập!',
  phoneTapsLeft: 'Còn {n} lần gõ',
  phoneOpening: 'Trứng đang nở...',
  phoneWin: 'Chúc mừng! Bạn trúng',
  phoneWinNote: 'Ban tổ chức sẽ trao voucher cho bạn. Giữ màn hình này để đối chiếu nhé!',
  phoneWonEarlierNote: 'Bạn đã nhận quà ở lượt 1 nên nhường lượt 2 cho các bạn khác. Giữ màn hình này để nhận voucher nhé!',
  phoneLose: 'Chúc bạn may mắn lần sau!',
  phoneLoseNext: 'Bạn sẽ được chơi tiếp ở lượt 2. Chờ MC mở lượt 2 nhé!',
  phoneLoseEnd: 'Cảm ơn bạn đã tham gia Egg Roulette YEP 2026!',
  phoneFinalLabel: 'Chúc mừng bạn đã vào',
  phoneFinalName: 'Vòng cuối cùng',
  phoneFinalNote: 'Vòng cuối diễn ra trên sân khấu. Chờ MC gọi tên rồi lên chọn một quả trứng nhé!',
  phoneNotMe: 'Không phải bạn? Nhập email khác',


  // Preview harness
  previewTitle: 'Bản xem trước · Egg Roulette',
  previewNote:
    'Bản này chạy hoàn toàn trong trình duyệt với dữ liệu mẫu 70 member và 38 quà, cùng luật bốc thăm như bản thật. Bấm "Thêm 10 người check-in" vài lần; khi mọi người đã check-in LED tự bốc lượt 1, hoặc bấm phím P trên LED để bắt đầu ngay. Tải lại trang là làm lại từ đầu. Mã QR trên LED chỉ quét được ở bản deploy thật.',
  previewPin: 'Mã PIN điều khiển: {pin}',
  previewLoading: 'Đang chuẩn bị bản xem trước...',
  previewBootError: 'Không mở được bản xem trước: {detail}',
  previewAddCrowd: 'Thêm 10 người check-in',
  previewAddPhone: 'Thêm điện thoại',
  previewRestart: 'Làm lại từ đầu',
  previewCrowdAdded: 'Đã thêm {n} người check-in',
  previewNoOpenRound: 'Check-in đang đóng. Bấm "Mở check-in" trên trang điều khiển trước.',
  previewNoMoreMembers: 'Đã hết member mẫu để thêm',
  previewLed: 'Màn hình LED',
  previewPhone: 'Điện thoại {n} · {email}',
  previewHint: 'Bấm vào LED một lần để bật âm thanh. Mỗi điện thoại đã điền sẵn một email mẫu khác nhau.',

  // Errors returned by the server
  err_BAD_PIN: 'Sai mã PIN',
  err_ROUND_INVALID: 'Lượt không hợp lệ',
  err_CHECKIN_CLOSED: 'Check-in đang đóng',
  err_NOT_PLAYING: 'Bạn không tham gia lượt này',
  err_PREVIOUS_ROUND_FIRST: 'Cần bắt đầu lượt trước đó trước',
  err_NEXT_ROUND_DRAWN: 'Lượt sau đã bốc nên không thay người ở lượt này được nữa',
  err_MEMBER_HAS_RESULT: 'Không xoá được người đã trúng hoặc đã vào vòng cuối: {detail}',
  err_EMAIL_NOT_FOUND: 'Không tìm thấy email này trong danh sách. Kiểm tra lại nhé!',
  err_TOKEN_INVALID: 'Phiên đã hết hạn, vui lòng nhập lại email',
  err_NOT_DRAWN: 'Chưa bốc thăm',
  err_ALREADY_DRAWN: 'Lượt này đã bốc thăm rồi',
  err_BAD_TRANSITION: 'Không thể chuyển trạng thái này',
  err_NO_PRIZES: 'Lượt này chưa có quà',
  err_EMPTY_POOL: 'Không còn ai để bốc',
  err_RESULT_INVALID: 'Kết quả không hợp lệ',
  err_ALREADY_REVEALED: 'Người này đã lộ quà, không thay được',
  err_EGG_TAKEN: 'Quả trứng này đã có người đập rồi',
  err_HAS_RESULTS: 'Đã có kết quả bốc thăm. Xoá kết quả các lượt trước khi nạp lại dữ liệu',
  err_INVALID_MEMBERS: 'Dòng member không hợp lệ: {detail}',
  err_DUPLICATE_EMAILS: 'Email bị trùng: {detail}',
  err_INVALID_PRIZES: 'Dòng quà không hợp lệ: {detail}',
  err_PARSE: 'Không đọc được dữ liệu dán vào. Cần dòng tiêu đề và cột {cols}',
  err_NETWORK: 'Mất kết nối máy chủ, đang thử lại...',
  err_UNKNOWN: 'Có lỗi xảy ra',
};

export function t(key, vars = {}) {
  const template = STRINGS[key] ?? key;
  return template.replace(/\{(\w+)\}/g, (_, name) => (vars[name] ?? `{${name}}`).toString());
}

export function errorText(code, detail) {
  const key = `err_${code}`;
  const detailText = Array.isArray(detail) ? detail.join(', ') : detail ?? '';
  return STRINGS[key] ? t(key, { detail: detailText, cols: detailText }) : t('err_UNKNOWN');
}

export function roundTitle(round) {
  return STRINGS[`roundTitle${round}`] ?? t('roundShort', { n: round });
}

// Fills every element that has data-t="key" with the matching string.
export function applyI18n(root = document) {
  root.querySelectorAll('[data-t]').forEach((el) => {
    el.textContent = t(el.dataset.t);
  });
  root.querySelectorAll('[data-t-placeholder]').forEach((el) => {
    el.placeholder = t(el.dataset.tPlaceholder);
  });
}
