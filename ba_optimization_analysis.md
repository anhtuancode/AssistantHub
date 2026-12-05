# Tài liệu Phân tích Hiện trạng & Đánh giá Tối ưu Hệ thống (v2.0 — Post-Cleanup Audit)
## Dự án: Tứng Mèo Hub — MindX Teacher Assistant (`AssistantHub/`)

- **Phiên bản tài liệu:** 2.0 (Cập nhật sau các đợt vá lỗi, dọn dead code và tối ưu AI Batching)
- **Ngày cập nhật:** 05/12/2026
- **Phạm vi:** Đánh giá lại toàn bộ mã nguồn `AssistantHub/` sau khi đã hoàn tất xử lý nhóm `OPT-A1..A3`, xóa tính năng AI tạo Summary/AI nhận xét lớp, và triển khai tối ưu AI (`OPT-B1`, `OPT-B2`, `OPT-B4`, `OPT-B5`, Balanced Adaptive Batching). Xác định chính xác **những gì đã đạt được** và **những gì còn cần sửa/tái cấu trúc** cho phương án nâng cấp tiếp theo (bao gồm lộ trình tách Hybrid Web + Extension `MeoHub/`).
- **Tài liệu liên quan:** [ba_system_analysis.md](file:///d:/MeoHub/AssistantHub/ba_system_analysis.md)

---

## 1. Tổng hợp Kết quả Đã tối ưu & Chỉ số Mã nguồn Hiện tại

Qua các đợt chỉnh sửa gần nhất, toàn bộ lỗi chức năng P0, dead code UI và điểm nghẽn token AI lớn nhất đã được xử lý và kiểm chứng qua test suite (`39/39` test chính + `8` unit test bổ sung ở scratch, `0` lỗi cú pháp, `0` vi phạm CSP MV3):

### Bảng 1.1 — Các hạng mục ĐÃ hoàn thành & xác minh

| Mã hạng mục | Nội dung đã thực hiện | Tệp liên quan |
|---|---|---|
| **`OPT-A1` + Dọn AI Lớp** | Xóa bỏ nút **"Tạo nhận xét lớp bằng AI"** (`#btn-zalo-ai-class-comment`), xóa `aiClassCommentLines`, `getAnonymousStudentTendency()`, `generateClassSummaryComment()` và `.zalo-ai-class-btn`; giữ nguyên quick chips offline & ô ghi chú lớp. | `index.html`, `styles.css`, `js/tabs/zalo.js`, `js/services/geminiClient.js` |
| **Xóa AI Tạo Summary** | Xóa nút **"Tạo nội dung bằng AI"** (`#btn-ai-generate-summary`), xóa handler trong tab Học viên, xóa route `/api/gemini/summary`, `generateSummary()`, `_fallbackSummary()` và test thừa; giữ nguyên khung Summary + tự điền giáo trình + lưu LMS. | `index.html`, `js/tabs/students.js`, `js/services/apiBridge.js`, `js/services/geminiClient.js`, `src/tests/run_tests.js` |
| **`OPT-A2`** | Đồng bộ lấy tên GV từ `chrome.storage.local` qua `loadLmsConfig()` ở `zalo.js` & `config.js`; xóa `STORAGE_KEY_LMS`, `STORAGE_KEY_GEMINI` và đoạn fallback đọc `localStorage` cũ trong `getGeminiConfig()`. | `js/tabs/zalo.js`, `js/tabs/config.js` |
| **`OPT-A3`** | Xóa dead modal `#modal-build-url` (`openBuildUrlModal`, `handleSaveBuildUrl`); đồng bộ số lượng **`25` khóa học**; viết lại `README.md` theo kiến trúc Chrome Extension MV3. | `index.html`, `js/tabs/curriculum.js`, `js/services/curriculum.js`, `js/main.js`, `manifest.json`, `README.md` |
| **`OPT-B1`** | Tham số hóa `buildStylePrompt(styleConfig, { courseType })`, tách 2 ví dụ mẫu ngắn riêng cho `ROB` và `C4K` (không rò rỉ từ khóa phần cứng sang lớp Coding). | `js/config/commentStyles.js`, `js/services/geminiClient.js` |
| **`OPT-B2`** | Bỏ chuỗi `studentId` 24 ký tự khỏi payload & `responseSchema` gửi LLM; tách chỉ dẫn định dạng theo provider (Gemini dùng JSON Array, OpenAI-compatible dùng NDJSON); ánh xạ ngược `id -> studentId` tại client. | `js/services/geminiClient.js` |
| **`OPT-B4`** | Trích xuất `_getFallbackModelCandidates()`, bật tự động xoay vòng model dự phòng cùng provider khi chunk batch gặp `429`/`503` (chỉ fallback khi chunk chưa stream xong phần nào). | `js/services/geminiClient.js` |
| **`OPT-B5`** | Cắt bỏ spread `...st` trong `review.js`, chỉ gửi DTO 7 trường tối giản (`id`, `studentId`, `name`, `attendance`, `rating`, `note`, `studentIndex`). | `js/tabs/review.js` |
| **Balanced Adaptive Batching** | Triển khai `_getAdaptiveChunkLimit()` (`concise <= 10`, `standard/warm/friendly <= 8`, `detailed/custom <= 6`) và `_splitTasksBalanced()` chia đều kích thước chunk + bổ sung chỉ dẫn đa dạng câu mở đầu. | `js/services/geminiClient.js` |

### Bảng 1.2 — Quy mô mã nguồn sau khi dọn dẹp (Đo thực tế)

| Thành phần | Tệp nguồn | Số dòng | Dung lượng (Bytes) | Thay đổi so với v1.0 |
|---|---|---:|---:|---|
| Bộ kiểm thử tự động | `src/tests/run_tests.js` | 3,174 | 158,386 | -20 dòng (bỏ test `generateSummary`) |
| LMS GraphQL & Checkpoint Core | `extension/lmsApiClient.js` | 2,081 | 85,959 | Giữ nguyên — **vẫn là God Module #1** |
| AI Multi-Provider Client | `js/services/geminiClient.js` | 1,450 | 75,274 | **-82 dòng / -4.25 KB** (nhưng thêm fallback + adaptive batching) |
| UI Tab Học viên & Điểm danh | `js/tabs/students.js` | 1,797 | 71,786 | **-40 dòng / -1.56 KB** |
| UI Shell & Modals | `index.html` | 870 | 69,895 | **-28 dòng / -2.89 KB** |
| Stylesheet toàn cục | `css/styles.css` | 3,085 | 60,084 | **-15 dòng / -0.29 KB** |
| UI Tab Báo bài Zalo | `js/tabs/zalo.js` | 1,040 | 48,345 | **-84 dòng / -3.86 KB** |
| Extension Service Worker | `extension/background.js` | 1,123 | 43,068 | Giữ nguyên |
| UI Tab Giáo trình | `js/tabs/curriculum.js` | 705 | 25,186 | **-60 dòng / -2.49 KB** |
| Cầu nối Extension | `js/services/apiBridge.js` | 468 | 17,778 | -4 dòng |
| Dữ liệu Giáo trình | `data/curriculum/*.json` (26 file) | — | 565,261 | Giữ nguyên (~552 KB) |

---

## 2. Đánh giá lại: Những gì CÒN CẦN SỬA cho Phương án Đề xuất

Sau khi giải quyết xong lớp lỗi chức năng và tối ưu AI cốt lõi, các vấn đề còn lại tập trung vào **3 nhóm**: **(1) Lỗi hiệu năng & bảo mật nhỏ có thể vá ngay**, **(2) Điều kiện bắt buộc để tách kiến trúc Hybrid Web + Extension**, và **(3) Tái cấu trúc mô-đun dài hạn**.

---

### Nhóm 1 — Các điểm cần sửa ngay trên `AssistantHub/` (Quick Wins — P1)

#### `OPEN-01` [P1 — CPU / Service Worker Wakeup] Polling Log Drawer 3 giây/lần khi Drawer đang đóng
- **Vị trí:** `js/main.js:132-151` (`setupLogDrawer`).
- **Hiện trạng:** `setInterval(fetchLogs, 3000)` vẫn chạy liên tục ngay cả khi Log Drawer đóng hoặc giáo viên chỉ xem Giáo trình/Zalo, đánh thức MV3 Service Worker 20 lần/phút.
- **Cần sửa:** Chỉ đọc log khi bấm mở Drawer hoặc dùng `chrome.storage.onChanged` lắng nghe trực tiếp `mindx_automation_logs` (cập nhật 0ms, bỏ polling).

#### `OPEN-02` [P1 — Security / DOM XSS] `logBox.innerHTML` chưa escape HTML
- **Vị trí:** `js/main.js:141`.
- **Hiện trạng:** `${log.time}`, `${log.level}`, `${log.message}` vẫn chèn thẳng vào `innerHTML`. Nếu thông báo lỗi từ LMS/API chứa ký tự HTML (`<`, `>`), markup sẽ bị render trực tiếp trong Extension page.
- **Cần sửa:** Tạo node DOM bằng `textContent` hoặc đi qua `escapeHtml()`.

#### `OPEN-03` [P1 — Concurrency] Race condition trong `appendLog()` của `background.js`
- **Vị trí:** `extension/background.js:24-32` (`appendLog`), `51-60` (`setState`).
- **Hiện trạng:** `chrome.storage.local.get` rồi `set` không có hàng đợi tuần tự. Khi 2 luồng batch hoặc `setState` ghi log đồng thời, có thể ghi đè làm mất log.
- **Cần sửa:** Dùng promise queue tuần tự hoặc ring-buffer flush theo chu kỳ ngắn.

#### `OPEN-04` [P2 — Ghi nhận lại đánh giá `OPT-B3`] Không nên siết `maxTokens`, chưa cần nén `objectives`
- **Đánh giá lại sau kiểm tra thực tế:**
  - **Không siết `maxTokens`:** Do LLM tính phí theo output token thực sinh (không tính theo trần `maxTokens`), giữ trần rộng (`chunk.length * 420..450`) giúp tránh lỗi `MAX_TOKENS` cắt cụt JSON tiếng Việt có dấu.
  - **Chưa cần nén `objectives`:** `review.js:754-759` hiện chỉ truyền `{ classCode, title, sessionNumber, summary }`, không truyền `objectives` vào `generateBatchComments`. Chỉ cần xử lý nếu sau này truyền thêm `objectives`.

---

### Nhóm 2 — Hạng mục BẮT BUỘC trước khi tách Hybrid Monorepo (`MeoHub/`)

Nếu triển khai phương án **Hybrid (Web App cho Giáo trình/QR/Zalo nhanh + Chrome Extension MV3 cho LMS/AI/Teacher Point)**, bắt buộc phải xử lý 4 điểm sau để tránh gãy luồng và giảm tốc độ tải Web:

#### `OPEN-05` [P1 — Web Performance] Nạp háo 26 file giáo trình (`565 KB`) & Deep Clone thừa
- **Vị trí:** `js/services/curriculum.js` (`getAllCourses`).
- **Vấn đề:** `getAllCourses()` tải toàn bộ 25 file JSON khóa học cùng lúc và `JSON.parse(JSON.stringify(...))` mỗi lần đọc. Trên Web App (Cloudflare Pages / Vercel), việc tải 552 KB JSON ngay khi mở trang sẽ làm chậm lần truy cập đầu tiên trên di động.
- **Cần sửa:** Tách `getCourseIndex()` (chỉ tải `index.json` để render danh sách) và `getCourseByCode(code)` (lazy-load từng file `<CODE>.json` theo nhu cầu, cache kèm `schemaVersion`).

#### `OPEN-06` [P1 — DRY / Single Source of Truth] Trùng lặp quy tắc nghiệp vụ ở 2–7 nơi
- **Hiện trạng thực tế sau đợt dọn code:**
  - `escapeHtml()` / `escapeHtmlText()` vẫn bị nhân bản ở **7 file** (`classes.js`, `curriculum.js`, `review.js`, `students.js`, `teacherPoint.js`, `zalo.js`, `lmsApiClient.js`).
  - Phân loại khóa học (`ROB` vs `C4K`) & nhận diện Checkpoint bị nhân bản ở **6 file** (`geminiClient.js`, `students.js`, `zalo.js`, `curriculum.js`, `teacherPoint.js`, `lmsApiClient.js`).
  - Logic chấm & tính điểm Checkpoint (`hasScale1to5Rates`, `isParentSurveyArea`, `isCompetencyRateArea`, `round2`, `computeRank`) bị viết song song ở cả UI (`students.js`) và Service Worker (`lmsApiClient.js`).
  - `copyToClipboard()` lặp ở `zalo.js` và `curriculum.js`.
- **Cần sửa:** Rút toàn bộ về `shared/js/` và chuyển `background.js` trong `manifest.json` sang `"type": "module"` để Service Worker dùng chung trực tiếp ES Module với UI/Web.

#### `OPEN-07` [P1 — Hybrid Storage Boundary] `42` lời gọi `localStorage` trực tiếp
- **Vị trí:** Đo thực tế hiện có **42 lời gọi** ở 7 file (`students.js`: 11, `curriculum.js`: 7, `storageService.js`: 7, `config.js`: 7, `zalo.js`: 6, `commentStyles.js`: 3, `classes.js`: 1).
- **Cần sửa:** Tạo `StorageAdapter` (`chrome.storage.local` cho Extension vs `localStorage` cho Web) cho các service dùng chung (`curriculum.js`, `qrGenerator.js` cache rút gọn link). Tuyệt đối giữ `mindx_lms_config`, `mindx_gemini_config` (AI keys) và `mindx_lms_auth_v1` nằm riêng trong `chrome.storage.local` của Extension.

#### `OPEN-08` [P1 — Security & Resilience] Độ bền tích hợp ngoài & Cửa giao tiếp Web ↔ Extension
- **Vị trí:** `extension/lmsQueries.js`, `extension/lmsApiClient.js`, `extension/main-world.js`, `js/services/teacherPointClient.js`.
- **Cần sửa:**
  - Khi mở `externally_connectable` từ Web sang Extension (`MeoHub`), chỉ whitelist đúng các message không nhạy cảm (kiểm tra kết nối extension, nhận context lớp/buổi để mở tab Extension), không cho phép Web đọc API key hay cookie/JWT.
  - Bổ sung kiểm tra cấu trúc tối thiểu cho GraphQL/Google Form response (`LMS_SCHEMA_CHANGED`, `FORM_STRUCTURE_CHANGED`) để báo lỗi rõ ràng khi bên thứ ba đổi cấu trúc.

---

### Nhóm 3 — Tái cấu trúc Quy mô lớn & Hạ tầng Test (P2)

#### `OPEN-09` [P2 — Modularity] Tách 4 tệp quá khổ & HTML/CSS đơn khối
- `extension/lmsApiClient.js` (**2,081 dòng / 86 KB**) → tách thành `lmsAuth`, `lmsGraphqlClient`, `lmsCheckpointEngine`, `lmsSyncService`.
- `js/tabs/students.js` (**1,797 dòng / 71.8 KB**) → tách `studentsDraftStore`, `checkpointGradeSimulator`, `studentsQuickNotePopover`, `studentsCheckpointModal`.
- `js/services/geminiClient.js` (**1,450 dòng / 75.3 KB**) → tách `aiTransport`, `aiStreamParser`, `aiPromptBuilder`, `aiFallbackTemplates`.
- `js/tabs/zalo.js` (**1,040 dòng / 48.3 KB**) → tách `homeworkTemplates` (`PTB_HOMEWORK_CONFIG`, v.v.) sang `shared/` để Web App dùng chung với Extension.
- `index.html` (**870 dòng**) và `css/styles.css` (**3,085 dòng**) → tự nhiên được tách gọn khi chia đôi sang `apps/web` và `apps/extension`.

#### `OPEN-10` [P2 — Testability] Nâng cấp Test Runner (`src/tests/run_tests.js`)
- `run_tests.js` hiện dài **3,174 dòng (158 KB)**, vẫn nạp ES module bằng cách regex-patch `import` và mã hóa Base64 `data:text/javascript;base64,...` (như đã thấy khi sửa `zalo.js` phải giữ import động để không làm gãy regex của `run_tests.js`).
- **Cần sửa:** Tách thành nhiều file `*.test.js` theo từng domain và chạy trực tiếp qua `node --test` chuẩn ESM.

---

## 3. Lộ trình Đề xuất Tiếp theo

| Giai đoạn | Phạm vi | Mục tiêu |
|---|---|---|
| **Giai đoạn A — Vá nhanh trước khi tách repo** | `OPEN-01` (tắt poll 3s), `OPEN-02` (fix log XSS), `OPEN-03` (queue `appendLog`) | Chốt bản `AssistantHub` ổn định, bảo mật, nhẹ CPU/pin (~30–45 phút). |
| **Giai đoạn B — Chuẩn hóa `shared/` & `StorageAdapter`** | `OPEN-05` (lazy-load giáo trình), `OPEN-06` (gom `escapeHtml`, `courseRules`, `checkpointScoring`, `clipboard`), `OPEN-07` (`StorageAdapter`) | Tạo lớp lõi dùng chung duy nhất trước khi nhân đôi giao diện sang Web & Extension. |
| **Giai đoạn C — Triển khai Hybrid Monorepo `MeoHub/`** | `OPEN-08`, `OPEN-09`, `OPEN-10` | Phân tách `apps/web` + `apps/extension` + scripts build/pack `.zip` + tách `*.test.js`. |
