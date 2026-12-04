# Tài liệu Phân tích Chức năng Hệ thống (System & Functional Analysis — BA)
## Dự án: Tứng Mèo Hub — MindX Teacher Assistant

> [!NOTE]
> - **Phiên bản sản phẩm:** `1.0.0` (Chrome Extension Manifest V3 — Zero-Backend)
> - **Vai trò biên soạn:** Business Analyst (BA)
> - **Nguồn đối chiếu:** Phân tích trực tiếp toàn bộ mã nguồn hiện hành tại `AssistantHub/` (`manifest.json`, `index.html`, `js/`, `extension/`, `data/curriculum/`).
> - **Mục đích tài liệu:** Chuẩn hóa đặc tả chức năng, luồng nghiệp vụ (Business Flows), quy tắc nghiệp vụ (Business Rules), mô hình dữ liệu, điểm tích hợp và phân tích rủi ro/khoảng trống phục vụ phát triển, kiểm thử và nâng cấp sản phẩm.

---

## 1. Tổng quan Hệ thống & Phạm vi Nghiệp vụ

### 1.1. Bối cảnh & Mục tiêu sản phẩm
Sau mỗi buổi giảng dạy tại **MindX Technology School**, giáo viên phải lặp lại nhiều tác vụ thủ công trên nhiều công cụ rời rạc (MindX LMS, công cụ AI bên ngoài, Zalo PC, Google Drive giáo trình, Google Form Teacher Point), gây tốn thời gian và dễ sai sót định dạng.

**Tứng Mèo Hub** là tiện ích mở rộng **Chrome Extension (Manifest V3)** vận hành 100% cục bộ trên trình duyệt (**Zero-Backend**), giúp tự động hóa trọn vẹn quy trình sau buổi dạy của giáo viên thông qua 5 trụ cột:
1. **Đồng bộ dữ liệu giảng dạy với MindX LMS**: Quét lớp học, buổi học, điểm danh, tóm tắt buổi học (Summary), điểm/tiêu chí Checkpoint và lưu nhận xét trực tiếp lên LMS theo cơ chế lai (**Zero-Tab GraphQL API** ưu tiên + **DOM/React Fiber Automation**).
2. **Tạo nội dung sư phạm bằng AI đa nhà cung cấp**: Tích hợp 5 AI Providers (Google Gemini, OpenAI, Groq, DeepSeek, OpenRouter) với streaming thời gian thực, hỗ trợ tùy biến phong cách nhận xét và nhận xét chung lớp học ẩn danh.
3. **Báo bài Zalo Phụ huynh chuẩn định dạng**: Sinh tự động tin nhắn báo bài Rich Text (giữ đúng bảng màu Whitelist RGB của Zalo PC) và khối Bài tập về nhà (BTVN) cho khối Coding kèm ngoại lệ lộ trình Python.
4. **Tra cứu Giáo trình & Tiện ích giảng dạy**: Tra cứu 25 khóa học (Robotics & Coding), mở Slide, link hướng dẫn lắp ráp, đề/link làm bài Checkpoint, quản lý link StudentBook và tạo mã QR offline + link rút gọn TinyURL.
5. **Khảo sát Teacher Point siêu tốc**: Gửi nhanh phiếu Google Form Teacher Point cho khối lớp Robotics (`ROB`) tại Buổi 4 và Buổi 8.

### 1.2. Tác nhân & Hệ thống liên quan (Actors & External Systems)

| Đối tượng | Loại | Vai trò trong hệ thống |
|---|---|---|
| **Giáo viên MindX (GV)** | Primary Actor | Người dùng duy nhất thao tác trực tiếp trên giao diện Extension (cấu hình, chọn lớp/buổi, chấm điểm/ghi chú, duyệt nhận xét, copy báo bài Zalo, tra cứu giáo trình, gửi Teacher Point). |
| **MindX LMS & Base SSO** | External System | `lms.mindx.edu.vn`, `base.mindx.edu.vn`, `lms-api.mindx.edu.vn`, `base-api.mindx.edu.vn` — Nguồn dữ liệu lớp, buổi, học viên, điểm danh và đích lưu Summary/Nhận xét/Checkpoint. |
| **AI Providers (5 nhà cung cấp)** | External System | Google Gemini, OpenAI, Groq, DeepSeek, OpenRouter — Sinh Summary, nhận xét cá nhân hóa (đơn lẻ/hàng loạt) và nhận xét chung cả lớp. |
| **Google Forms** | External System | `docs.google.com` / `forms.gle` — Đích tiếp nhận phiếu khảo sát Teacher Point khối Robotics. |
| **TinyURL** | External System | `tinyurl.com/api-create.php` — Rút gọn link hướng dẫn lắp ráp hiển thị kèm mã QR. |
| **Zalo PC** | Downstream Consumer | Ứng dụng nhận dữ liệu Clipboard (`text/html` + `text/plain`) từ tab Báo bài Zalo. |

### 1.3. Kiến trúc tổng thể (Extension-First, Zero-Backend)

```mermaid
flowchart TB
    subgraph UI["Tầng Giao diện (Extension Tab: index.html + js/tabs/*.js)"]
        T1["Cấu hình"]
        T2["Lớp & Buổi học"]
        T3["Học viên & Ghi chú"]
        T4["Duyệt & Lưu"]
        T5["Báo bài Zalo"]
        T6["Giáo trình"]
        T7["Teacher Point"]
        LOG["Log Drawer & Toast/Confirm"]
    end

    subgraph SVC["Tầng Dịch vụ & Định tuyến (js/services/*, js/config/*)"]
        BRIDGE["apiBridge.js\n(Router + Cache 30p + Port Streaming)"]
        STORE["storageService.js\n(AES-GCM 256-bit + Auto-Migrate)"]
        GUARD["sessionGuard.js\n(Bắt lỗi 401/403/SESSION_EXPIRED)"]
        AI["geminiClient.js + aiProviders.js + commentStyles.js"]
        CURR["curriculum.js + qrGenerator.js"]
        TP["teacherPointClient.js"]
    end

    subgraph BG["Tầng Service Worker & Injection (extension/*)"]
        SW["background.js\n(State Machine + Port Worker + webRequest JWT)"]
        GQL["lmsApiClient.js + lmsQueries.js\n(Ưu tiên 1: Zero-Tab GraphQL)"]
        CS["content-lms.js (ISOLATED world)\n(Fallback DOM + Checkpoint DOM)"]
        MW["main-world.js (MAIN world)\n(Đọc __reactFiber$ & SPA pushState)"]
    end

    UI --> BRIDGE
    UI --> STORE
    UI --> GUARD
    UI --> CURR
    BRIDGE --> AI
    BRIDGE --> CURR
    BRIDGE --> TP
    BRIDGE -- "sendMessage / Port (mindx-batch-worker)" --> SW
    TP -- "Fetch/Submit Form" --> SW
    SW --> GQL
    SW --> CS
    CS -- "CustomEvent" --> MW
    GQL -- "HTTPS GraphQL + JWT" --> LMSAPI["lms-api / base-api.mindx.edu.vn"]
    CS -- "DOM Manipulation" --> LMSTAB["Tab lms.mindx.edu.vn / base.mindx.edu.vn"]
    AI -- "HTTPS REST / SSE" --> AIPROV["5 AI Providers"]
    SW -- "GET / POST" --> GFORM["Google Forms"]
    UI -- "GET" --> TINY["TinyURL API"]
```

---

## 2. Bản đồ Chức năng Hệ thống (Functional Decomposition)

