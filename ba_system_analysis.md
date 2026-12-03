# Tài liệu Phân tích Hệ thống & Luồng Nghiệp vụ — Tứng Mèo Hub (MindX Teacher Assistant)

> [!NOTE]
> Tài liệu này được tổng hợp trực tiếp từ toàn bộ mã nguồn hiện tại của dự án `Tứng Mèo Hub — MindX Teacher Assistant` (phiên bản `1.0.0`) nhằm phục vụ Business Analyst (BA) nắm bắt đầy đủ chức năng, quy tắc nghiệp vụ, luồng dữ liệu và các điểm tích hợp hệ thống.

---

## 1. Tổng quan Hệ thống & Kiến trúc

### 1.1. Mục tiêu sản phẩm
**Tứng Mèo Hub** là một **Chrome Extension (Manifest V3)** đóng vai trò trợ lý tự động hóa cho Giáo viên tại MindX Technology School, giải quyết 4 nhóm công việc chính:
1. **Tự động hóa thao tác trên MindX LMS**: Đồng bộ lớp học, buổi học, danh sách học viên, tóm tắt buổi học (Summary) và lưu nhận xét học viên lên LMS.
2. **Tạo nội dung bằng AI đa nhà cung cấp**: Sinh tóm tắt buổi học, nhận xét cá nhân hóa từng học viên (có streaming) và nhận xét chung cả lớp.
3. **Báo bài Zalo Phụ huynh**: Tự động tổng hợp tin nhắn báo bài chuẩn định dạng Rich Text (màu sắc whitelist của Zalo PC) và bài tập về nhà (BTVN) cho khối Coding.
4. **Tra cứu Giáo trình & Khảo sát Teacher Point**: Tra cứu 24 khóa học (Robotics & Coding), tạo mã QR hướng dẫn lắp ráp offline, và gửi nhanh phiếu khảo sát Google Form Teacher Point cho khối Robotics.

### 1.2. Kiến trúc kỹ thuật (Extension-First, Zero-Backend)
Hệ thống chạy hoàn toàn trên trình duyệt Chrome (không cần backend Node.js/Express khi vận hành thực tế):
- **UI Layer (`index.html`, `js/main.js`, `js/tabs/*.js`)**: Mở dưới dạng 1 tab riêng của Chrome Extension khi click icon extension. Giao diện gồm **7 tab chức năng** trên Sidebar cố định và **Log Drawer** ở góc trên phải.
- **Service & Bridge Layer (`js/services/*.js`, `js/config/*.js`)**:
  - `apiBridge.js`: Lớp định tuyến giả lập REST API (`/api/...`) chuyển tiếp yêu cầu sang `background.js` qua `chrome.runtime.sendMessage` hoặc gọi trực tiếp các client service (`geminiClient`, `curriculumService`, `teacherPointClient`).
  - `geminiClient.js`: Gọi trực tiếp REST API của 5 nhà cung cấp AI (Google Gemini, OpenAI, Groq, DeepSeek, OpenRouter).
- **Extension Background & Injection Layer (`extension/*.js`)**:
  - `background.js`: Service Worker điều phối trạng thái (`IDLE`, `LOGIN`, `LOAD_CLASSES`, `PROCESS_STUDENTS`, ...), bắt ngầm JWT token qua `chrome.webRequest`, gọi GraphQL hoặc điều khiển tab LMS.
  - `lmsApiClient.js` + `lmsQueries.js`: Cơ chế **Zero-Tab GraphQL API** gọi thẳng tới `https://lms-api.mindx.edu.vn/` (< 0.5s).
  - `content-lms.js` + `main-world.js`: Cơ chế **DOM Fallback** chạy trực tiếp trên tab `lms.mindx.edu.vn` và `base.mindx.edu.vn`, đọc `__reactFiber$` để trích xuất ID thực tế và thao tác UI (Material-UI Drawer, Quill Editor) khi GraphQL lỗi.

---

