# Báo cáo Phân tích Nghiệp vụ (BA Report)
## Hệ thống: Tứng Mèo Hub — MindX Teacher Assistant (`AssistantHub`)

- **Ngày lập báo cáo:** 05/12/2026
- **Mô hình kiến trúc:** Chrome Extension Manifest V3 (100% Client-Side, Zero-Backend)
- **Trạng thái kiểm thử:** 43/43 automated tests đạt chuẩn (`AssistantHub/src/tests/run_tests.js`), 0 lỗi cú pháp, 0 vi phạm CSP MV3.
- **Tài liệu kỹ thuật liên quan:** [ba_optimization_analysis.md](file:///d:/MeoHub/AssistantHub/ba_optimization_analysis.md)

---

## 1. Tổng quan Mô hình & Kiến trúc Hệ thống

**Tứng Mèo Hub** là trợ lý tự động hóa công việc giảng dạy dành cho Giảng viên tại **MindX Technology School**, được xây dựng theo mô hình **Chrome Extension Manifest V3 thuần Client-Side (không dùng Backend Server trung gian)**.

### Sơ đồ Kiến trúc Giao tiếp

```mermaid
flowchart LR
    UI["Giao diện 7 Tab<br/>(index.html + js/tabs/*.js)"]
    Bridge["API Bridge & Cache 30p<br/>(js/services/apiBridge.js)"]
    SW["Service Worker<br/>(extension/background.js)"]
    GQL["Ưu tiên 1: Zero-Tab GraphQL<br/>(lmsApiClient.js + lmsQueries.js)"]
    DOM["Ưu tiên 2: DOM / React Fiber<br/>(content-lms.js + main-world.js)"]
    LMS["MindX LMS API<br/>(lms-api / base-api)"]
    AI["5 AI Providers<br/>(Gemini, OpenAI, Groq, DeepSeek, OpenRouter)"]
    Ext["Tiện ích ngoài<br/>(Google Form Teacher Point, TinyURL)"]

    UI <--> Bridge
    Bridge <-->|Message / Port Streaming| SW
    SW --> GQL
    SW -.->|Fallback khi cần| DOM
    GQL <-->|JWT Session| LMS
    DOM <--> LMS
    UI <-->|Streaming / Adaptive Batch| AI
    UI <--> Ext
```

### Phân tách Lưu trữ 2 Tầng
- **`chrome.storage.local` (Dữ liệu phiên & bảo mật):**
  - Tài khoản LMS, API Keys của 5 AI Providers và cấu hình phong cách nhận xét được **mã hóa cục bộ AES-GCM 256-bit** (`storageService.js`).
  - Phiên JWT LMS (`mindx_lms_jwt_session`), ngữ cảnh lớp/buổi đang làm việc, cache danh sách lớp & buổi học (**TTL 30 phút**), và nhật ký thực thi.
- **`localStorage` (Dữ liệu làm việc cục bộ):**
  - Bản nháp buổi học theo mã lớp + số buổi (`mindx_session_draft_<classCode>_<sessionNumber>`, **TTL 7 ngày**) giúp không mất dữ liệu khi chuyển tab hoặc đóng trình duyệt.
  - Ghi đè giáo trình, link StudentBook và tùy chỉnh cục bộ.

---

## 2. Báo cáo Chi tiết các Nhóm Tính năng

| STT | Phân hệ (Tab) | Chức năng chính | Cơ chế kỹ thuật nổi bật |
|---:|---|---|---|
| **1** | **Cấu hình & Bảo mật** (`tab-config`) | - Kết nối & kiểm tra phiên MindX LMS.<br>- Cấu hình **5 AI Providers** (Gemini, OpenAI, Groq, DeepSeek, OpenRouter).<br>- Chọn **5 mẫu phong cách nhận xét** hoặc tự thiết lập tiêu chí tùy chỉnh (đoạn văn / gạch đầu dòng). | - Mã hóa AES-GCM 256-bit cục bộ.<br>- Tự nhận diện provider theo prefix API Key.<br>- Tự lọc & chọn model tiết kiệm/tốc độ cao; tắt/giảm *thinking* (`MINIMAL` / `budget: 0`) cho Gemini 2.5/3.x. |
| **2** | **Lớp & Buổi học** (`tab-classes`) | - Đồng bộ danh sách lớp phụ trách & 14 buổi học từ LMS.<br>- Lấy cả lớp **đang chạy (`RUNNING`)** và lớp **vừa kết thúc (`FINISHED`) trong vòng 7 ngày** để giáo viên kịp hoàn tất nhận xét cuối khóa. | - **Zero-Tab GraphQL** (`GetClasses`, `GetClassById`), không cần mở tab LMS.<br>- Cache 30 phút mở lại tức thì (0ms), hỗ trợ làm mới thủ công. |
| **3** | **Học viên & Ghi chú** (`tab-students`) | - Hiển thị danh sách học viên, điểm danh (`Có mặt`/`Vắng`), xếp loại nhanh (`Giỏi` → `Yếu`).<br>- Tự động điền Summary buổi học từ giáo trình.<br>- **Quick-Note Tags** phân hóa theo loại khóa (**ROB** vs **C4K**) và loại buổi (**Thường / Checkpoint / Buổi 14**).<br>- Chấm điểm **Checkpoint** (ROB 4, 8; C4K 5, 9) và **Buổi 14 Final**. | - **Buổi Checkpoint:** Nhập điểm Thực hành + số câu Trắc nghiệm + chấm ĐNL 1–5; tự tính tổng 2 chữ số thập phân & tra Rank động theo `checkpointGradeTrees` / `configEvaluationRank`.<br>- **Buổi 14 Final:** Chỉ cần nhập **1 con số Điểm Demo tổng** (vd `4.5`) → tự phân bổ đều bước `0.25` khớp các tiêu chí `demoQuestions`, kết hợp ĐNL tính tổng (**60% Demo + 40% ĐNL**) & tra Rank; có modal **Chi tiết** chỉnh từng mục. |
| **4** | **Duyệt & Lưu LMS** (`tab-review`) | - Sinh nhận xét AI hàng loạt (bỏ qua học viên `ABSENT`), rà soát & chỉnh sửa trực tiếp.<br>- Lưu từng bạn hoặc lưu tất cả lên LMS kèm thanh tiến độ & nút Hủy.<br>- **Luồng Buổi 14 tách bạch 3 phần:**<br>  1. *Nhận xét Sản phẩm học viên* (buổi thuyết trình, slide, hỏi đáp BGK).<br>  2. *Điểm Final* (Demo + ĐNL + Rank).<br>  3. *Thư từ MindX* (3 ô tự điền từ giáo trình, cho phép GV tự chỉnh sửa). | - **Balanced Adaptive Batching** + Streaming theo từng học viên + tự động fallback model dự phòng khi gặp `429`/`503`.<br>- **Buổi 14:** Gọi đồng bộ `UpdateSlotComment` (`slotType: "Final"`), `StudentLetters` (`update`), và `CreateStudentWork`/`UpdateStudentWork` (merge giữ nguyên ảnh/video/file/link cũ).<br>- **Thư từ MindX** tự tổng hợp 0ms từ 25 giáo trình + lộ trình khóa sau (**C4K:** `SB→...→CSI→18+`; **ROB:** `PREB→...→SEMII`), không tốn token AI. |
| **5** | **Báo bài Zalo** (`tab-zalo`) | - Tạo tin nhắn báo bài buổi học + bài tập về nhà theo chuẩn định dạng MindX, copy dán thẳng lên Zalo PC. | - Xuất HTML Rich Text theo **Zalo RGB Whitelist 4 màu** (Cam, Đỏ, Xanh lá, Xanh đen trên nền trắng).<br>- Tích hợp ngoại lệ nghiệp vụ Python (`PTB`/`PTA`/`PTI` ẩn Denise ở buổi 5 & 9; buổi 10–14 chuyển sang Sản phẩm cuối khóa) và bảng số trang StudentBook cho `PTB`. |
| **6** | **Kho Giáo trình & QR** (`tab-curriculum`) | - Tra cứu nhanh **25 khóa học** (10 Robotics: `PRE/ARM/SEMI/ROBOGEN`; 15 Coding: `SB..CSI`).<br>- Mở Slide, Link lắp ráp/StudentBook, tạo mã **QR Code** cho học viên quét trên lớp. | - Dữ liệu giáo trình lưu sẵn offline (`25` file JSON).<br>- Sinh **QR Code SVG 240×240 hoàn toàn offline**, kết hợp rút gọn link TinyURL có cache. |
| **7** | **Teacher Point** (`tab-teacher-point`) | - Kiểm tra điều kiện gửi khảo sát Teacher Point và hỗ trợ điền form nhanh. | - Tự khóa/mở theo đúng quy tắc (chỉ hợp lệ với lớp `ROB` buổi `4` hoặc `8`).<br>- Tự gợi ý cơ sở dựa trên bảng ánh xạ **22 tiền tố cơ sở** (`PVT`, `QT`, `PXL`, `LB`...). |

---

## 3. Hướng dẫn Cách làm & Quy trình Sử dụng

### A. Thiết lập lần đầu (chỉ làm 1 lần)
1. Cài đặt Extension (Load unpacked thư mục `AssistantHub/` trên Chrome/Edge) và đăng nhập sẵn vào trang `https://lms.mindx.edu.vn`.
2. Mở **Tứng Mèo Hub** → Tab **Cấu hình**:
   - Kiểm tra trạng thái kết nối MindX LMS (Extension tự trích xuất phiên JWT).
   - Chọn nhà cung cấp AI (khuyên dùng **Gemini** hoặc **Groq**), nhập API Key và bấm **Kiểm tra kết nối AI**.
   - Chọn **Phong cách nhận xét AI** mong muốn (hoặc tùy chỉnh tiêu chí) rồi bấm **Lưu**.

### B. Quy trình sử dụng hằng ngày (Buổi thường: 1–13)
1. **Tab Lớp & Buổi học:** Bấm **Quét danh sách lớp từ LMS** → Chọn lớp (hỗ trợ cả lớp vừa `Finished` trong 7 ngày) → Chọn buổi học.
2. **Tab Học viên:**
   - Kiểm tra Summary buổi học (đã tự điền theo giáo trình).
   - Xác nhận điểm danh (`Có mặt`/`Vắng`), chọn nhanh xếp loại (`Giỏi / Khá / ...`) và bấm `+ Tag` để thêm ghi chú ngắn cho từng học viên.
   - Bấm **Duyệt & Lưu**.
3. **Tab Duyệt & Lưu:**
   - Hệ thống tự gọi AI viết nhận xét cá nhân hóa cho từng học viên có mặt và hiển thị trực tiếp.
   - Rà soát/chỉnh sửa nhanh nếu cần → Bấm **Lưu tất cả lên LMS** (hoặc lưu từng bạn).
4. **Tab Báo bài Zalo / Teacher Point:**
   - Chuyển sang **Báo bài Zalo** để copy mẫu báo bài chuẩn màu dán vào nhóm Zalo phụ huynh.
   - Nếu là lớp **Robotics buổi 4 hoặc 8**, mở thêm tab **Teacher Point** để gửi khảo sát.

### C. Quy trình riêng cho Buổi Checkpoint (ROB 4, 8; C4K 5, 9) & Buổi 14 (Final)
- **Buổi Checkpoint:** Tại tab **Học viên**, nhập điểm Thực hành + số câu Trắc nghiệm (có thể bấm **Chi tiết** để chỉnh từng tiêu chí ĐNL 1–5 hoặc từng câu trắc nghiệm) → hệ thống tự tính tổng điểm & Rank → sang **Duyệt & Lưu** để AI viết phần Đánh giá chung và đẩy toàn bộ lên LMS.
- **Buổi 14 (Final & Bảo vệ Sản phẩm cuối khóa):**
  1. Tại tab **Học viên**: nhập **Điểm Demo** tổng (vd `4.5`) để hệ thống tự chia khớp các tiêu chí nhỏ (có thể bấm **Chi tiết** để chỉnh lẻ Demo & ĐNL), chọn ghi chú nhanh về *sản phẩm, slide, thuyết trình, hỏi đáp BGK*.
  2. Sang tab **Duyệt & Lưu**:
     - Ô trên cùng là **Nhận xét Sản phẩm học viên** (do AI viết theo ghi chú thuyết trình).
     - Khối màu vàng bên dưới là **Thư từ MindX** (3 ô đã được tự động điền sẵn từ giáo trình khóa hiện tại + lộ trình khóa sau; giáo viên đọc và tự chỉnh sửa nếu muốn).
  3. Bấm **Lưu tất cả lên LMS**: Hệ thống tự động lưu đồng thời **Điểm Final (`UpdateSlotComment`) + Thư từ MindX (`StudentLetters`) + Sản phẩm học viên (`Create/UpdateStudentWork`)**. *(File `.zip`/`.rar` sản phẩm học viên vẫn thao tác đính kèm trực tiếp trên web LMS để đảm bảo tốc độ và không bị giới hạn dung lượng).*

---

## 4. Điểm mạnh của Mô hình (Strengths)

1. **Tiết kiệm 80–90% thời gian thao tác hành chính:**
   - Thay vì phải mở từng modal trên LMS, click hàng chục radio ĐNL, nhập từng câu điểm Demo, soạn tay Thư từ MindX và copy nhận xét từng bạn (thường mất 25–35 phút/lớp), mô hình **Zero-Tab GraphQL + Adaptive AI Batching** rút gọn toàn bộ xuống còn **2–4 phút/lớp**.
2. **Chi phí vận hành bằng 0 & Bảo mật dữ liệu tuyệt đối:**
   - Kiến trúc **100% Client-Side (Zero-Backend)** không tốn chi phí thuê server, không có điểm nghẽn tập trung.
   - Mọi API Key AI, tài khoản và dữ liệu học viên nằm hoàn toàn trên máy giáo viên, thông tin nhạy cảm được mã hóa **AES-GCM 256-bit** trong `chrome.storage.local`.
3. **Ổn định và chống gián đoạn cao:**
   - **Cơ chế Hybrid & Stale Cache Hydrate:** Tự động phát hiện cache thiếu schema (Checkpoint/Final/StudentWork) để đồng bộ bổ sung 1 lần trước khi lưu, tránh lỗi mất điểm hoặc ghi đè sai cấu trúc.
   - **Đa nhà cung cấp AI (5 Providers) + Tự động Fallback Model:** Không bị lệ thuộc vào 1 hãng AI duy nhất; khi gặp quá tải (`429`/`503`) hệ thống tự xoay sang model dự phòng.
   - **Tự lưu bản nháp 7 ngày:** Tránh mất toàn bộ công sức chấm điểm/nhận xét khi lỡ đóng trình duyệt hoặc mất mạng.
4. **Chuẩn hóa nghiệp vụ MindX sâu sát:**
   - Đóng gói sẵn 25 giáo trình, 22 cơ sở, quy tắc phân loại ROB/C4K, lộ trình chuyển tiếp khóa học, ngoại lệ Python và bảng màu Zalo Rich Text — giảm tối đa sai sót do thao tác thủ công của giáo viên mới.
5. **Tách bạch thông minh giữa AI và Dữ liệu tĩnh:**
   - Các phần cần sáng tạo cá nhân hóa (nhận xét buổi học, nhận xét thuyết trình) dùng AI; các phần mang tính cấu trúc chuẩn (Summary giáo trình, Thư từ MindX theo lộ trình, QR Code) xử lý tức thì hoàn toàn từ dữ liệu nội bộ (0ms, 0 chi phí token).

---

## 5. Hạn chế & Rủi ro của Mô hình (Limitations & Risks)

1. **Phụ thuộc nền tảng trình duyệt máy tính (Desktop-Only):**
   - Do là Chrome Extension MV3, giáo viên chỉ sử dụng được trên Chrome/Edge máy tính, chưa tra cứu nhanh giáo trình/QR hoặc báo bài Zalo trên điện thoại/máy tính bảng được.
2. **Rủi ro khi hệ thống bên thứ ba thay đổi (External Coupling):**
   - **MindX LMS:** Nếu MindX thay đổi schema GraphQL (`UpdateSlotComment`, `StudentLetters`, `StudentWorks`, `GetClassById`) hoặc cơ chế xác thực Firebase JWT, các tính năng đồng bộ API có thể bị lỗi cho tới khi cập nhật lại Extension.
   - **Google Form (Teacher Point):** Nếu thay đổi cấu trúc trường form khảo sát sẽ cần cập nhật lại ánh xạ.
3. **Chưa đồng bộ dữ liệu giữa nhiều thiết bị:**
   - Do lưu cục bộ (`chrome.storage.local` & `localStorage`), nếu giáo viên dạy ở nhiều máy tính khác nhau (máy ở cơ sở vs laptop cá nhân) thì bản nháp, API Key và ghi đè giáo trình không tự đồng bộ qua lại.
4. **Phân phối & Cập nhật thủ công:**
   - Khi chạy ở dạng Unpacked Extension nội bộ, mỗi lần có bản vá lỗi/tính năng mới, giáo viên phải tự tải mã nguồn mới và bấm **Reload** trong `chrome://extensions/`.
5. **Giới hạn hạn mức AI cá nhân & Thao tác đính kèm file nặng:**
   - Phụ thuộc vào quota/rate limit của API Key cá nhân từng giáo viên (đặc biệt với gói miễn phí).
   - Phần đính kèm tệp sản phẩm học viên (`.zip`/`.rar`) ở Buổi 14 hiện vẫn thao tác tay trên LMS để tránh phức tạp hóa xác thực OAuth/Google Drive và giới hạn dung lượng.
6. **Nợ kỹ thuật nội bộ cần tối ưu khi mở rộng:**
   - Một số tệp lõi có kích thước lớn (`lmsApiClient.js`, `students.js`, `geminiClient.js`) và còn trùng lặp một số hàm tiện ích (`escapeHtml`, phân loại khóa học); đồng thời Log Drawer đang polling 3 giây/lần khi đóng (chi tiết lộ trình xử lý đã được ghi nhận tại [ba_optimization_analysis.md](file:///d:/MeoHub/AssistantHub/ba_optimization_analysis.md)).

---

## 6. Khuyến nghị & Định hướng Nâng cấp

| Giai đoạn | Đề xuất | Lợi ích mang lại |
|---|---|---|
| **Ngắn hạn** | Xử lý các điểm tối ưu nhanh (`OPEN-01..03`: tắt polling log khi đóng drawer, escape HTML log, hàng đợi ghi log tuần tự) và thêm cơ chế cảnh báo rõ khi schema LMS thay đổi (`LMS_SCHEMA_CHANGED`). | Tăng độ ổn định, bảo mật và tiết kiệm tài nguyên CPU/pin trên máy giáo viên. |
| **Trung hạn** | Thêm tính năng **Export/Import cấu hình & ghi đè giáo trình (JSON)** (hoặc đóng gói phát hành Unlisted trên Chrome Web Store). | Giải quyết bài toán đồng bộ giữa nhiều máy tính và tự động cập nhật bản mới cho giáo viên. |
| **Dài hạn** | Tách kiến trúc **Hybrid Monorepo**: bản **Web App** (tra cứu 25 giáo trình, QR Code, Báo bài Zalo dùng được trên điện thoại) + **Chrome Extension** (tự động hóa LMS & AI), dùng chung thư mục `shared/`. | Vừa giữ nguyên lợi thế bảo mật Zero-Backend cho LMS, vừa mở rộng trải nghiệm đa thiết bị cho giáo viên. |
