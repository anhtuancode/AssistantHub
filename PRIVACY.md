# Privacy Policy — Tuấn Mèo Hub (MindX Teacher Assistant)

**Effective Date / Ngày hiệu lực:** 2026-12-26

This Privacy Policy describes how **Tuấn Mèo Hub — MindX Teacher Assistant** ("the Extension") handles information when you use it in Google Chrome.

---

## 1. Overview & No Developer Backend

Tuấn Mèo Hub is a client-side productivity tool built for MindX teachers. The Extension **does not operate any developer-owned backend server**, **does not use analytics or tracking scripts**, and **does not sell, rent, or share user data with advertisers or data brokers**.

---

## 2. Data Stored Locally on Your Device

All configuration, drafts, and temporary caches are stored **strictly locally** on your browser using `chrome.storage.local`, `chrome.storage.session` and `localStorage` (the Extension does **not** use `chrome.storage.sync`):

- **Teacher Profile & Preferences:** Teacher display name, AI comment criteria preferences, deep personalization toggle, and course homework page defaults.
- **MindX LMS Session Token (No Password Stored):** The Extension never asks for or stores your MindX password. After you sign in directly on the official MindX LMS page, your LMS email and Firebase session/refresh token are stored locally and restricted to trusted extension contexts to renew your own authorized LMS session.
- **User-Provided AI API Keys:** API keys you optionally enter for your chosen AI provider (Google Gemini, OpenAI, Groq, DeepSeek, or OpenRouter).
- **Temporary Caches & Drafts:** Cached class/session lists (automatically expired after 30 minutes) and student feedback drafts (automatically removed after 7 days).

---

## 3. Direct Off-Device Transmissions

The Extension connects to the following services from your browser. It can refresh classes on startup and run scheduled weekly checks.

**Weekly reminders.** The extension checks outstanding feedback on Monday at 08:00 Vietnam time or on the next available run. With Gmail send permission it sends the active teacher’s verified MindX address a summary of class codes, session numbers, dates, roles and aggregate completion counts. No student names or comment text are included in the email. Send status and timestamps are stored locally per account. You can revoke the Google permission. Sent messages remain in Gmail according to your account settings.

**Final projects.** Creating or updating a project sheet sends the class code, student names and progress data directly to Google Sheets and Drive with the drive.file scope. Hiding expired classes does not delete these files. New project sheets are private by default. Teachers manage sharing permissions in Google Drive. Previously created sheets retain their existing sharing permissions.

1. **MindX LMS (`lms.mindx.edu.vn`, `base.mindx.edu.vn`, `lms-api.mindx.edu.vn`, `securetoken.googleapis.com`)**
   - **What is sent:** Your MindX LMS session token and the lesson summaries, ratings, scores, student comments, student work descriptions, or MindX letters you choose to load or save.
   - **Purpose:** Reading your assigned classes/sessions/students and saving your feedback directly to MindX LMS. Firebase Secure Token receives the refresh token and project API key only when an LMS ID token needs renewal. Use Disconnect LMS in Settings to erase the stored session and stop renewal.