## 2. Bản đồ 7 Phân hệ Chức năng

| STT | Tab trên Sidebar | Mã Tab (`id`) | Mục đích chính |
|---|---|---|---|
| 1 | **Cấu hình** | `tab-config` | Cấu hình tài khoản LMS, đăng nhập LMS, cấu hình AI (5 providers, auto-model), cấu hình phong cách nhận xét AI. |
| 2 | **Lớp & Buổi học** | `tab-classes` | Quét danh sách lớp đang phụ trách từ LMS, chọn lớp để xem danh sách buổi học (khóa buổi chưa diễn ra). |
| 3 | **Học viên** | `tab-students` | Chỉnh sửa Summary buổi học, điểm danh, xếp loại, gắn tag ghi chú nhanh, lưu nháp tự động 7 ngày, tạo nhận xét đơn lẻ. |
| 4 | **Duyệt & Lưu** | `tab-review` | AI stream nhận xét hàng loạt cho học viên có mặt, chỉnh sửa trực tiếp, lưu từng bạn hoặc lưu tất cả (Summary + Comments) lên LMS. |
| 5 | **Báo bài Zalo** | `tab-zalo` | Tạo mẫu báo bài (Rich Text & Plain Text) gửi nhóm Zalo phụ huynh, nhận xét chung lớp học (AI/Chips), BTVN khối Coding. |
| 6 | **Giáo trình** | `tab-curriculum` | Tra cứu 24 khóa học (Robotics / Coding), mở Slide, link lắp ráp, quản lý link StudentBook, tạo mã QR offline + rút gọn link TinyURL. |
| 7 | **Teacher Point** | `tab-teacher-point` | Gửi nhanh Google Form khảo sát Teacher Point cho khối Robotics (`ROB`) tại **Buổi 4** và **Buổi 8**. |

---

## 3. Phân tích Chi tiết Các Luồng Nghiệp vụ (Business Flows)

### Luồng 1: Cấu hình Hệ thống & Phong cách Nhận xét AI (`tab-config`)

1. **Cấu hình Tài khoản MindX LMS**:
   - Giáo viên chọn cổng LMS (`lms.mindx.edu.vn` hoặc `base.mindx.edu.vn`), nhập Email MindX, Họ tên GVCN (dùng cho mẫu báo bài Zalo), và Mật khẩu.
   - Dữ liệu tự động lưu vào `localStorage` (`mindx_lms_config`) ngay khi gõ.
   - Bấm **"Mở trình duyệt & Đăng nhập LMS"** để kích hoạt luồng đăng nhập tự động (`API_LOGIN`).
2. **Cấu hình AI Đa nhà cung cấp**:
   - Hỗ trợ 5 nhà cung cấp: **Google Gemini**, **OpenAI**, **Groq**, **DeepSeek**, **OpenRouter**.
   - **Tự động nhận diện Provider**: Khi dán API Key, hệ thống kiểm tra prefix (`AIza` → Gemini, `gsk_` → Groq, `sk-or-` → OpenRouter, `sk-` → OpenAI) nếu người dùng chưa chọn thủ công.
   - **Tự động tải & chọn Model tối ưu (`auto`)**: Sau khi nhập/dán key, hệ thống gọi endpoint lấy danh sách model, loại bỏ các model không phải text hoặc đắt tiền/reasoning (`image`, `audio`, `tts`, `pro`, `o1`, `o3`, `reasoner`, `r1`, `opus`...) và ưu tiên model nhanh, tiết kiệm token (hoặc model `:free` trên OpenRouter).
   - Nút **"Kiểm tra kết nối AI"** gửi prompt ngắn (`"Trả lời: OK"`) để xác thực key và model.
