# Chrome Web Store Listing — Tuấn Mèo Hub — MindX Teacher Assistant

> Last Updated: 2026-12-15

## Store Listing

**Extension Name**
Tuấn Mèo Hub — MindX Teacher Assistant

**Short Description**
Trợ lý Giáo viên MindX: Tự động nhận xét LMS, tạo nhận xét AI, tra cứu giáo trình, báo bài Zalo & Teacher Point.

**Detailed Description**
Tuấn Mèo Hub là trợ lý công việc dành riêng cho Giáo viên MindX (khối Robotics & Coding), giúp rút ngắn thời gian soạn nhận xét, chấm điểm định kỳ, tra cứu giáo trình và gửi báo bài cho phụ huynh sau mỗi buổi học.

Các tính năng chính:
- Đồng bộ lớp học & buổi học trực tiếp với MindX LMS: Quét nhanh danh sách lớp đang phụ trách, danh sách 14 buổi học, điểm danh và dữ liệu học viên.
- Tạo nhận xét AI cá nhân hóa theo tiêu chí riêng: Tùy chỉnh danh sách tiêu chí, định dạng đoạn văn hoặc gạch đầu dòng và độ dài từng mục; hỗ trợ nhiều nhà cung cấp AI (Google Gemini, OpenAI, Groq, DeepSeek, OpenRouter) do giáo viên tự cấu hình API Key.
- Hỗ trợ đầy đủ buổi thường, Checkpoint & Buổi 14 Tổng kết: Tự động phân bổ điểm thực hành, trắc nghiệm, điểm năng lực (ĐNL), điểm Demo, xếp hạng giải và tự động điền Thư từ MindX từ giáo trình lộ trình khóa học.
- Duyệt & lưu nhận xét hàng loạt lên LMS: Rà soát nội dung từng học viên, lưu từng bạn hoặc lưu toàn lớp kèm thanh tiến trình trực quan và tự động lưu bản nháp cục bộ tránh mất dữ liệu.
- Soạn báo bài Zalo chuẩn màu Rich Text: Tự động tạo tin nhắn Khai giảng Buổi 1, báo bài Buổi 2–13 kèm bài tập về nhà khối Coding (Denise & StudentBook) và Lời cảm ơn Buổi 14, sao chép dán thẳng vào Zalo PC giữ nguyên màu sắc.
- Tra cứu nhanh 28+ giáo trình MindX & Teacher Point: Xem tóm tắt, mục tiêu, linh kiện/câu lệnh, hướng dẫn lắp ráp, link Slide/StudentBook và gửi nhanh phiếu Teacher Point cho các buổi quy định.

Cách sử dụng:
1. Mở Tuấn Mèo Hub từ thanh công cụ Chrome, nhập thông tin tài khoản MindX LMS và API Key AI cá nhân tại tab Cấu hình.
2. Vào tab Lớp & Buổi học để quét lớp và chọn buổi học cần xử lý.
3. Chọn xếp loại, gắn tag ghi chú nhanh hoặc nhập điểm tại tab Học viên, sau đó chuyển sang tab Duyệt & Lưu để AI soạn nháp nhận xét và lưu lên LMS.
4. Dùng tab Báo bài Zalo và Giáo trình để tra cứu tài liệu giảng dạy và gửi thông báo cho nhóm lớp phụ huynh.

Quyền riêng tư & An toàn:
Mọi mật khẩu, API Key, bản nháp nhận xét và cấu hình cá nhân đều chỉ lưu cục bộ trên trình duyệt của bạn, không gửi về bất kỳ máy chủ trung gian nào của nhà phát triển.

---

English Summary:
Tuấn Mèo Hub helps MindX teachers manage class sessions, draft personalized student feedback with user-configured AI keys, handle Checkpoint and Final session grading, browse curriculum materials, and prepare formatted Zalo parent reports directly alongside MindX LMS.

**Category**
Productivity

**Single Purpose**
Helps MindX teachers draft, manage, and sync student lesson feedback, curriculum lookups, and parent reports with MindX LMS.

**Primary Language**
Vietnamese

---

## Graphics & Assets

| Asset | Dimensions | Status | Filename |
|---|---|---|---|
| Store Icon [REQUIRED] | 128×128 PNG | ✅ Ready | `store-assets/store-icon-128x128.png` (`AssistantHub/icons/icon-128.png`) |
| Screenshot 1 [REQUIRED] | 1280×800 PNG | ✅ Ready | `store-assets/screenshots/screenshot-1-classes.png` |
| Screenshot 2 [RECOMMENDED] | 1280×800 PNG | ✅ Ready | `store-assets/screenshots/screenshot-2-students.png` |
| Screenshot 3 [RECOMMENDED] | 1280×800 PNG | ✅ Ready | `store-assets/screenshots/screenshot-3-review.png` |
| Screenshot 4 | 1280×800 PNG | ✅ Ready | `store-assets/screenshots/screenshot-4-zalo.png` |
| Screenshot 5 | 1280×800 PNG | ✅ Ready | `store-assets/screenshots/screenshot-5-curriculum.png` |
| Small Promo Tile [RECOMMENDED] | 440×280 PNG | ✅ Ready | `store-assets/promo-440x280.png` |
| Marquee Promo Tile | 1400×560 PNG | ✅ Ready | `store-assets/marquee-1400x560.png` |