| Mã | Phân hệ / Màn hình | Mã Tab (`id`) | Chức năng cốt lõi |
|---|---|---|---|
| **FR-01** | **Cấu hình & Bảo mật** | `tab-config` | Lưu tài khoản LMS (mã hóa AES-GCM), đăng nhập LMS tự động, cấu hình 5 AI Providers (auto-detect key, auto-chọn model tối ưu), cấu hình phong cách nhận xét AI (5 Preset / Custom Criteria). |
| **FR-02** | **Lớp & Buổi học** | `tab-classes` | Quét danh sách lớp `running` từ LMS (cache 30 phút), chọn lớp xem danh sách buổi học, tự động khóa buổi chưa diễn ra. |
| **FR-03** | **Học viên & Ghi chú** | `tab-students` | Tải & soạn Summary buổi học (LMS / Giáo trình / AI), điểm danh, xếp loại 5 mức (đơn lẻ & hàng loạt), Quick Note Chips, **chấm điểm & quản lý tiêu chí Buổi Checkpoint**, tạo nhận xét đơn lẻ, tự động lưu nháp 7 ngày. |
| **FR-04** | **Duyệt & Lưu nhận xét** | `tab-review` | Stream nhận xét AI hàng loạt (chunk 5 HS, concurrency 2), rà soát/chỉnh sửa trực tiếp, lưu đơn lẻ hoặc lưu toàn bộ (Summary + nhận xét / điểm Checkpoint) lên LMS qua Port Worker kèm tiến trình & modal kết quả. |
| **FR-05** | **Báo bài Zalo** | `tab-zalo` | Tạo tin nhắn báo bài chuẩn Whitelist 4 màu RGB Zalo PC + Plain Text, nhận xét chung lớp ẩn danh (Rule-based / AI), khối BTVN khối Coding (Denise + StudentBook + ngoại lệ Python + ôn tập Checkpoint). |
| **FR-06** | **Kho Giáo trình** | `tab-curriculum` | Tra cứu 25 khóa học (Robotics / Coding) theo Bento Grid 2 cột, mở Slide, link lắp ráp (đơn/đa mô hình), Đề GV & Link Checkpoint HV, tài liệu lắp ráp tham khảo, quản lý link StudentBook, tạo mã QR offline + link TinyURL. |
| **FR-07** | **Teacher Point** | `tab-teacher-point` | Kiểm soát điều kiện Robotics Buổi 4 & 8, parse Google Form, tự gợi ý 22 cơ sở MindX, gửi hàng loạt khảo sát trực tiếp qua HTTP POST kèm trạng thái từng học viên. |
| **FR-08** | **Giám sát & Tiện ích chung** | Cross-cutting | Log Drawer (poll 3s, 150 dòng), Toast & Confirm Modal tùy biến (thay thế `alert`/`confirm`), SessionGuard tự phát hiện hết phiên LMS. |

---

## 3. Đặc tả Chi tiết Chức năng & Quy tắc Nghiệp vụ

### FR-01: Cấu hình Hệ thống, Xác thực LMS & Phong cách AI (`tab-config`)

#### 3.1.1. Quản lý Tài khoản MindX LMS & Xác thực Phiên
- **Tác nhân:** Giáo viên.
- **Đầu vào:**
  - Cổng LMS (`https://lms.mindx.edu.vn` hoặc `https://base.mindx.edu.vn`).
  - Email MindX, Họ và tên GVCN (đồng bộ sang tab Báo bài Zalo qua `mindx_teacher_name`), Mật khẩu (có nút ẩn/hiện).
- **Luồng xử lý chính:**
  1. Khi mở tab Cấu hình lần đầu, hệ thống chạy `migrateFromLocalStorageOnce()` để di chuyển cấu hình cũ từ `localStorage` sang `chrome.storage.local` và mã hóa trường nhạy cảm.
  2. Mọi thay đổi trên 4 trường LMS tự động lưu ngay (`oninput`) vào `chrome.storage.local` dưới key `mindx_lms_config` với mật khẩu được mã hóa **AES-GCM 256-bit** (`enc:v1:<iv_b64>:<cipher_b64>`).
  3. Khi bấm **"Mở trình duyệt & Đăng nhập LMS"**:
     - Validate Email và Mật khẩu không rỗng.
     - Gọi `POST /api/automation/login` → `background.js` mở/tìm tab `base.mindx.edu.vn/login?callbackUrl=https://lms.mindx.edu.vn/admin/classes`.
     - Nếu tab đã ở `lms.mindx.edu.vn` (không phải `/login`), báo đã đăng nhập sẵn.
     - Ngược lại, `content-lms.js` điền Email/Password bằng **React Native Value Setter** và bấm nút Submit, chờ tối đa **25 giây** chuyển hướng sang `lms.mindx.edu.vn`.
- **Luồng ngoại lệ & Cơ chế duy trì JWT:**
  - Nếu LMS trả lỗi sai thông tin hoặc phát hiện ô nhập OTP/2FA (`LMS_CHECK_LOGIN_ERROR`), dừng sớm và báo lỗi cụ thể cho GV.
  - **Bắt JWT ngầm**: `background.js` lắng nghe `chrome.webRequest` đến `https://lms-api.mindx.edu.vn/*` để tự động lưu header `Authorization` (JWT) và `teacherId` (từ payload `GetClasses`).
  - **Tự làm mới token trước khi hết hạn (`getValidAuth`, buffer 2 phút)**:
    1. Dùng JWT trong `chrome.storage.local` nếu còn hạn > 2 phút.
    2. Đọc `stsTokenManager.accessToken` từ IndexedDB (`firebaseLocalStorageDb`) trên tab `lms.mindx.edu.vn` đang mở.
    3. Silent reload tab LMS ở chế độ nền (không cướp focus) và đợi tối đa 5 giây để bắt lại JWT mới.
    4. Gọi `GetCustomToken` từ `https://base-api.mindx.edu.vn/` làm phương án dự phòng cuối.
    5. Nếu tất cả thất bại hoặc API trả `401`/`403` → ném `TOKEN_EXPIRED` / `SESSION_EXPIRED` → **`SessionGuard`** hiển thị toast + popup xác nhận chuyển về tab `Cấu hình`.

```mermaid
flowchart TD
    A["Yêu cầu gọi MindX LMS"] --> B{"JWT trong storage\ncòn hạn > 2 phút?"}
    B -- Có --> GQL["Gọi GraphQL trực tiếp\n(lms-api.mindx.edu.vn)"]
    B -- Không --> C["Đọc accessToken từ IndexedDB\n(firebaseLocalStorageDb) tab LMS"]
    C --> D{"Hợp lệ?"}
    D -- Có --> GQL
    D -- Không --> E["Silent Reload tab LMS nền (tối đa 5s)\n+ thử GetCustomToken (base-api)"]
    E --> F{"Lấy được JWT mới?"}
    F -- Có --> GQL
    F -- Không --> EXP["Trả lỗi TOKEN_EXPIRED / SESSION_EXPIRED\nSessionGuard mở popup về tab Cấu hình"]
    GQL -- "HTTP 401/403 hoặc lỗi Auth" --> R{"Đã retry auth 1 lần?"}
    R -- Chưa --> C
    R -- Rồi --> EXP
    GQL -- "Lỗi Schema/Network\n(không phải Auth)" --> DOM["Fallback sang DOM Automation\n(content-lms.js + main-world.js)"]
```

#### 3.1.2. Cấu hình AI Đa nhà cung cấp
- **Nhà cung cấp hỗ trợ (5 Providers):**
  1. `gemini` — Google Gemini (`generativelanguage.googleapis.com/v1beta`, mặc định `gemini-3.5-flash-lite`)
  2. `openai` — OpenAI / ChatGPT (`api.openai.com/v1`, mặc định `gpt-4.1-mini`)
  3. `groq` — Groq (`api.groq.com/openai/v1`, mặc định `llama-3.3-70b-versatile`)
  4. `deepseek` — DeepSeek (`api.deepseek.com/v1`, mặc định `deepseek-chat`)
  5. `openrouter` — OpenRouter (`openrouter.ai/api/v1`, mặc định `google/gemini-2.5-flash-lite:free`)
- **Quy tắc nghiệp vụ (Business Rules):**
  - **BR-01.1 (Lưu độc lập theo Provider):** Hệ thống lưu riêng API Key (đã mã hóa AES-GCM) và Model đã chọn cho từng nhà cung cấp trong `mindx_gemini_config`.
  - **BR-01.2 (Tự động nhận diện Provider theo Prefix Key):** Khi người dùng dán/nhập API Key mà chưa đổi dropdown thủ công (`manualProviderSelected === false`): `AIza` → `gemini`, `gsk_` → `groq`, `sk-or-` → `openrouter`, `sk-` → `openai`.
  - **BR-01.3 (Tự động tải & lọc Model tiết kiệm):** Sau khi dán/blur API Key (debounce 600ms) hoặc bấm `↻ Tải model`, hệ thống gọi endpoint danh sách model, **loại bỏ** model không phải text hoặc reasoning đắt tiền (`image`, `audio`, `tts`, `whisper`, `dall-e`, `embedding`, `moderation`, `realtime`, `transcribe`, `sora`, `veo`, `imagen`, `pro`, `o1`, `o3`, `o4`, `reasoner`, `r1`, `opus`, `gpt-4` bản lớn, `gpt-5` bản lớn), sau đó chọn model tối ưu theo danh sách ưu tiên (ưu tiên model `:free` trên OpenRouter).
  - **BR-01.4 (Kiểm tra kết nối):** Nút **"Kiểm tra kết nối AI"** gửi prompt tối giản `"Trả lời: OK"` (timeout 15–25s); nếu thành công sẽ hiển thị tên model thực tế đã resolve và đồng bộ cache danh sách model.