3. **Cấu hình Phong cách Nhận xét AI**:
   - **Chế độ Mẫu có sẵn (`preset`)**: 5 phong cách (*Chuẩn sư phạm* [Mặc định], *Ấm áp & Khích lệ*, *Ngắn gọn & Trực diện* [< 50 từ], *Chi tiết & Chuyên sâu*, *Gần gũi & Năng động*).
   - **Chế độ Tùy chỉnh tiêu chí (`custom`)**: Nhập danh sách tiêu chí riêng (có 3 mẫu gợi ý nhanh: *Robotics*, *Coding*, *3 phần chuẩn*) và chọn kiểu xuất (*Đoạn văn liền mạch* hoặc *Gạch đầu dòng theo từng mục*).

---

### Luồng 2: Xác thực Phiên & Đăng nhập MindX LMS

```mermaid
flowchart TD
    A["Bấm Đăng nhập LMS / Gọi API LMS"] --> B{"Đã có JWT hợp lệ trong\nStorage hoặc IndexedDB tab LMS?"}
    B -- Có --> C["Gọi GraphQL API trực tiếp\n(Zero-Tab)"]
    B -- Không --> D["Mở/Tìm tab base.mindx.edu.vn/login"]
    D --> E["Content Script điền Email & Password\n(React Native Setter) + Click Submit"]
    E --> F{"Chờ tối đa 25s chuyển sang\nlms.mindx.edu.vn?"}
    F -- Thành công --> G["Bắt JWT qua webRequest / IndexedDB\nTrạng thái: IDLE (hasSavedSession=true)"]
    F -- Lỗi sai MK / OTP 2FA --> H["Báo lỗi LOGIN_FAILED\nHiển thị thông báo cho GV"]
    C -- HTTP 401/403 hoặc JWT hết hạn --> I["Trả về SESSION_EXPIRED\nSessionGuard hiện popup chuyển về tab Cấu hình"]
```

> [!IMPORTANT]
> **Cơ chế bắt JWT ngầm (`background.js`)**: Extension lắng nghe `chrome.webRequest` tới `https://lms-api.mindx.edu.vn/*` để tự động lưu `Authorization` header (JWT) và `teacherId` (từ query `GetClasses`). Ngoài ra `lmsApiClient.js` có thể đọc trực tiếp `accessToken` từ `indexedDB` (`firebaseLocalStorageDb`) của tab `lms.mindx.edu.vn` đang mở.

---

### Luồng 3: Đồng bộ Lớp học & Danh sách Buổi học (`tab-classes`)

1. **Quét danh sách lớp (`handleSyncClasses`)**:
   - Mặc định kiểm tra cache (`mindx_classes_cache`, TTL = **30 phút**). Khi bấm **"Quét danh sách lớp từ LMS"**, hệ thống truyền `forceRefresh=1` và lọc `status=running`.
   - **Ưu tiên 1 (GraphQL)**: Gọi `GetClasses` tới `lms-api.mindx.edu.vn` với `teacherId`.
   - **Fallback (DOM)**: Nếu GraphQL lỗi, mở/tìm tab `lms.mindx.edu.vn/admin/classes`, quét bảng lớp học và gọi `main-world.js` đọc `__reactFiber$` để lấy `realId` (classId), `classCode`, `courseName`, `teacherName`, `status`, `slotsCount`.
2. **Chọn lớp & Tải danh sách buổi học (`handleSelectClass`)**:
   - Kiểm tra cache buổi học theo `classId` (`mindx_sessions_cache`, TTL = **30 phút**).
   - Nếu không dùng cache:
     - **Ưu tiên 1 (GraphQL)**: Gọi `GetClassById` lấy toàn bộ `slots`, `defaultCommentAreas`, `classSiteId`, `courseProcessId`. Xác định buổi học khả dụng (`isAvailable`) nếu đã có dữ liệu điểm danh, có summary, hoặc ngày học `<=` hiện tại.
     - **Fallback (DOM)**: Điều hướng SPA (`history.pushState` + `popstate`) hoặc load URL `?tab=0&id="<classId>"`, mở `.MuiDrawer-modal` → click tab *"Nhận xét"* / *"Comments"* → quét các thẻ `#1`, `#2`... và kiểm tra trạng thái `disabled`/opacity để khóa các buổi chưa diễn ra.