---

## Permissions Justification

| Permission | Type | Justification |
|---|---|---|
| `alarms` | permissions | Schedule weekly outstanding feedback checks and retries. |
| `identity` | permissions | Authorize Google Drive files and optional Gmail sending with separate scope requests. |
| `https://gmail.googleapis.com/*` | host_permissions | Send one weekly aggregate report to the active teacher’s verified MindX email if feedback is missing and Gmail access is granted. |
| `storage` | permissions | Stores teacher settings, locally encrypted LMS credentials, user-supplied AI API keys, temporary class/session caches (30-minute TTL), and lesson comment drafts (7-day TTL) locally in `chrome.storage.local`. |
| `tabs` | permissions | Finds or opens the user's MindX LMS tab (`lms.mindx.edu.vn` / `base.mindx.edu.vn`) to establish an authenticated LMS session and navigate to the selected class when needed. |
| `scripting` | permissions | Reads the active MindX LMS session state and class/session context from the LMS tab when the teacher triggers class scanning or login verification. |
| `webRequest` | permissions | Observes request headers on `https://lms-api.mindx.edu.vn/*` solely to capture the teacher's active MindX LMS Authorization bearer token so the extension can sync class lists and save feedback without opening extra tabs. |
| `https://lms.mindx.edu.vn/*`, `https://base.mindx.edu.vn/*`, `https://lms-api.mindx.edu.vn/*`, `https://base-api.mindx.edu.vn/*` | host_permissions | Required to sign in to MindX LMS, scan the teacher's classes/sessions/students, and submit lesson summaries, student comments, scores, student works, and MindX letters directly to the official LMS endpoints. |
| `https://generativelanguage.googleapis.com/*`, `https://api.openai.com/*`, `https://api.groq.com/*`, `https://api.deepseek.com/*`, `https://openrouter.ai/*` | host_permissions | Required so the teacher can test their own AI API key and generate draft student comments or anonymized class summaries using whichever AI provider they choose in Settings. |
| `https://docs.google.com/*`, `https://forms.gle/*`, `https://tinyurl.com/*` | host_permissions | Required for the Robotics Teacher Point feature, which fetches Google Form field definitions and submits the teacher's survey responses to the official Teacher Point Google Form when triggered by the user. |

**Remote Code:** Select **No, I am not using Remote code** (all JavaScript and curriculum JSON files are bundled directly inside the extension package).

---

## Privacy & Data Use

### Data Collection

**Does the extension collect user data?** Yes (processed locally and transmitted directly to user-selected LMS/AI/Google Form endpoints only when initiated by the user; never sent to any developer server).

| Data Type | Collected? | Transmitted Off-Device? | Purpose | Shared with Third Parties? |
|---|---|---|---|---|
| Personally identifiable info | Yes (teacher name/email & student names read from LMS) | Only to MindX LMS (student names are omitted from AI comment prompts) | Displaying class rosters and saving teacher comments/letters back to MindX LMS | No (only sent to the MindX LMS & user-chosen AI provider required for core functionality) |
| Health info | No | No | N/A | No |
| Financial info | No | No | N/A | No |
| Authentication info | Yes (LMS credentials, LMS JWT token, user AI API keys) | Yes (to MindX LMS & user-chosen AI provider APIs only) | Authenticating requests to MindX LMS and the teacher's selected AI provider | No |
| Personal communications | No | No | N/A | No |
| Location | No | No | N/A | No |
| Web history | No | No | N/A | No |
| User activity | No | No | N/A | No |
| Website content | Yes (LMS class/session/student evaluation data & Google Form structure) | Yes (submitted back to MindX LMS / Google Forms when saving) | Syncing lesson summaries, evaluations, comments, and Teacher Point submissions | No |

### Data Use Certification
- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

---

## Privacy Policy

**Privacy Policy URL**
`https://github.com/anhtuancode/AssistantHub/blob/main/PRIVACY.md`
*(Note: Ensure the GitHub repository is Public or host `PRIVACY.md` via GitHub Pages so Chrome Web Store reviewers can access the URL without login.)*

---

## Distribution

**Visibility:** Unlisted *(recommended for internal MindX teachers via direct link with automatic updates)* or Public
**Regions:** All regions

---

## Developer Info

**Publisher Name:** Nguyễn Anh Tuấn
**Contact Email:** `nguyenanhtuan.forwork@gmail.com`
**Support URL / Email:** `https://github.com/anhtuancode/AssistantHub/issues`
**Homepage URL:** `https://github.com/anhtuancode/AssistantHub`

---

## Version History

| Version | Date | Changes | Status |
|---|---|---|---|
| 1.0.0 | 2026-12-15 | Initial Chrome Web Store release preparation: manifest V3 compliance, 16/48/128 icons, 28+ curricula, multi-provider AI custom criteria, Checkpoint/Session 14 support, Zalo reports, Teacher Point. | Draft |

---

## Review Notes

### Known Issues / Limitations
- Requires an active MindX teacher account (`lms.mindx.edu.vn`) and a personal AI API key to use LMS sync and AI comment generation features.
- Verify the Privacy Policy URL (`https://github.com/anhtuancode/AssistantHub/blob/main/PRIVACY.md`) returns HTTP 200 publicly before submitting.