2. **AI Providers (User-Configured)**
   - Supported endpoints:
     - Google Gemini (`https://generativelanguage.googleapis.com/`) — [Google Privacy Policy](https://policies.google.com/privacy)
     - OpenAI (`https://api.openai.com/`) — [OpenAI Privacy Policy](https://openai.com/policies/privacy-policy)
     - Groq (`https://api.groq.com/`) — [Groq Privacy Policy](https://groq.com/privacy-policy/)
     - DeepSeek (`https://api.deepseek.com/`) — [DeepSeek Privacy Policy](https://platform.deepseek.com/downloads/DeepSeek%20Privacy%20Policy.html)
     - OpenRouter (`https://openrouter.ai/`) — [OpenRouter Privacy Policy](https://openrouter.ai/privacy)
   - **What is sent:** Your API key, lesson topic/summary, rating tier (e.g., Good/Fair), and brief teacher notes to generate draft comments. **Student real names and personal identifiers are omitted from AI comment prompts** (students are referenced by anonymous numeric batch IDs and generic pronouns). For Zalo class-wide summary comments, only anonymized aggregate class tendencies are sent.

3. **Teacher Point Survey (`docs.google.com`, `forms.gle`, `tinyurl.com`)**
   - **What is sent:** Survey form responses you explicitly submit when completing a Robotics Teacher Point evaluation.

---

## 4. Data Retention & User Control

- Cached class lists expire automatically after 30 minutes; lesson drafts expire automatically after 7 days.
- You can clear or overwrite any saved credentials, API keys, or drafts at any time inside the Extension, via Chrome's Site/Extension Storage settings, or by uninstalling the Extension (which removes all `chrome.storage.local` data).

---

## 5. Changes to This Policy

If the Extension's data handling changes in a future version, this Privacy Policy will be updated at the same URL with a revised Effective Date.

---

## 6. Contact

If you have questions about this Privacy Policy, please contact:
- **Email:** `nguyenanhtuan.forwork@gmail.com`
- **Repository:** https://github.com/anhtuancode/AssistantHub

---

## Teaching calendar and student progress in v1.2.0

Google Calendar links pass the class code, session number, role, milestones and schedule to Google when opened. Exported calendar files remain on your device until you share or import them. Neither export includes student names or comments.

The progress view checks the current lecturer assignment and reads the selected student's attendance and comments from LMS. It does not create a separate persistent profile. Only the excerpt you choose to send is submitted to the configured AI provider. Automatic masking may miss personal information. Review and edit the excerpt before sending.

## Tóm tắt Tiếng Việt

- **Không có máy chủ trung gian:** Mật khẩu LMS chỉ dùng lúc đăng nhập và không được MeoHub lưu. Toàn bộ cấu hình, phiên LMS, API Key AI và bản nháp nhận xét chỉ lưu trên trình duyệt của bạn (`chrome.storage.local` / `localStorage`), không dùng `chrome.storage.sync`, không gắn công cụ theo dõi.
- **Kết nối trực tiếp:** Kết nối trực tiếp với MindX LMS để đọc/lưu nhận xét của lớp bạn phụ trách; gửi tóm tắt buổi học + xếp loại/ghi chú ẩn danh (không gửi họ tên thật học viên) tới nhà cung cấp AI bạn tự cấu hình; và gửi khảo sát Teacher Point khi bạn xác nhận gửi.
- **Toàn quyền xóa dữ liệu:** Có thể xóa bộ nhớ extension hoặc gỡ cài đặt tiện ích bất cứ lúc nào.

- **Báo cáo tuần** — Tiện ích kiểm tra LMS lúc 08:00 thứ Hai hoặc khi Chrome chạy lại. Khi đã có quyền Gmail, báo cáo gửi tự động đến email MindX đã xác minh của tài khoản hiện tại nếu còn thiếu nhận xét. Bạn có thể thu hồi quyền Gmail. Tệp tiến độ cuối khóa trên Google Sheets có thể chứa tên học viên. Tệp mới được tạo ở chế độ riêng tư; giáo viên quản lý người được phép truy cập trong Google Drive. Các tệp cũ giữ quyền chia sẻ đã đặt trước đó.


### Lưu trữ cục bộ từ v1.1.0

Ngữ cảnh chi tiết của lớp và buổi đang mở được lưu trong phiên Chrome. Cache lịch học được tách theo tài khoản và lớp, có hiệu lực 30 phút. Hub giữ bản nháp chưa lưu trên LMS để tránh mất dữ liệu. Bản nháp đã lưu được dọn sau 7 ngày kể từ cập nhật cuối. Bạn có thể xóa dữ liệu cục bộ của tiện ích khi không cần nữa.

### Lịch dạy và hồ sơ tiến độ từ v1.2.0

Khi mở liên kết Google Calendar, bạn chuyển mã lớp, số buổi, vai trò, mốc học tập và thời gian dạy tới Google. Tệp .ics lưu trên thiết bị cho đến khi bạn nhập hoặc chia sẻ. Cả hai cách xuất đều bỏ tên và nhận xét học viên.

Hub kiểm tra quyền LEC và đọc lịch sử điểm danh, nhận xét của học viên được chọn từ LMS. Hub không tạo kho hồ sơ riêng. Chỉ khi bạn chọn gửi, nhà cung cấp AI mới nhận trích đoạn trong ô soạn thảo. Bộ lọc có thể bỏ sót thông tin cá nhân nên hãy kiểm tra và chỉnh sửa trước khi gửi.

### Nhật ký xác minh Fill cục bộ

Nhật ký xác minh lưu cục bộ theo tài khoản, tối đa 1.500 sự kiện gần nhất, bao gồm mã lớp/buổi/học viên, tên học viên, thời gian thao tác, trạng thái và mã lỗi. Nhật ký không lưu nội dung nhận xét, điểm số, mật khẩu hoặc token. Khi ngắt kết nối, nhật ký được giữ cho việc đối soát nếu người dùng đăng nhập lại cùng tài khoản. Không chuyển nhật ký đến máy chủ trung gian.