3. **Chuyển sang Tab Học viên**:
   - Khi bấm **"Xem"** ở một buổi học khả dụng (`isAvailable !== false`), hệ thống chuyển ngữ cảnh sang `tab-students` và tự động tải dữ liệu buổi học.

---

### Luồng 4: Chuẩn bị Dữ liệu Buổi học & Ghi chú Học viên (`tab-students`)

```mermaid
flowchart LR
    A["Chọn Buổi học"] --> B["API_SELECT_SESSION\n(Lấy dữ liệu điểm danh + Summary + Học bù)"]
    B --> C{"LMS đã có Summary?"}
    C -- Có --> D["Hiển thị Summary từ LMS"]
    C -- Chưa --> E["Tải Summary chuẩn từ Giáo trình\n(/api/curriculum/session-summary)"]
    D --> F["Hiển thị bảng Học viên\n(Mặc định xếp loại: Khá)"]
    E --> F
    F --> G{"Có bản nháp trong\nlocalStorage (< 7 ngày)?"}
    G -- Có --> H["Khôi phục bản nháp\n(Summary, Xếp loại, Ghi chú, Trạng thái lưu)"]
    G -- Không --> I["Hiển thị dữ liệu gốc từ LMS"]
```

**Các nghiệp vụ chi tiết trên màn hình Học viên**:
- **Tạo Summary bằng AI**: Bấm **"Tạo nội dung bằng AI"** để gọi `geminiClient.generateSummary` (nếu chưa có API Key sẽ dùng mẫu fallback chuẩn giáo trình).
- **Quản lý bản nháp (Draft Auto-save)**: Mọi thay đổi ở Summary, Điểm danh, Xếp loại, Ghi chú đều tự động lưu vào `localStorage` (`mindx_session_draft_<classCode>_<sessionNumber>`). Bản nháp tự động dọn dẹp sau **7 ngày**. Nút **"Đặt lại dữ liệu gốc từ LMS"** cho phép xóa nháp và tải lại từ LMS.
- **Đổi nhanh phong cách AI**: Thanh trạng thái hiển thị phong cách hiện tại và nút **"Đổi nhanh"** mở popover chọn Preset/Custom Criteria/Kiểu xuất ngay tại chỗ.
- **Thao tác trên từng học viên**:
  - **Điểm danh**: `Có mặt` (`PRESENT`) / `Vắng mặt` (`ABSENT`). Nếu chọn `Vắng mặt`, hàng bị làm mờ và khóa các ô Xếp loại, Ghi chú, Nút tạo nhận xét.
  - **Đặt nhanh xếp loại (Bulk Rating)**: 5 mức (*Giỏi*, *Khá*, *Trung bình khá*, *Trung bình*, *Yếu*) áp dụng cho tất cả học viên `Có mặt`.
  - **Quick Note Chips**: 11 thẻ gắn nhanh (6 thẻ điểm mạnh màu xanh: *Tập trung tốt*, *Chủ động phát biểu*...; 5 thẻ cần cải thiện màu cam: *Cần tập trung hơn*, *Còn hơi rụt rè*...) click để bật/tắt vào ô ghi chú.
  - **Tạo nhận xét đơn lẻ**: Bấm **"Tạo nhận xét"** trên dòng học viên để sinh nhận xét AI riêng cho bạn đó.
  - **Phân loại ngữ cảnh khóa học trong Prompt AI**:
    - Lớp `ROB` (VEX GO / VEX IQ): Bắt buộc 4 tiêu chí (Thái độ, Làm việc nhóm, Lắp ráp & Lập trình với kit, Điều cần cải thiện).
    - Lớp `C4K` (Coding): Bắt buộc 4 tiêu chí (Thái độ, Kỹ năng lập trình, Điều cần cải thiện, Bài tập về nhà trên Denise).
    - Khác: Đánh giá thái độ, kỹ năng thực hành và điều cần cải thiện.