#### 3.1.3. Cấu hình Phong cách Nhận xét AI
- **Chế độ 1 — Mẫu có sẵn (`preset`, mặc định `standard`):**
  1. *Chuẩn sư phạm* (Mặc định): Cân bằng, lịch sự, 3–4 câu.
  2. *Ấm áp & Khích lệ*: Nhẹ nhàng, giàu cảm xúc tích cực.
  3. *Ngắn gọn & Trực diện*: Bắt buộc 2–3 câu, dưới 50 từ.
  4. *Chi tiết & Chuyên sâu*: 4–5 câu phân tích sâu tư duy/kỹ thuật và gợi ý buổi sau.
  5. *Gần gũi & Năng động*: Tự nhiên như thầy/cô trò chuyện với phụ huynh.
- **Chế độ 2 — Tùy chỉnh tiêu chí (`custom`):**
  - Nhập danh sách tiêu chí phân tách bằng dấu phẩy hoặc xuống dòng.
  - 3 mẫu gợi ý nhanh: **Robotics** (*Thái độ học tập, Kỹ năng lắp ráp, Kỹ năng lập trình*), **Coding** (*Thái độ học tập, Tư duy logic & thuật toán, Hoàn thiện sản phẩm*), **3 phần chuẩn** (*Điểm mạnh hôm nay, Điểm cần cải thiện, Lời nhắn cho buổi sau*).
  - 2 kiểu xuất: **Đoạn văn liền mạch (`paragraph`)** hoặc **Gạch đầu dòng theo từng mục (`bullets`)**.
  - **BR-01.5 (Fallback an toàn):** Nếu chọn chế độ `custom` nhưng danh sách tiêu chí rỗng, prompt tự động quay về preset `standard`.
  - **BR-01.6 (Ràng buộc văn phong bắt buộc):** Không chèn tên học viên, không dùng Markdown (`**`, `##`, `*`, `` ` ``), chỉ xưng `"con"`/`"Con"`, bắt buộc nhắc đích danh chủ đề/mô hình/linh kiện/khối lệnh của buổi học.

---

### FR-02: Đồng bộ Lớp học & Danh sách Buổi học (`tab-classes`)

- **Luồng chính:**
  1. Khi mở tab, hệ thống tự động nạp cache `mindx_classes_cache` (nếu còn hạn **30 phút**) để hiển thị tức thì (0ms) kèm nhãn *"Dữ liệu bộ nhớ đệm • Cập nhật lúc HH:mm"*.
  2. Khi bấm **"Quét danh sách lớp từ LMS"**:
     - Gọi `GET /api/automation/classes?status=running&forceRefresh=1` qua kết nối Port `API_SYNC_CLASSES`.
     - **Ưu tiên 1 (GraphQL):** Gọi `GetClasses` (tối đa 50 lớp, sắp xếp `createdAt_desc`, lọc theo `teacherId`), chỉ giữ các lớp có trạng thái `running` / `Đang diễn ra`.
     - **Ưu tiên 2 (DOM Fallback):** Mở `lms.mindx.edu.vn/admin/classes`, quét bảng lớp học và gọi `main-world.js` đọc `__reactFiber$` để trích xuất `realId`, `classCode`, `courseName`, `teacherName`, `status`, `slotsCount`.
     - Cập nhật cache 30 phút và hiển thị cột trái.
  3. Khi bấm **"Chọn lớp"** (có khóa chống double-click `isLoadingSessions` và `latestClassRequestId` chống race condition):
     - Lưu `window.__mindxActiveClassCode` và `mindx_active_class_code` (để đồng bộ sang tab Zalo & Giáo trình).
     - Kiểm tra cache buổi học `mindx_sessions_cache[classId]` (TTL 30 phút; tự bỏ qua cache nếu có buổi có `sessionNumber < 1`).
     - Nếu không dùng cache hoặc bấm **`↻ Tải lại buổi`**:
       - Gọi `POST /api/automation/classes/select` (Ưu tiên GraphQL `GetClassById` lấy toàn bộ `slots`, `defaultCommentAreas`, `classSiteId`, `courseProcessId`; Fallback DOM thử SPA `history.pushState` + `popstate` trong 3.5s, nếu không mở được Drawer thì điều hướng URL `?tab=0&id="<classId>"`).
       - Gọi `GET /api/automation/sessions` đọc danh sách buổi đã chuẩn hóa (hỗ trợ cả slot 0-based và 1-based).
  4. Khi bấm **"Xem"** trên một buổi học khả dụng:
     - Đảm bảo ngữ cảnh lớp hiện tại đã được đồng bộ với `background.js` (nếu danh sách buổi đến từ cache thì gọi `API_SELECT_CLASS` trước).
     - Chuyển dữ liệu lớp & buổi sang `tab-students` và tự động mở tab Học viên.

- **Quy tắc nghiệp vụ:**
  - **BR-02.1 (Điều kiện mở khóa buổi học `isAvailable`):**
    - Qua GraphQL: Buổi học khả dụng khi đã có dữ liệu điểm danh (`studentAttendance.length > 0`), HOẶC đã có `summary`, HOẶC ngày học `slot.date <= hiện tại`.
    - Qua DOM: Kiểm tra trạng thái `disabled`, `aria-disabled="true"`, `opacity < 0.8`, `pointer-events: none` trên thẻ buổi học `#N`.
    - Buổi chưa diễn ra hiển thị badge khóa `Chưa diễn ra` và vô hiệu hóa nút bấm (`Khóa`).

---

### FR-03: Chuẩn bị Buổi học, Ghi chú & Chấm điểm Checkpoint (`tab-students`)

#### 3.3.1. Luồng tải dữ liệu buổi học & Quản lý Bản nháp

```mermaid
flowchart LR
    A["Chọn Buổi học"] --> B{"Buổi đã diễn ra?\n(isAvailable !== false)"}
    B -- Chưa --> LOCK["Cảnh báo buổi chưa diễn ra\nKhông tải dữ liệu"]
    B -- Rồi --> C["1. POST /api/automation/sessions/select\n(Lấy điểm danh, Summary, học bù FindAllWithClass,\ndefaultCommentAreas)"]
    C --> D["2. GET /api/automation/summary"]
    D --> E{"LMS có Summary?"}
    E -- Có --> F["Hiển thị Summary LMS"]
    E -- Chưa --> G["Tải Summary chuẩn Giáo trình\n(/api/curriculum/session-summary)"]
    F --> H["3. GET /api/automation/students"]
    G --> H
    H --> I{"Tải thành công?"}
    I -- Lỗi --> ERR["Hiển thị Error Banner\n(Mã lỗi + Thử lại + Kiểm tra kết nối LMS)"]
    I -- Thành công --> J["4. Kiểm tra bản nháp localStorage\n(mindx_session_draft_<code >_<num>)"]
    J -- Có nháp --> K["Khôi phục Summary, Xếp loại, Ghi chú,\nĐiểm Checkpoint & trạng thái đã lưu"]
    J -- Không --> L["Hiển thị dữ liệu gốc từ LMS\n(Mặc định xếp loại: Khá)"]
```

- **Quy tắc nghiệp vụ về Dữ liệu & Bản nháp:**
  - **BR-03.1 (Không sinh dữ liệu giả khi lỗi):** Nếu tải danh sách học viên thất bại, hệ thống **không** tạo học viên giả lập mà hiển thị Error Banner kèm mã lỗi, nút `↻ Thử lại` và nút `Kiểm tra kết nối LMS` (`API_CHECK_SESSION`).
  - **BR-03.2 (Lưu nháp tự động & Vòng đời 7 ngày):** Mọi thay đổi ở Summary, Điểm danh, Xếp loại, Ghi chú, Điểm Checkpoint đều tự động lưu vào `localStorage` (`mindx_session_draft_<classCode>_<sessionNumber>`) cùng `mindx_last_active_workspace` để phục hồi ngay khi tải lại trang (F5). Khi khởi động ứng dụng (`DOMContentLoaded`), hệ thống tự động xóa các bản nháp quá **7 ngày** (`cleanupExpiredSessionDrafts`).
  - **BR-03.3 (Khôi phục dữ liệu gốc):** Nút **"Đặt lại dữ liệu gốc từ LMS"** xóa bản nháp của buổi hiện tại và tải mới hoàn toàn từ LMS.
  - **BR-03.4 (Học viên Vắng mặt):** Khi điểm danh là `ABSENT`, dòng học viên hiển thị nhãn đỏ `Vắng`, làm mờ và vô hiệu hóa toàn bộ ô Xếp loại, Ghi chú, Quick Chips, thanh điểm Checkpoint và nút Tạo nhận xét.

#### 3.3.2. Các công cụ soạn thảo nhanh cho Giáo viên
- **Tóm tắt buổi học (Summary):** Chỉnh sửa tự do hoặc bấm **"Tạo nội dung bằng AI"** (`POST /api/gemini/summary`); nếu chưa cấu hình API Key hoặc AI lỗi, tự động sinh theo mẫu fallback chuẩn sư phạm MindX.
- **Đổi nhanh phong cách AI:** Thanh trạng thái hiển thị phong cách hiện hành + nút **"Đổi nhanh"** mở popover chọn 5 Preset, 3 bộ tiêu chí tùy chỉnh và kiểu xuất (Đoạn văn / Gạch đầu dòng) ngay tại màn hình Học viên.
- **Đặt nhanh xếp loại (Bulk Rating):** 5 mức (*Giỏi*, *Khá*, *Trung bình khá*, *Trung bình*, *Yếu*) áp dụng hàng loạt cho tất cả học viên `PRESENT` (và tự động cập nhật lại điểm Checkpoint nếu đang ở buổi Checkpoint).
- **Quick Note Chips (Click bật/tắt vào ô ghi chú):**
  - **Buổi thường (11 thẻ):** 6 thẻ điểm mạnh (*Tập trung tốt*, *Chủ động phát biểu*, *Hoàn thành bài nhanh*, *Tư duy logic tốt*, *Hỗ trợ bạn tốt*, *Sáng tạo*) và 5 thẻ cần cải thiện (*Cần tập trung hơn*, *Cần cẩn thận hơn*, *Còn hơi rụt rè*, *Cần luyện thêm ở nhà*, *Cần đọc kỹ đề*).
  - **Buổi Checkpoint (7 thẻ):** 4 thẻ điểm mạnh (*Thuyết trình tự tin*, *Nắm vững kiến thức nền*, *Tư duy giải quyết vấn đề tốt*, *Sản phẩm Checkpoint hoàn thiện*) và 3 thẻ cần cải thiện (*Cần cải thiện kỹ năng thuyết trình*, *Cần ôn lại kiến thức nền*, *Cần rèn thêm giải quyết vấn đề*).
- **Tạo nhận xét đơn lẻ:** Bấm **"Tạo nhận xét"** ở từng dòng học viên `PRESENT` để gọi AI sinh ngay nhận xét và lưu vào bản nháp.

#### 3.3.3. Nghiệp vụ đặc thù Buổi Checkpoint (Assessment Engine)
- **BR-03.5 (Quy tắc nhận diện Buổi Checkpoint):**
  - **Khối Robotics (`ROB`):** Buổi **4** (Checkpoint 1) và Buổi **8** (Checkpoint 2).
  - **Khối Coding (`C4K` hoặc mã khóa `SB/SA/SI/GB/GA/GI/PTB/PTA/PTI/JSB/JSA/JSI/CSB/CSA/CSI`):** Buổi **5** (Checkpoint 1) và Buổi **9** (Checkpoint 2).
  - Khi khớp điều kiện, badge đỏ `Buổi Checkpoint 1` / `Buổi Checkpoint 2` xuất hiện trên thanh tiêu đề, bộ Quick Chips chuyển sang bộ Checkpoint, và thanh chấm điểm Checkpoint hiển thị ngay dưới dòng của từng học viên có mặt.
- **BR-03.6 (Công thức tính điểm & Xếp hạng Rank):**
  - **Điểm Thực hành (`practiceScore`):** Thang `0 – 5` (bước nhảy `0.5`).
  - **Điểm Trắc nghiệm (`checkpointScore`):** 10 câu hỏi × `0.5` điểm/câu (tối đa `5.0`).
  - **Điểm Năng lực (`competencyScore`):** Trung bình cộng các tiêu chí năng lực `RATE` có thang mô tả `1 – 5` (**loại trừ** tiêu chí khảo sát phụ huynh và ô Nhận xét chung; nếu danh sách rỗng thì lấy điểm mặc định theo xếp loại để tránh chia cho 0).
  - **Tổng điểm (`totalScore`):** Làm tròn 2 chữ số thập phân:
    $$\text{Tổng điểm} = \text{round}_2\big(\text{Năng lực} \times 0.4 + \text{Thực hành} \times 0.4 + \text{Trắc nghiệm} \times 0.2\big)$$
  - **Thang xếp hạng (`rank`):** `S` (≥ 4.5) | `A` (≥ 4.2) | `B` (≥ 3.5) | `C` (≥ 2.5) | `D` (< 2.5).
- **BR-03.7 (Ánh xạ điểm tự động theo Xếp loại):**

| Xếp loại GV chọn | Điểm Thực hành | Số câu Trắc nghiệm đúng | Điểm Năng lực (RATE) | Tổng điểm (dự kiến) | Rank |
|---|---|---|---|---|---|
| **Giỏi** | 4.5 / 5 | 9 / 10 (4.5đ) | 5 / 5 | 4.7 | **S** |
| **Khá** | 4.0 / 5 | 8 / 10 (4.0đ) | 4 / 5 | 4.0 | **B** |
| **Trung bình khá** | 3.5 / 5 | 7 / 10 (3.5đ) | 3 / 5 | 3.3 | **C** |
| **Trung bình** | 3.0 / 5 | 6 / 10 (3.0đ) | 3 / 5 | 3.0 | **C** |
| **Yếu** | 2.0 / 5 | 4 / 10 (2.0đ) | 2 / 5 | 2.0 | **D** |

- **Modal "Chi tiết tiêu chí Checkpoint":** Cho phép GV tinh chỉnh điểm từng tiêu chí năng lực (`RATE` 1–5 lấy từ `defaultCommentAreas` của lớp trên LMS) và tích chọn đúng/sai từng câu trong 10 câu trắc nghiệm, tự tính lại điểm và lưu vào bản nháp.

---

### FR-04: Sinh Nhận xét AI Hàng loạt, Duyệt & Lưu lên MindX LMS (`tab-review`)

#### 3.4.1. Luồng Sinh Nhận xét AI Hàng loạt (Batch Streaming)
- **Kích hoạt:** Bấm **"Chuyển sang Duyệt & Lưu"** ở `tab-students` (hoặc **"✨ Tạo lại nhận xét AI"** ở `tab-review`).
- **Quy tắc xử lý:**
  - **BR-04.1 (Lọc học viên vắng):** Hệ thống lọc bỏ hoàn toàn học viên `ABSENT` khỏi danh sách duyệt và không gọi AI cho học viên vắng.
  - **BR-04.2 (Tối ưu gom nhóm & Streaming):** Chia danh sách học viên có mặt thành từng nhóm **5 học viên / request**, chạy song song với **Concurrency Limit = 2**, yêu cầu AI xuất **NDJSON** (`{"studentId": "...", "comment": "..."}`) và stream trực tiếp từng chữ lên giao diện (tự động nhảy sang học viên đang stream trừ khi GV chủ động click chọn học viên khác).
  - **BR-04.3 (Tối ưu độ trễ & Chống quá tải AI):**
    - Gemini 3.x: `thinkingConfig: { thinkingLevel: 'MINIMAL' }` (gỡ `temperature`/`topP`/`topK`).
    - Gemini 2.5-flash: `thinkingConfig: { thinkingBudget: 0 }`.
    - Gặp HTTP `429` hoặc `503`: tự động retry **Exponential Backoff 3 lần** (`1s → 2s → 4s`); riêng Gemini có chuỗi model dự phòng (`gemini-3.5-flash-lite` → `gemini-3.8-flash` → `gemini-3.6-flash` → `gemini-2.5-flash-lite` → `gemini-2.5-flash`).
    - Nếu một học viên bị thiếu trong kết quả batch, hệ thống tự động fallback gọi đơn lẻ (`generateStudentComment`) với concurrency = 2.
  - **BR-04.4 (Ngữ cảnh chuyên môn trong Prompt):**
    - *Buổi thường — Robotics (`ROB`, tự nhận diện kit `VEX IQ` nếu có `SEMI`, ngược lại `VEX GO`):* Bắt buộc 4 tiêu chí (Thái độ học tập, Kỹ năng làm việc nhóm, Kỹ năng lắp ráp & lập trình với kit, Điều cần cải thiện).
    - *Buổi thường — Coding (`C4K`):* Bắt buộc 4 tiêu chí (Thái độ học tập, Kỹ năng lập trình, Điều cần cải thiện, Bài tập về nhà trên Denise).
    - *Buổi Checkpoint:* Đưa điểm số thực tế (Thực hành, Trắc nghiệm, Năng lực, Tổng điểm, Rank) vào prompt; yêu cầu nhận xét khớp điểm số, tập trung chất lượng bài thi/sản phẩm, hợp tác/logic, kỹ năng thuyết trình và định hướng chặng tiếp theo; **cấm nhắc BTVN Denise**.
    - *Chống lặp văn mẫu:* Xoay vòng 8 kiểu mở đầu (`studentIndex % 8`) và điều chỉnh sắc thái theo 5 mức xếp loại.

#### 3.4.2. Luồng Rà soát & Lưu lên MindX LMS
- **Chỉnh sửa trực tiếp:** Mọi chỉnh sửa nhận xét ở cột phải đều tự động lưu vào bản nháp (`saveCurrentDraft`).
- **Lưu đơn lẻ (`Nhập nhận xét bạn này`):** Hiện hộp thoại xác nhận → gọi `POST /api/automation/comment/single` → cập nhật badge trạng thái học viên (`⏳ Đang lưu...` → `✓ Đã lưu` hoặc `! Lỗi` + nút `↻ Thử lại`).
- **Lưu tất cả (`Lưu tất cả lên LMS`):**
  - Hiện hộp thoại xác nhận → mở kết nối Port `mindx-batch-worker` (`API_FILL_ALL`) hỗ trợ hủy tức thì qua nút **"Dừng / Hủy"** (`AbortController` + `API_CANCEL`).
  - **Bước 1:** Lưu `Summary` buổi học (GraphQL `UpdateSlotComment` → DOM Fallback `LMS_FILL_SUMMARY`).
  - **Bước 2:** Lần lượt lưu nhận xét từng học viên có mặt, phát sự kiện `PROGRESS` và `ITEM_DONE` cập nhật thanh tiến trình (%) và danh sách cột trái theo thời gian thực.
- **BR-04.5 (Lưu 100% qua Zero-Tab GraphQL API — Fail-Fast, không DOM Fallback):**
  - Toàn bộ thao tác lưu `Summary`, lưu nhận xét buổi thường (`slotType: "Default"`) và lưu điểm/nhận xét buổi **Checkpoint** (`slotType: "CheckPoint"`) chạy 100% qua **Zero-Tab GraphQL API**, không mở/focus tab `lms.mindx.edu.vn` và không fallback sang DOM.
  - **Luồng GraphQL cho Buổi Checkpoint (`ROB` Buổi 4 & 8; `C4K` Buổi 5 & 9):**
    1. Gọi `FindOneStudentCheckpoint({ payload: { sessionId: slotId, studentId } })` để lấy `commentAreaId` và danh sách 10 câu trắc nghiệm gốc (giữ nguyên `id` & `title` trong DB LMS, cập nhật `result` và `score: 0.5 | 0`).
    2. Gọi `UpdateSlotComment` với `slotType: "CheckPoint"`, `totalScore` (2 chữ số thập phân), `rank` (`S`/`A`/`B`/`C`/`D`), `studentComment.content` (HTML tóm tắt `buildCheckpointSummaryHtml` hiển thị View Mode gồm Điểm lý thuyết 10 câu, Điểm thực hành, Điểm năng lực phân nhóm `KIẾN THỨC` / `KỸ NĂNG` / `THÁI ĐỘ`) và mảng `byAreas` (gồm khối `CHECKPOINT`, khối Nhận xét chung `RATE` `grade: 0`, các khối có sẵn khác được bảo toàn như `CONTENT` của TA, và các khối tiêu chí Đánh giá năng lực `RATE` 1–5).
  - Nếu GraphQL API trả lỗi (sau khi đã thử tự làm mới JWT 1 lần đối với lỗi 401/403), hệ thống trả trực tiếp mã lỗi và thông báo gốc về giao diện ngay lập tức (**Fail-Fast**).
- **Modal Kết quả (`showResultModal`):**
  - *Thành công 100%:* Đánh dấu bản nháp trạng thái `saved` kèm thời gian (`✓ Đã lưu lên LMS lúc HH:mm`), hiển thị nhắc nhỏ nếu lớp/buổi đủ điều kiện **Teacher Point**, và cung cấp nút chuyển nhanh **"Sang Báo bài Zalo"** (truyền sẵn `classCode` và `sessionNumber`).
  - *Hoàn tất một phần:* Liệt kê danh sách học viên lỗi kèm nguyên nhân để GV ở lại kiểm tra và bấm `↻ Thử lại` từng bạn.

---

### FR-05: Báo bài Zalo Phụ huynh & Bài tập về nhà (`tab-zalo`)

- **Tự động nhận ngữ cảnh:** Kế thừa Tên GV (`mindx_teacher_name` / tab Cấu hình), Mã lớp (`defaultClassCode` → `window.__mindxActiveClassCode` → `mindx_last_active_workspace` → `mindx_zalo_class_code` → mặc định `PVT-ROB-ARMA26`), tự bóc tách Mã khóa học (`extractCourseCode`) và Số buổi học.
- **Nhận xét chung của lớp (Tùy chọn, áp dụng cả Robotics & Coding):**
  - 3 nhóm Quick Chips: *Khen ngợi* (5 thẻ), *Nhắc nhở nề nếp* (5 thẻ), *Tiến độ & Chuyên môn* (3 thẻ chung + 1 thẻ riêng `ROB`: *Lắp ráp chắc chắn* hoặc `C4K`: *Tư duy logic tốt*) + ô ghi chú tình huống thực tế.
  - **Chế độ Rule-based (tự động cập nhật khi click chip / gõ note):** Ghép thành 2–3 dòng (`- Thái độ & Nề nếp`, `- Tiến độ & Tiếp thu`, và tự động thêm `- Lưu ý phụ huynh` nếu có chip nề nếp hoặc chip tiến độ khó/chậm/cần ôn bài; chọn biến thể câu theo hash của `classCode + sessionNum`).
  - **Chế độ AI (`Tạo nhận xét lớp bằng AI`):** Gọi `geminiClient.generateClassSummaryComment` với các chip, ghi chú và xu hướng đánh giá tổng hợp ẩn danh từ bản nháp học viên.
- **Quy tắc nghiệp vụ cốt lõi (MindX Domain Rules):**
  - **BR-05.1 (Bảo mật ẩn danh PII):** Tuyệt đối **không** đưa họ tên học viên, ID hay thông tin cá nhân vào prompt AI nhận xét chung lớp (`getAnonymousStudentTendency` chỉ gửi số lượng học viên theo mức xếp loại và ghi chú ẩn danh); đồng thời cấm AI tự bịa ý *"bảo quản thiết bị"*.
  - **BR-05.2 (Zalo PC Rich Text RGB Whitelist):** Mọi HTML xuất ra phải dùng **inline style** trên nền `rgb(255, 255, 255)` với đúng **4 mã màu RGB chuẩn**:
    - Cam tiêu đề/cảm ơn: `rgb(242, 120, 6)` (`700`, `12pt`)
    - Đỏ đề mục nhấn mạnh: `rgb(219, 52, 46)` (`700`, `12pt`)
    - Xanh lá nhãn/link/bài sau: `rgb(21, 168, 95)` (`700`, `12pt`)
    - Xanh đen nội dung: `rgb(8, 28, 54)` (`400`, `12pt`)
    - Mọi nội dung động bắt buộc đi qua `escapeHtml(...)`.
  - **BR-05.3 (Cấu trúc Báo bài):** Lời chào GVCN → Tóm tắt & Linh kiện/Kiến thức → Mục tiêu → Nhận xét lớp học *(nếu có)* → Gợi ý ba mẹ trò chuyện cùng con *(nếu có `parentQuestions`)* → Tài liệu buổi học (Slide, Tài liệu ôn tập, Extra links, và Link StudentBook chỉ hiển thị ở mục này cho khối Robotics) → Bài học tiếp theo → Lời cảm ơn.
  - **BR-05.4 (Khối BTVN — Chỉ hiển thị cho khối Coding `C4K`):**
    - Ẩn hoàn toàn đối với khối Robotics.
    - Cho phép chỉnh tên bài trên **Denise** và số trang **StudentBook** (`Từ trang` – `Đến trang`, tự lưu vào `mindx_curriculum_overrides` sau 400ms).
    - **Ngoại lệ lộ trình Python (`PTB`, `PTA`, `PTI`):**
      - Tại **Buổi 5** hoặc **Buổi 9**: Không nhắc bài tập Denise, chuyển thành thông báo **Ôn tập kiến thức (Checkpoint 1 / Checkpoint 2)**.
      - Riêng `PTA` và `PTI` từ **Buổi 10 đến Buổi 14**: Không nhắc bài tập Denise, chuyển thành thông báo tập trung hoàn thiện **Sản phẩm cuối khóa**.
    - **Tự động đính kèm danh sách ôn tập Checkpoint (cho toàn bộ khối Coding):**
      - Tại **Buổi 4**: Tự chèn danh sách tiêu đề các buổi `[1, 2, 3, 4]` để ôn tập Checkpoint 1 (Buổi 5).
      - Tại **Buổi 8**: Tự chèn danh sách tiêu đề các buổi `[1, 2, 3, 4, 6, 7, 8]` để ôn tập Checkpoint 2 (Buổi 9).
  - **BR-05.5 (Sao chép Đa định dạng):** 3 nút (**Sao chép tin nhắn Zalo**, **Sao chép phần BTVN**, **Sao chép tất cả**) ghi đồng thời `text/html` (bọc `<!--StartFragment-->...<!--EndFragment-->`) và `text/plain` vào Clipboard qua `ClipboardItem` (fallback `textarea` + `execCommand('copy')`).

---

### FR-06: Tra cứu Kho Giáo trình, StudentBook & Mã QR Offline (`tab-curriculum`)

- **Phạm vi dữ liệu (25 khóa học trong `data/curriculum/index.json`):**
  - **Nhóm Robotics (10 khóa, 4 cụm):** `PRE` (`PREB`, `PREA`, `PREI` — VEX GO), `ARM` (`ARMB`, `ARMA`, `ARMI` — VEX GO), `SEMI` (`SEMIB`, `SEMIA`, `SEMII` — VEX IQ), `ROBOGEN` (`ROBOGEN` — VEX GO Competition).
  - **Nhóm Coding - C4K (15 khóa, 5 cụm):** `SCRATCH` (`SB`, `SA`, `SI`), `GAMEMAKER` (`GB`, `GA`, `GI`), `PYTHON` (`PTB`, `PTA`, `PTI`), `WEB_JS` (`JSB`, `JSA`, `JSI`), `COMPUTER_SCIENCE` (`CSB`, `CSA`, `CSI`).
- **Luồng thao tác:**
  1. Khi mở tab, hệ thống tự động chọn khóa học tương ứng với lớp đang thao tác (`__mindxActiveClassCode` / `mindx_active_class_code`), mặc định `PREI` (Robotics).
  2. Chuyển đổi giữa **Robotics** và **Coding - C4K** ngay trên thanh Topbar; chọn khóa học qua thanh Course Pills phân tách theo cụm.
  3. Hiển thị danh sách buổi học dạng **Bento Grid 2 cột**. Trên mỗi thẻ buổi học:
     - **Mở Slide:** Mở link Google Slides ở tab mới (disable nếu chưa có link).
     - **Lắp ráp** *(chỉ Robotics)*: Mở hướng dẫn lắp ráp; nếu 1 buổi có nhiều mô hình (`builds.length >= 2`), tự động tách thành nhiều nút (`Lắp ráp 1`, `Lắp ráp 2`...).
     - **Nhóm nút Checkpoint** *(cho buổi có `teacherFormUrl` / `studentFormUrl`, VD: Buổi 5 & 9 khối Coding)*: Nút **Đề GV**, nút **Checkpoint 1 / Checkpoint 2** (link học viên), và nút **Copy Link** sao chép link làm bài cho học viên.
     - **Mã QR** *(chỉ Robotics, bật khi buổi có link lắp ráp)*: Mở Modal Mã QR.
  4. **Các tiện ích cấp khóa học:**
     - **StudentBook** *(chỉ Coding)*: Mở modal xem/chỉnh sửa link StudentBook dùng chung cho cả cụm hoặc riêng khóa học (lưu vào `mindx_studentbook_overrides`, cập nhật ngay vào cache runtime).
     - **Tài liệu lắp ráp tham khảo**: Hiện dropdown nếu khóa học có mảng `referenceBuilds`.
  5. **Modal Mã QR Offline & Link rút gọn:**
     - Nếu buổi có nhiều mô hình (`builds.length >= 2`), hiển thị tab chuyển đổi giữa từng mô hình.
     - Render mã QR dạng SVG 240×240px hoàn toàn offline bằng `qrGenerator.js` (thuật toán chuẩn ISO/IEC 18004, không dùng thư viện ngoài hay inline script để tuân thủ CSP MV3).
     - Song song gọi API `https://tinyurl.com/api-create.php` (hàng đợi giới hạn **2 request đồng thời**, retry backoff `1s → 2s → 4s` khi gặp 429/503, cache vĩnh viễn trong `mindx_short_url_cache`; nếu lỗi thì hiển thị link gốc). Hỗ trợ nút **Mở link PDF** và **Copy link**.

---

### FR-07: Khảo sát Teacher Point — Khối Robotics (`tab-teacher-point`)

```mermaid
flowchart TD
    A["Mở tab Teacher Point"] --> B{"Điều kiện mở khóa:\nMã lớp chứa 'ROB' VÀ\nBuổi học là 4 hoặc 8?"}
    B -- Không đạt --> LOCK["Hiển thị màn hình khóa (tp-locked-box)\nNêu rõ lý do + nút quay lại Lớp & Buổi học"]
    B -- Đạt --> ACTIVE["Hiển thị giao diện gửi khảo sát (tp-active-box)\n+ Badge đỏ Buổi 4 / Buổi 8 trên Sidebar"]
    ACTIVE --> PARSE["Tải & Parse Google Form qua Background\n(credentials: omit -> fallback include)\nTrích FB_PUBLIC_LOAD_DATA_, fbzx, pageHistory"]
    PARSE --> CAMPUS["Tự động gợi ý Cơ sở theo 22 tiền tố mã lớp\n(CAMPUS_PREFIX_MAP)"]
    CAMPUS --> SELECT["GV chọn/bỏ chọn học viên\n(Mặc định tick HS Có mặt)"]
    SELECT --> SUBMIT["Bấm Gửi nhanh toàn bộ -> Xác nhận"]
    SUBMIT --> LOOP["Lặp từng HS (delay 180ms):\nSinh điểm 80% mức 5 / 20% mức 4\n+ Random không trùng từ 2 Bank (18 mẫu/bank)\n-> POST /formResponse"]
    LOOP --> VERIFY["Xác minh HTML phản hồi đã ghi nhận\nCập nhật trạng thái từng dòng & tiến trình %"]
```

- **Quy tắc nghiệp vụ:**
  - **BR-07.1 (Khóa an toàn 2 lớp):** Cả giao diện (`teacherPoint.js`) lẫn tầng service (`teacherPointClient.js`) đều kiểm tra `classCode.toUpperCase().includes('ROB') && (sessionNumber === 4 || sessionNumber === 8)`. Lớp khác hoặc buổi khác sẽ bị chặn với mã lỗi `TEACHER_POINT_INELIGIBLE`.
  - **BR-07.2 (Ánh xạ 22 Cơ sở MindX):** Tự động khớp tiền tố mã lớp với danh sách cơ sở lấy từ Google Form (`PVT` → Phan Văn Trị, `PXL` → Phan Xích Long, `QT` → Quang Trung, `TC` → Trường Chinh, `TK` → Tô Ký, `NX` → Nguyễn Xí, `SH` → Song Hành, `NTT` → Nguyễn Thị Thập, `PMH` → Phú Mỹ Hưng, `PNL` → Phạm Ngũ Lão, `LLQ` → Lạc Long Quân, `TT` → Tây Thạnh, `LBB` → Lũy Bán Bích, `KTL` → Khu Tên Lửa, `LVV` → Lê Văn Việt, `PVD` → Phạm Văn Đồng, `MK` → Minh Khai, `NCT` → Nguyễn Chí Thanh, `NPS` → Nguyễn Phong Sắc, `HDT` → Hoàng Đạo Thúy, `NVC` → Nguyễn Văn Cừ, `LB` → Long Biên).
  - **BR-07.3 (Sinh nội dung đánh giá tự nhiên & không trùng lặp):** Các câu hỏi thang điểm 1–5 chọn ngẫu nhiên có trọng số (**80% điểm 5, 20% điểm 4**); các câu hỏi mở lấy ngẫu nhiên **không trùng lặp** trong cùng phiên từ `ACTIVITY_REWARD_BANK` (18 mẫu) và `TEACHER_MESSAGE_BANK` (18 mẫu).
  - **BR-07.4 (Xử lý Form yêu cầu đăng nhập Google):** `background.js` gọi `fetch` với `credentials: 'omit'` trước; nếu bị chuyển hướng sang `accounts.google.com`, tự động thử lại với `credentials: 'include'`. Nếu vẫn yêu cầu `ServiceLogin`, báo lỗi rõ ràng để GV đăng nhập Google MindX trên Chrome.

---

### FR-08: Giám sát Hệ thống & Phản hồi Người dùng (Log Drawer, Toast, Confirm)

- **Log Drawer (`#log-drawer-panel`):**
  - Nút `Nhật ký (N)` trên Topbar tự động ẩn khi đang ở tab Giáo trình (nhường chỗ cho bộ chuyển đổi Robotics / Coding - C4K).
  - Tự động poll `GET /api/automation/logs?limit=50` mỗi **3 giây**; `background.js` lưu tối đa **150 dòng log** gần nhất trong `chrome.storage.local` (`mindx_automation_logs`).
  - Phân màu trực quan: `INFO` (xanh dương), `WARN` (vàng), `ERROR` (đỏ).
- **Hệ thống thông báo (`toast.js`):**
  - Thay thế 100% `window.alert()` và `window.confirm()` mặc định.
  - Toast hỗ trợ 4 loại (`success`, `error`, `warning`, `info`), tự đóng sau `3.8s` (`5.0s` với `error`), tạm dừng đếm ngược khi di chuột vào (`mouseenter`).

---

## 4. Mô hình Dữ liệu & Kiến trúc Lưu trữ

### 4.1. Phân tách Lưu trữ Cục bộ (`chrome.storage.local` vs `localStorage`)

| Storage Key | Nơi lưu | Mã hóa / Bảo mật | TTL / Vòng đời | Mục đích & Nội dung chính |
|---|---|---|---|---|
| `mindx_lms_config` | `chrome.storage.local` | **AES-GCM 256-bit** (trường `pass`) | Vĩnh viễn | URL LMS, Email, Họ tên GVCN, Mật khẩu LMS đã mã hóa (`enc:v1:...`). |
| `mindx_gemini_config` | `chrome.storage.local` | **AES-GCM 256-bit** (toàn bộ `key` & `apiKeys`) | Vĩnh viễn | Provider đang chọn, model đang chọn, map `apiKeys` và `models` của 5 providers. |
| `mindx_crypto_key_v1` | `chrome.storage.local` | JWK nội bộ | Vĩnh viễn | Khóa AES-GCM 256-bit dùng để mã hóa/giải mã secret trên trình duyệt. |
| `mindx_storage_migrated_v1` | `chrome.storage.local` | Không | Vĩnh viễn | Cờ đánh dấu đã migrate cấu hình cũ từ `localStorage` sang `chrome.storage.local`. |
| `commentStyleConfig` | `localStorage` + `chrome.storage.local` | Không | Vĩnh viễn | Chế độ (`preset`/`custom`), `presetId`, `customCriteria`, `outputFormat`. |
| `mindx_ai_models_by_provider` | `localStorage` + `chrome.storage.local` | Không | Vĩnh viễn | Cache danh sách model khả dụng theo từng AI provider. |
| `mindx_lms_jwt_session` | `chrome.storage.local` | Token phiên | Theo hạn JWT (buffer 2p) | `token` (Firebase JWT), `expMs`, `userId`, `email`, `teacherId`, `savedAt`. |
| `mindx_lms_active_class_ctx` | `chrome.storage.local` | Không | Theo phiên làm việc | Ngữ cảnh lớp đang chọn (`classId`, `classCode`, `classSiteId`, `courseProcessId`, `defaultCommentAreas`, `slots`). |
| `mindx_lms_active_session_ctx` | `chrome.storage.local` | Không | Theo phiên làm việc | Ngữ cảnh buổi học đang chọn (`slotId`, `sessionNumber`, `isCheckpoint`, `activeCheckpointAreas`, `summary`, `students`). |
| `mindx_classes_cache` | `chrome.storage.local` | Không | **30 phút** | Cache danh sách lớp học từ LMS (`{ classes, updatedAt }`). |
| `mindx_sessions_cache` | `chrome.storage.local` | Không | **30 phút** | Map cache danh sách buổi học theo `classId` (`{ [classId]: { sessions, updatedAt } }`). |
| `mindx_automation_state` | `chrome.storage.local` | Không | Theo tác vụ | Trạng thái State Machine (`IDLE`, `LOGIN`, `LOAD_CLASSES`, `PROCESS_STUDENTS`, `CANCELLED`, `COMPLETED`, `SESSION_EXPIRED`...), tiến độ & `lastReport`. |
| `mindx_automation_logs` | `chrome.storage.local` | Không | Tối đa **150 dòng** | Nhật ký hoạt động Service Worker, GraphQL, DOM & AI Client. |
| `mindx_session_draft_<code >_<num>` | `localStorage` | Không | Tự xóa sau **7 ngày** | Bản nháp buổi học: `status` (`draft`/`saved`), `savedAt`, `updatedAt`, `summary`, `checkpointAreas`, `students`, `studentStatuses`. |
| `mindx_last_active_workspace` | `localStorage` | Không | Vĩnh viễn | Lưu cặp `{ cls, session }` đang làm việc gần nhất để phục hồi sau F5 và đồng bộ sang tab Zalo. |
| `mindx_active_class_code` / `mindx_zalo_class_code` / `mindx_teacher_name` | `localStorage` | Không | Vĩnh viễn | Đồng bộ nhanh mã lớp & tên GV giữa tab Lớp học, Giáo trình và Báo bài Zalo. |
| `mindx_studentbook_overrides` | `localStorage` | Không | Vĩnh viễn | Ghi đè link StudentBook theo mã cụm hoặc mã khóa học. |
| `mindx_curriculum_overrides` | `localStorage` | Không | Vĩnh viễn | Ghi đè thông tin buổi học (số trang StudentBook `studentBookPageFrom`/`To`, `buildUrl`...). |
| `mindx_short_url_cache` | `localStorage` | Không | Vĩnh viễn | Cache ánh xạ `{ longUrl: shortUrl }` từ TinyURL cho Modal QR. |

### 4.2. Thực thể dữ liệu nghiệp vụ chính

- **Class:** `{ id, classId, code, classCode, courseName, teacherName, title, statusText, numberOfSessions }`
- **Session:** `{ sessionNumber, slotId, sessionId, title, subtext, isAvailable, isCompleted, summary }`
- **Student (trong phiên chấm nhận xét):** `{ id, studentId, studentAttendanceId, name, attendance ('PRESENT'|'ABSENT'), attendanceLabel, canComment, rating, note, comment, saveStatus ('saving'|'saved'|'error'), saveError, checkpointData }`
- **CheckpointData:** `{ rateGrades: { [areaId]: 1..5 }, practiceScore: 0..5, correctCount: 0..10, checkpointScore: 0..5, competencyScore: 0..5, totalScore: 0..5, rank: 'S'|'A'|'B'|'C'|'D', checkpointQuestions: [{ id?, title, result: boolean, score: 0.5 }] }`
- **Curriculum Course / Session (`data/curriculum/*.json`):** `{ courseCode, courseName, category ('ROBOTICS'|'CODING'), cluster, platform, studentBookUrl?, referenceBuilds?, sessions: { [n]: { sessionNumber, title, summary, hardwareAndCommands, objectives[], slideUrl, buildUrl?, builds?: [{ label, url }], reviewDocUrl?, reviewDocLabel?, extraLinks?, parentQuestions?, teacherFormUrl?, studentFormUrl?, studentBookPageFrom?, studentBookPageTo?, nextLesson? } } }`

---

## 5. Ma trận Tích hợp Hệ thống Ngoại vi

| Hệ thống ngoài | Host Permission / Endpoint | Giao thức | Xác thực | Cơ chế dự phòng & Chống lỗi |
|---|---|---|---|---|
| **MindX LMS API** | `https://lms-api.mindx.edu.vn/` | GraphQL POST (`GetClasses`, `GetClassById`, `FindAllWithClass`, `UpdateSlotComment`, `FindInfoInRoleById`) | Header `Authorization` (Firebase JWT bắt ngầm / IndexedDB) | Retry auth 1 lần (IndexedDB → Silent reload → Base API); Fallback sang DOM Automation (`content-lms.js` + `main-world.js`). |
| **MindX Base API** | `https://base-api.mindx.edu.vn/` | GraphQL POST (`GetCustomToken`) | Session Cookie (`credentials: 'include'`) | Làm fallback cuối khi làm mới JWT. |
| **MindX LMS / Base Web** | `https://lms.mindx.edu.vn/*`, `https://base.mindx.edu.vn/*` | DOM Injection (`ISOLATED` + `MAIN` world) | Phiên trình duyệt Chrome | Chờ DOM bằng `MutationObserver`; đọc `__reactFiber$` ở `MAIN` world; SPA `pushState` fallback điều hướng URL; riêng Buổi Checkpoint chạy thẳng DOM. |
| **5 AI Providers** | `generativelanguage.googleapis.com`, `api.openai.com`, `api.groq.com`, `api.deepseek.com`, `openrouter.ai` | REST JSON & Server-Sent Events (SSE) Streaming | `x-goog-api-key` (Gemini) / `Authorization: Bearer` (OpenAI-compatible) | Timeout 12–45s (`AbortController`); Exponential Backoff 3 lần (`1s→2s→4s`) trên 429/503; chuỗi fallback model Gemini; fallback từng HS nếu thiếu item batch; fallback mẫu chuẩn cho Summary. |
| **Google Forms** | `https://docs.google.com/*`, `https://forms.gle/*` | HTTP GET (parse HTML) & POST `x-www-form-urlencoded` (`/formResponse`) | `credentials: 'omit'` → fallback `'include'` | Parse động `FB_PUBLIC_LOAD_DATA_` & `fbzx`; xác minh văn bản xác nhận trong HTML trả về; delay 180ms giữa các lượt gửi. |
| **TinyURL** | `https://tinyurl.com/api-create.php` | HTTP GET | Không cần | Queue tối đa 2 request song song; retry backoff 3 lần trên 429/503; cache vĩnh viễn; fallback về URL gốc (QR luôn hoạt động offline). |

---

## 6. Yêu cầu Phi chức năng (Non-Functional Requirements — NFR)

1. **Hiệu năng & Tốc độ phản hồi:**
   - Đồng bộ LMS qua Zero-Tab GraphQL đạt độ trễ < 0.5 giây/tác vụ; cache lớp và buổi học 30 phút cho phép mở lại màn hình trong 0ms.
   - Sinh nhận xét hàng loạt gom 5 học viên/request (giảm ~80% số HTTP request), chạy song song concurrency = 2, tắt/giảm mức suy luận sâu (Thinking `MINIMAL` / `0`) cho Gemini để stream chữ tức thì.
2. **Bảo mật & Quyền riêng tư:**
   - Kiến trúc **Zero-Backend**: Không có máy chủ trung gian thu thập tài khoản LMS, API Key hay dữ liệu học viên.
   - Mật khẩu LMS và API Keys AI được mã hóa **AES-GCM 256-bit** trước khi lưu vào `chrome.storage.local`.
   - Ẩn danh tuyệt đối học viên (không PII/họ tên) khi gọi AI viết nhận xét chung lớp học.
   - Tuân thủ nghiêm **CSP Manifest V3** (không inline script, không `eval`, QR generator chạy thuần JS nội bộ) và chống XSS bằng `escapeHtml()` trên toàn bộ dữ liệu động.
3. **Độ tin cậy & Khả năng phục hồi:**
   - Chuẩn hóa toàn bộ phản hồi API qua `normalizeApiResponse()` (`ok`, `success`, `code`, `errorCode`, `message`, `retryable`, `source`).
   - Tự động lưu bản nháp 7 ngày chống mất dữ liệu khi đóng tab/F5; hỗ trợ hủy tác vụ hàng loạt tức thì bằng `AbortController` và Persistent Port.
4. **Khả năng sử dụng (Usability):**
   - Giao diện tiếng Việt nhất quán, phản hồi tức thì qua Toast/Confirm Modal, hỗ trợ phím tắt `Esc` đóng modal và `Enter` xác nhận hành động chính trên modal kết quả.

---

## 7. Phân tích Rủi ro, Khoảng trống & Đề xuất Cải tiến (BA Findings & Gaps)

Qua đối chiếu sâu mã nguồn hiện tại, BA ghi nhận **7 điểm cần lưu ý / khắc phục** sắp xếp theo mức độ ưu tiên:

| Mã | Mức độ | Hạng mục phát hiện | Mô tả chi tiết & Tác động nghiệp vụ | Đề xuất xử lý |
|---|---|---|---|---|
| **GAP-01** | **P0 (Lỗi chức năng)** | **Sai tên thuộc tính khi lấy API Key ở tab Báo bài Zalo** | Tại `js/tabs/zalo.js` (dòng 361), hàm tạo nhận xét lớp bằng AI destructure `const { apiKey, model, provider } = await getGeminiConfig();`, nhưng `getGeminiConfig()` trong `js/tabs/config.js` trả về `{ provider, key, model, apiKeys }` (tên thuộc tính là `key`, không phải `apiKey`). Do đó `apiKey` luôn bị `undefined` và tính năng **"Tạo nhận xét lớp bằng AI"** ở tab Zalo luôn báo thiếu API Key dù GV đã cấu hình. | Đổi destructure ở `zalo.js` thành `key` (hoặc hỗ trợ cả `key` và `apiKey` trong `getGeminiConfig()`). |
| **GAP-02** | **P1 (Đồng nhất dữ liệu)** | **Chưa đồng bộ đọc cấu hình sau khi migrate sang `chrome.storage.local`** | `storageService.js` đã chuyển `mindx_lms_config` & `mindx_gemini_config` sang `chrome.storage.local` và xóa bản cũ ở `localStorage`. Tuy nhiên, `zalo.js` (`getTeacherNameFromConfig`) và fallback trong `config.js` (`getGeminiConfig`) vẫn đọc từ `localStorage`. Nếu GV mở thẳng tab Zalo hoặc chưa vào tab Cấu hình trong phiên mới, việc đọc tên GV/AI Key dự phòng có thể không lấy được dữ liệu mới nhất. | Thống nhất đọc cấu hình thông qua `loadLmsConfig()` và `loadAiConfig()` từ `storageService.js`. |
| **GAP-03** | **P1 (Vận hành & Phụ thuộc)** | **Độ nhạy cảm với thay đổi UI/Schema của MindX LMS & Google Form** | Hệ thống phụ thuộc trực tiếp vào GraphQL schema (`lmsQueries.js`), React Fiber (`__reactFiber$`), DOM Checkpoint (`content-lms.js` dựa vào thứ tự radio/checkbox và lọc loại trừ 18 textarea có chuỗi `1 2 3 4 5`), cũng như từ khóa tiêu đề tiếng Việt trong Google Form Teacher Point (`teacherPointClient.js`). Nếu MindX cập nhật giao diện LMS hoặc sửa câu chữ Form, tác vụ tự động sẽ lỗi. | Xây dựng bộ kiểm thử hồi quy định kỳ (smoke test) và cơ chế báo lỗi phân loại rõ lỗi do đổi cấu trúc DOM/Form để bảo trì nhanh. |
| **GAP-04** | **P2 (Bảo mật)** | **Khóa giải mã JWK lưu cùng vùng `chrome.storage.local`** | Mã hóa AES-GCM 256-bit giúp ngăn lộ mật khẩu/API Key dạng plain-text cơ bản, nhưng khóa `mindx_crypto_key_v1` vẫn nằm trong cùng `chrome.storage.local`. Nếu máy tính bị truy cập profile Chrome bởi phần mềm độc hại cục bộ, dữ liệu vẫn có thể bị giải mã. | Chấp nhận được cho phạm vi trợ lý cá nhân Zero-Backend; ghi chú rõ giới hạn bảo mật cho người dùng hoặc cân nhắc tùy chọn Master PIN (PBKDF2) ở phiên bản sau nếu có yêu cầu bảo mật cấp doanh nghiệp. |
| **GAP-05** | **P2 (Tính nhất quán UI)** | **Chênh lệch số lượng khóa học hiển thị ("24" vs thực tế "25")** | Mô tả trong `manifest.json` và subtitle tab Giáo trình (`js/main.js`) ghi *"24 khóa học"*, trong khi `data/curriculum/index.json` thực tế đang quản lý **25 khóa học** (10 Robotics gồm cả `ROBOGEN` + 15 Coding). | Cập nhật đồng bộ văn bản hiển thị thành **25 khóa học** (hoặc đếm động từ `Object.keys(allCurriculaData.courses).length`). |
| **GAP-06** | **P2 (Mã nguồn dư / Chưa nối UI)** | **Modal gắn Link lắp ráp (`modal-build-url`) chưa có nút kích hoạt** | `index.html` và `js/tabs/curriculum.js` đã xây dựng đầy đủ modal `#modal-build-url`, `openBuildUrlModal()` và `handleSaveBuildUrl()`, nhưng hàm `renderCourseSessions()` hiện không render nút mở modal này trên thẻ buổi học. | Xác định rõ nhu cầu nghiệp vụ: hoặc bổ sung nút chỉnh sửa Link lắp ráp trên thẻ Robotics, hoặc gỡ bỏ phần modal/code không dùng để giảm nợ kỹ thuật. |
| **GAP-07** | **P2 (Tài liệu hướng dẫn)** | **Tài liệu `README.md` chưa cập nhật theo kiến trúc Extension MV3** | File `README.md` hiện vẫn hướng dẫn cài Node.js và chạy file `Start-MindX-Assistant.bat` tại `http://localhost:3000` (kiến trúc Express/Playwright cũ), gây nhầm lẫn cho giáo viên khi cài đặt bản Chrome Extension hiện tại. | Viết lại `README.md` theo hướng dẫn cài đặt Chrome Extension (`chrome://extensions` → Load unpacked) và sử dụng 7 tab hiện hành. |
