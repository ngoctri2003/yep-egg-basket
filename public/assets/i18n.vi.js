// Vietnamese UI strings (localization file; the only place with Vietnamese text in the codebase).
export const STRINGS = {
  appName: 'Rổ trứng may mắn',
  eventName: 'YEP 2026 · DSS Cannes',
  roundTitle1: 'Lượt 1 · Quà remote',
  roundTitle2: 'Lượt 2 · Quà ăn uống',
  roundTitle3: 'Vòng cuối · Nghỉ ngơi thư giãn',
  roundShort: 'Lượt {n}',

  // LED screen
  ledIdle: 'Sắp mở rổ trứng!',
  ledLobbyTitle: 'Bỏ trứng vào rổ',
  ledTicketHead: 'Vé vào rổ trứng',
  ledScan: 'Quét mã, nhập email công ty để bỏ trứng vào rổ',
  ledCheckins: 'quả trứng đã vào rổ',
  ledClosed: 'Mở điện thoại và đập trứng của bạn!',
  ledHatched: 'quả đã nở',
  ledDrawnBackup: 'Rổ trứng đang nở...',
  ledStage: 'Mời các bạn có tên lên sân khấu đập trứng!',
  ledStageNow: 'Mời {name} lên chọn và đập một quả trứng!',
  ledStagePrizes: 'Quà trong các quả trứng',
  ledStageQueue: 'Thứ tự lên sân khấu',
  ledEggNo: 'Quả {n}',
  ledDone: 'Chúc mừng các bạn đã trúng thưởng!',
  ledSound: 'Bấm vào màn hình để bật âm thanh',
  ledOffline: 'Chế độ offline',
  ledPinPrompt: 'Mã PIN điều khiển',
  ledPinOk: 'Đã mở khoá: bấm vào trứng để đập',

  // Phone
  phoneNotOpen: 'Rổ trứng chưa mở. Chờ MC mở check-in nhé!',
  phoneCheckinClosed: 'Đã hết giờ bỏ trứng vào rổ. Cảm ơn bạn đã ghé!',
  phoneMissed: 'Bạn vào rổ sau khi lượt 2 đã bắt đầu nên không kịp chơi. Cảm ơn bạn!',
  phoneLobbyTitle: 'Bỏ trứng vào rổ',
  phoneOffline: 'Mạng chập chờn, đang thử kết nối lại...',
  phoneEmailLabel: 'Email công ty',
  phoneEmailPlaceholder: 'ten@dssolution.jp',
  phoneJoin: 'Bỏ trứng vào rổ',
  phoneTicket: 'Vé vào rổ trứng',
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
  phoneLoseEnd: 'Cảm ơn bạn đã tham gia rổ trứng YEP 2026!',
  phoneFinalLabel: 'Chúc mừng bạn đã vào',
  phoneFinalName: 'Vòng cuối cùng',
  phoneFinalNote: 'Vòng cuối diễn ra trên sân khấu. Chờ MC gọi tên rồi lên chọn một quả trứng nhé!',
  phoneNotMe: 'Không phải bạn? Nhập email khác',

  // Operator
  adminTitle: 'Điều khiển rổ trứng',
  adminPin: 'Mã PIN',
  adminLogin: 'Vào',
  adminLogout: 'Thoát',
  adminOnline: 'Đang kết nối máy chủ',
  adminOfflineOn: 'OFFLINE: bốc thăm trên máy này',
  adminOfflineToggle: 'Chế độ offline',
  adminOfflineHint:
    'Chỉ dùng khi mất mạng. Bốc thăm bằng danh sách đã lưu trên máy này, hiển thị lên LED mở cùng trình duyệt, kết quả chỉ nằm trong file CSV.',
  adminOfflineNoCache: 'Chưa có danh sách lưu trên máy. Hãy mở trang khi có mạng trước.',
  adminClearCache: 'Xoá dữ liệu lưu trên máy',
  adminLinks: 'Mở màn hình',
  adminLinkScreen: 'Màn hình LED',
  adminLinkPhone: 'Trang điện thoại',
  adminExport: 'Xuất CSV',
  adminData: 'Dữ liệu',
  adminMembers: 'Danh sách member',
  adminPrizes: 'Danh sách quà',
  adminMembersHelp:
    'Cách nhanh nhất: trong Google Sheet bấm menu YEP → Đồng bộ danh sách. Dán vào đây sẽ thay toàn bộ danh sách (cần dòng tiêu đề email, name, team) và chỉ làm được khi chưa bốc thăm.',
  adminPrizesHelp: 'Dán từ Google Sheet, có dòng tiêu đề: round, name, note (round = 1, 2 hoặc 3)',
  adminImport: 'Nạp dữ liệu',
  adminImportOk: 'Đã nạp {members} member, {prizes} quà',
  adminCounts: '{members} member · {prizes} quà',
  adminStatus_idle: 'Chưa bắt đầu',
  adminStatus_checkin: 'Đang mở',
  adminStatus_closed: 'Đã đóng',
  adminStatus_drawn: 'Đã bốc thăm',
  adminStatus_done: 'Đã kết thúc',
  adminLobby: 'Check-in (một lần cho cả sự kiện)',
  adminCheckins: 'người đã check-in',
  adminMembersCount: 'người trong danh sách',
  adminPlayers: 'người chơi',
  adminSmashedCount: 'đã đập trứng',
  adminLobbyHint:
    'Mở check-in để mọi người quét QR và nhập email. Check-in vẫn mở cho người đến muộn trong lượt 1 và tự đóng khi bắt đầu lượt 2.',
  adminPrizeCount: 'Quà',
  adminWinners: 'Trúng',
  adminRevealed: 'Đã lộ',
  adminOpenCheckin: 'Mở check-in (hiện QR lên LED)',
  adminReopenCheckin: 'Mở lại check-in',
  adminPauseCheckin: 'Đóng check-in',
  adminShowCheckin: 'Hiện QR lên LED',
  adminResetCheckins: 'Xoá toàn bộ check-in (tập dượt)',
  adminResetCheckinsConfirm: 'Xoá toàn bộ check-in? Mọi người sẽ phải nhập lại email.',
  adminStartRound: 'Bắt đầu lượt {n}',
  adminStartRoundHint1: 'Bốc ngẫu nhiên {prizes} người trúng trong số người đã check-in.',
  adminStartRoundHint2:
    'Chỉ người chưa trúng lượt 1 được chơi. Bắt đầu lượt 2 cũng đóng check-in và bốc luôn danh sách vòng cuối trong số người không trúng lượt 2.',
  adminDrawAll: 'Dự phòng: bốc không cần điện thoại',
  adminDrawStage: 'Bốc lại người vào vòng cuối',
  adminOpenFinal: 'Mở vòng cuối lên LED',
  adminFinalHint:
    'Danh sách vòng cuối đã được bốc cùng lượt 2, mỗi người đã thấy thông báo trên điện thoại sau khi đập trứng lượt 2. Bấm "Mở vòng cuối lên LED" khi bắt đầu trên sân khấu.',
  adminRevealNext: 'Nở 1 trứng',
  adminRevealAll: 'Nở tất cả',
  adminFinish: 'Kết thúc lượt',
  adminShow: 'Hiện lượt này lên LED',
  adminReset: 'Xoá kết quả từ lượt này (tập dượt)',
  adminResetConfirm: 'Xoá kết quả lượt {n} và mọi lượt sau? Không hoàn tác được.',
  adminSmash: 'Đập trứng',
  adminEggPick: 'Quả trứng người này chọn',
  adminEggNo: 'Quả số {n}',
  adminEggChoose: 'Chọn quả',
  adminEggRequired: 'Chọn quả trứng mà người này đã chọn trước khi bấm Đập trứng',
  adminColStagePerson: 'Người lên sân khấu',
  adminWaitingStage: 'Chờ lên sân khấu',
  adminStageHint:
    'Mời lần lượt từng người theo thứ tự. Người đó tự chọn một quả: bấm vào quả trứng trên LED (mở khoá LED bằng phím P), hoặc chọn số quả ở đây rồi bấm Đập trứng. Quà trong quả nào thì người đó nhận quà đó.',
  adminReplaceStageConfirm: 'Thay {name} bằng người khác ở lượt lên sân khấu này?',
  adminReplace: 'Vắng: bốc người khác',
  adminReplaceConfirm: 'Thay {name} bằng người khác cho quà "{prize}"?',
  adminColSlot: '#',
  adminColName: 'Người trúng',
  adminColTeam: 'Team',
  adminColPrize: 'Quà',
  adminColState: 'Trạng thái',
  adminHidden: 'Chưa lộ',
  adminShown: 'Đã lộ',
  adminReplacedTag: 'Đã thay',
  adminDrawResult: 'Đã bốc {drawn}/{prizes} quà từ {pool} người',
  adminDrawShort: 'Số người ít hơn số quà: còn {left} quà chưa có người',
  adminDrawFinal: '{n} người vào vòng cuối',

  // Preview harness
  previewTitle: 'Bản xem trước · Rổ trứng may mắn',
  previewNote:
    'Bản này chạy hoàn toàn trong trình duyệt với dữ liệu mẫu 70 member và 38 quà, cùng luật bốc thăm như bản thật. Mở check-in trên trang điều khiển, bấm "Thêm 10 người check-in" vài lần, rồi bắt đầu lượt 1. Tải lại trang là làm lại từ đầu. Mã QR trên LED chỉ quét được ở bản deploy thật.',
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
  previewAdmin: 'Trang điều khiển',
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