---

### Luồng 5: Sinh Nhận xét AI Hàng loạt & Duyệt / Lưu lên LMS (`tab-review`)

1. **Chuyển sang Duyệt & Lưu (`btn-proceed-to-review`)**:
   - Lọc bỏ hoàn toàn học viên `ABSENT`, chỉ giữ học viên `PRESENT`.
   - Nếu có API Key, tự động chuyển sang `tab-review` và chạy `runReviewAiStreaming()`:
     - Gọi AI sinh nhận xét cho toàn bộ học viên có mặt (hỗ trợ **streaming** đánh chữ trực tiếp lên UI theo thời gian thực; tự động nhảy theo học viên đang được stream trừ khi GV click chọn học viên khác).
     - Với Gemini 3.x / 2.5-flash, cấu hình tối ưu tốc độ (`thinkingLevel: 'MINIMAL'` hoặc `thinkingBudget: 0`). Nếu gặp lỗi `503` quá tải, tự động retry sang model fallback khác.
2. **Rà soát & Chỉnh sửa**:
   - GV chọn từng học viên ở cột trái để xem/sửa nội dung nhận xét ở cột phải (mọi chỉnh sửa tự động lưu vào bản nháp).
   - Có nút **"Tạo lại nhận xét AI"** (chạy lại batch theo phong cách mới nhất).
3. **Lưu lên MindX LMS**:
   - **Lưu từng bạn (`btn-review-fill-single`)**: Xác nhận qua popup → gọi `API_COMMENT_SINGLE` (GraphQL `UpdateSlotComment`, fallback DOM điền Quill Editor).
   - **Lưu tất cả (`btn-review-fill-all`)**:
     - Bước 1: Lưu `Summary` buổi học lên LMS (`API_FILL_SUMMARY`) nếu có nội dung.
     - Bước 2: Lần lượt lưu nhận xét từng học viên có mặt có nội dung nhận xét, cập nhật thanh tiến trình (%) và badge trạng thái từng bạn (`Đang lưu...` → `✓ Đã lưu` hoặc `! Lỗi` kèm nút `↻ Thử lại`).
     - Có nút **"Dừng / Hủy"** (`API_CANCEL`) để ngắt tiến trình giữa chừng.
   - **Modal Kết quả (`showResultModal`)**:
     - Nếu thành công 100%: Đánh dấu bản nháp là `saved` kèm timestamp, hiển thị nhắc nhở nếu lớp & buổi đủ điều kiện làm **Teacher Point**, và cung cấp nút chuyển nhanh **"Sang Báo bài Zalo"**.
     - Nếu lỗi một phần: Liệt kê danh sách học viên lỗi + nguyên nhân để GV bấm "Thử lại".

---

### Luồng 6: Báo bài Zalo Phụ huynh (`tab-zalo`)

1. **Tự động điền ngữ cảnh**:
   - Tự động lấy Tên GV (từ `mindx_teacher_name` hoặc tab Cấu hình), Mã lớp đang thao tác (`window.__mindxActiveClassCode` hoặc `mindx_last_active_workspace`), tự bóc tách Mã khóa học (VD: `PVT-ROB-ARMA26` → `ARMA`) và số buổi học.
2. **Nhận xét chung lớp học (ẩn danh)**:
   - Hiển thị các **Quick Chips** phân nhóm theo `ROB` hoặc `C4K` (3 loại: *Khen ngợi*, *Nhắc nhở nề nếp*, *Tiến độ & Chuyên môn*) + ô ghi chú tình huống thực tế.
   - Có 2 chế độ sinh nội dung:
     - **Tự động ghép mẫu (Rule-based)**: Khi click chip hoặc gõ ghi chú, hệ thống ghép thành 2–3 dòng (`- Thái độ & Nề nếp`, `- Tiến độ & Tiếp thu`, và tự động thêm `- Lưu ý phụ huynh` nếu có chip nề nếp hoặc tiến độ chậm/khó).
     - **Tạo bằng AI (`btn-zalo-ai-class-comment`)**: Gửi các chip, ghi chú và xu hướng đánh giá ẩn danh (tổng hợp từ bản nháp học viên, không nêu tên HS) để AI viết nhận xét tự nhiên.
3. **Xuất mẫu Báo bài chuẩn Zalo PC**:
   - Sinh song song **Rich Text HTML** (dùng inline RGB whitelist của Zalo PC: Cam `rgb(242, 120, 6)`, Đỏ `rgb(219, 52, 46)`, Xanh lá `rgb(21, 168, 95)`, Đen `rgb(8, 28, 54)`) và **Plain Text** (có emoji).
   - Nội dung gồm: Lời chào GVCN → Tóm tắt & Linh kiện/Kiến thức → Mục tiêu → Nhận xét lớp học (nếu có) → Gợi ý ba mẹ trò chuyện cùng con (nếu có) → Tài liệu buổi học (Slide, Ôn tập, Extra links, StudentBook cho Robotics) → Bài học tiếp theo → Lời cảm ơn.
4. **Khối Bài tập về nhà (BTVN) — Chỉ hiển thị cho khối Coding (`isCodingCourse`)**:
   - Tự động ẩn với khối Robotics.
   - Hỗ trợ nhập tên bài trên hệ thống **Denise** và số trang **StudentBook** (từ trang... đến trang..., tự lưu vào `mindx_curriculum_overrides`).
   - **Quy tắc đặc biệt theo lộ trình Python**:
     - `PTB/PTA/PTI` tại **Buổi 5** hoặc **Buổi 9**: Chuyển thành thông báo ôn tập **Checkpoint 1 / Checkpoint 2** (không nhắc Denise).
     - `PTA/PTI` từ **Buổi 10–14**: Chuyển thành thông báo tập trung **Sản phẩm cuối khóa** (không nhắc Denise).
     - Tại **Buổi 4** hoặc **Buổi 8**: Tự động đính kèm danh sách các buổi cần ôn tập cho kỳ kiểm tra Checkpoint buổi kế tiếp.
   - Nút **Copy Báo bài**, **Copy BTVN**, **Copy Tất cả** ghi đồng thời `text/html` và `text/plain` vào Clipboard.

---

### Luồng 7: Kho Giáo trình 24 Khóa học (`tab-curriculum`)

1. **Phân loại & Hiển thị**:
   - Gồm **24 khóa học** chia làm 2 nhóm trên Topbar:
     - **Robotics (10 khóa)**: `PRE` (`PREB`, `PREA`, `PREI`), `ARM` (`ARMB`, `ARMA`, `ARMI`), `SEMI` (`SEMIB`, `SEMIA`, `SEMII`), `ROBOGEN`.
     - **Coding - C4K (15 khóa theo cấu hình index)**: `SCRATCH` (`SB`, `SA`, `SI`), `GAMEMAKER` (`GB`, `GA`, `GI`), `PYTHON` (`PTB`, `PTA`, `PTI`), `WEB_JS` (`JSB`, `JSA`, `JSI`), `COMPUTER_SCIENCE` (`CSB`, `CSA`, `CSI`). *(Lưu ý: `index.json` thực tế chứa 25 mã khóa học nếu tính cả 10 Robotics + 15 Coding).*
   - Hiển thị dạng **Bento Grid 2 cột** cho các buổi học (mỗi thẻ có nút **Lắp ráp** [Robotics], **Mở Slide**, **Mã QR** [Robotics]).
2. **StudentBook & Tài liệu lắp ráp tham khảo**:
   - Với khối Coding: Nút **StudentBook** mở modal cho phép xem/cập nhật link StudentBook dùng chung cho cả cụm hoặc riêng khóa học (lưu vào `mindx_studentbook_overrides`).
   - Với khóa có `referenceBuilds`: Hiển thị dropdown **"Tài liệu lắp ráp tham khảo"**.
3. **Tạo Mã QR Offline & Rút gọn link (`openQrModal`)**:
   - Dùng thuật toán QR Code thuần JS (`qrGenerator.js`, chuẩn ISO/IEC 18004, không cần thư viện ngoài, tương thích CSP Manifest V3) để render SVG QR Code 240x240px ngay lập tức.
   - Đồng thời gọi API `tinyurl.com/api-create.php` (có cache `mindx_short_url_cache`) để hiển thị link ngắn và nút sao chép link. Hỗ trợ chuyển tab nếu 1 buổi có nhiều mô hình lắp ráp (`builds.length >= 2`).

---

### Luồng 8: Teacher Point — Khảo sát Robotics (`tab-teacher-point`)

```mermaid
flowchart TD
    A["Vào tab Teacher Point"] --> B{"Kiểm tra điều kiện:\nMã lớp chứa 'ROB' VÀ\nBuổi == 4 hoặc 8?"}
    B -- Không đạt --> C["Hiển thị màn hình khóa (tp-locked-box)\nGiải thích lý do & nút quay lại Lớp học"]
    B -- Đạt --> D["Hiển thị giao diện gửi khảo sát (tp-active-box)"]
    D --> E["Tải cấu trúc Google Form\n(Parse FB_PUBLIC_LOAD_DATA_ & fbzx)"]
    E --> F["Tự động gợi ý Cơ sở theo tiền tố mã lớp\n(VD: PVT -> Phan Văn Trị, QT -> Quang Trung...)"]
    F --> G["GV tick chọn học viên\n(Mặc định chọn HS Có mặt)"]
    G --> H["Bấm Gửi nhanh toàn bộ"]
    H --> I["Vòng lặp từng HS: Build payload (80% điểm 5 / 20% điểm 4,\nrandom không trùng từ Bank nhận xét) -> POST /formResponse"]
    I --> J["Kiểm tra HTML xác nhận đã ghi lại câu trả lời\nCập nhật trạng thái từng HS"]
```

- **Quy tắc nghiệp vụ quan trọng**:
  - Chỉ mở khóa khi `classCode` chứa `"ROB"` và `sessionNumber` là `4` hoặc `8`. Khi đủ điều kiện, badge đỏ `Buổi 4` / `Buổi 8` tự động hiện trên Sidebar.
  - Có sẵn bảng ánh xạ 22 tiền tố cơ sở (`CAMPUS_PREFIX_MAP`: `PVT`, `PXL`, `QT`, `TC`, `TK`, `NX`, `SH`, `NTT`, `PMH`, `PNL`, `LLQ`, `TT`, `LBB`, `KTL`, `LVV`, `PVD`, `MK`, `NCT`, `NPS`, `HDT`, `NVC`, `LB`).
  - Tự động điền đánh giá tích cực (80% chọn 5 điểm, 20% chọn 4 điểm) và chọn ngẫu nhiên không trùng lặp câu trả lời mở từ `ACTIVITY_REWARD_BANK` (18 mẫu) và `TEACHER_MESSAGE_BANK` (18 mẫu).
  - Nếu Google Form yêu cầu đăng nhập tài khoản Google MindX, hệ thống thử `credentials: 'omit'` trước, nếu bị redirect sang `accounts.google.com` sẽ thử lại với `credentials: 'include'`.

---

### Luồng 9: Nhật ký Hệ thống (Log Drawer)

- Nút **Nhật ký (`log-counter-number`)** trên Topbar (ẩn khi ở tab Giáo trình) tự động poll `API_LOGS` mỗi **3 giây** (giới hạn lưu tối đa 150 dòng log gần nhất trong `chrome.storage.local` dưới key `mindx_automation_logs`).
- Phân loại màu theo level: `INFO` (xanh dương), `WARN` (vàng), `ERROR` (đỏ).

---

## 4. Tổng hợp Dữ liệu Lưu trữ & Điểm lưu ý cho BA

### 4.1. Bảng lưu trữ cục bộ (`localStorage` & `chrome.storage.local`)

| Storage Key | Nơi lưu | Mục đích | Thời hạn / Ghi chú |
|---|---|---|---|
| `mindx_lms_config` | `localStorage` | URL LMS, Email, Họ tên GVCN, Mật khẩu | Lưu vĩnh viễn tại máy GV |
| `mindx_gemini_config` | `localStorage` + `chrome.storage` | Provider đang chọn, API Keys & Model của 5 providers | Lưu vĩnh viễn tại máy GV |
| `commentStyleConfig` | `localStorage` + `chrome.storage` | Chế độ (`preset`/`custom`), `presetId`, `customCriteria`, `outputFormat` | Lưu vĩnh viễn |
| `mindx_classes_cache` | `chrome.storage.local` | Cache danh sách lớp học từ LMS | TTL **30 phút** |
| `mindx_sessions_cache` | `chrome.storage.local` | Cache danh sách buổi học theo `classId` | TTL **30 phút** |
| `mindx_session_draft_<code >_<num>` | `localStorage` | Bản nháp Summary, HS, điểm danh, xếp loại, ghi chú, trạng thái lưu | Tự xóa sau **7 ngày** |
| `mindx_studentbook_overrides` | `localStorage` | Link StudentBook tùy chỉnh theo cụm/mã khóa | Lưu vĩnh viễn |
| `mindx_curriculum_overrides` | `localStorage` | Chỉnh sửa buổi học (link lắp ráp, số trang StudentBook) | Lưu vĩnh viễn |
| `mindx_short_url_cache` | `localStorage` | Cache link rút gọn TinyURL cho mã QR | Lưu vĩnh viễn |
| `mindx_lms_jwt_session` | `chrome.storage.local` | Firebase JWT token, `expMs`, `userId`, `teacherId` | Theo hạn JWT của LMS |

### 4.2. Các điểm lưu ý & Rủi ro nghiệp vụ cần BA quan tâm
1. **Phụ thuộc cấu trúc LMS MindX**: Cơ chế GraphQL (`lmsQueries.js`) và DOM Fallback (`content-lms.js`, `main-world.js`) phụ thuộc vào schema GraphQL và class CSS/React Fiber của `lms.mindx.edu.vn`. Nếu MindX nâng cấp LMS thay đổi schema hoặc cấu trúc DOM Drawer, cần cập nhật lại query/selector tương ứng.
2. **Bảo mật thông tin cục bộ**: Mật khẩu LMS và API Key AI được lưu dạng plain-text trong `localStorage` / `chrome.storage.local` của trình duyệt (dù UI có nhãn *"Bảo mật cục bộ"*). BA cần lưu ý nếu có yêu cầu nâng cấp mã hóa hoặc chính sách bảo mật doanh nghiệp.
3. **Số lượng khóa học hiển thị vs thực tế**: UI/mô tả ghi *"24 khóa học"*, nhưng trong `data/curriculum/index.json` hiện có **25 mã khóa học** (10 Robotics + 15 Coding).
4. **Dữ liệu dự phòng (Mock Data) khi lỗi tải HS**: Trong `students.js` (hàm `loadStudentsForSession`), nếu gọi API lấy danh sách học viên bị lỗi mạng/ngoại lệ, hệ thống tự sinh 6 học viên giả lập (`generateMockStudents`). BA cần cân nhắc xem hành vi này có nên giữ hay nên báo lỗi rõ ràng để tránh GV lưu nhầm dữ liệu giả.
5. **File dư thừa từ kiến trúc cũ**: `package.json` (chứa `express`, `playwright`) và `js/tabs/automation.js` là phần code từ kiến trúc server Express cũ, hiện tại `main.js` và `manifest.json` không sử dụng đến.
