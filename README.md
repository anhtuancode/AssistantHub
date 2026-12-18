# Tuấn Mèo Hub — MindX Teacher Assistant (Chrome Extension MV3)

Trợ lý tự động hóa miễn phí dành cho giáo viên MindX, giúp tiết kiệm thời gian sau mỗi buổi dạy:
- **Đồng bộ MindX LMS Zero-Tab (GraphQL + React Fiber fallback):** Quét danh sách lớp, buổi học, học viên và lưu nhận xét trực tiếp lên LMS.
- **Nhận xét AI đa nhà cung cấp (5 Providers):** Hỗ trợ Google Gemini, OpenAI, Groq, DeepSeek, OpenRouter (streaming theo nhóm 5 học viên, tự lọc model tối ưu token).
- **Chấm điểm Checkpoint & Đánh giá Năng lực:** Tự động ánh xạ mức xếp loại sang thang điểm 1–5 và câu hỏi trắc nghiệm theo đúng chuẩn từng khóa học trên LMS.
- **Kho 28 Giáo trình MindX & Mã QR Offline:** Tra cứu nhanh Slide, Link lắp ráp, StudentBook, đề/bài Checkpoint (`SI`, v.v.) và tạo mã QR ngay cả khi ngoại tuyến.
- **Báo bài Zalo chuẩn màu & BTVN:** Copy 1 chạm giữ nguyên 4 màu RGB chuẩn khi dán vào Zalo PC, tự động điền bài tập về nhà khối Coding (`PTB`, `PTA`, `PTI`, v.v.).
- **Teacher Point siêu tốc:** Gửi nhanh phiếu khảo sát Teacher Point qua HTTP POST cho khối Robotics (`ROB`) tại Buổi 4 & Buổi 8.

> **Bảo mật cục bộ:** Extension chạy hoàn toàn trên trình duyệt của bạn (Zero-Backend). Mật khẩu LMS và AI API Key được mã hóa **AES-GCM 256-bit** trước khi lưu trong `chrome.storage.local`, không gửi lên bất kỳ máy chủ trung gian nào.

---

## 🚀 Hướng dẫn cài đặt Chrome Extension (Chỉ làm 1 lần)

1. Tải mã nguồn về máy và giải nén (hoặc trỏ thẳng tới thư mục `AssistantHub/`).
2. Mở trình duyệt **Google Chrome** hoặc **Microsoft Edge**, nhập vào thanh địa chỉ:
   - Chrome: `chrome://extensions`
   - Edge: `edge://extensions`
3. Bật công tắc **Developer mode** (Chế độ dành cho nhà phát triển) ở góc trên bên phải.
4. Bấm **Load unpacked** (Tải tiện ích đã giải nén) → chọn thư mục **`AssistantHub`** (chứa tệp `manifest.json`).
5. Ghim biểu tượng **Tuấn Mèo Hub** trên thanh công cụ trình duyệt và bấm để mở giao diện làm việc toàn màn hình.

---

## ⚙️ Thiết lập trong lần sử dụng đầu tiên

Vào tab **Cấu hình** trên thanh menu bên trái:
1. **Kết nối MindX LMS:** Nhập Email và Mật khẩu LMS → bấm **`Đăng nhập & Kiểm tra phiên LMS`** (Extension sẽ tự giữ phiên làm việc và JWT khi sử dụng).
2. **Cấu hình AI Provider:**
   - Chọn nhà cung cấp (**Google Gemini**, **OpenAI**, **Groq**, **DeepSeek** hoặc **OpenRouter**) hoặc dán API Key để tự động nhận diện.
   - Hệ thống tự động tải và chọn model tối ưu tốc độ & chi phí token (có thể bấm **`Kiểm tra kết nối AI`** để xác nhận).

---

## 🧪 Kiểm thử dành cho lập trình viên

Chạy toàn bộ bộ kiểm thử đơn vị (Node.js ESM, không cần trình duyệt):

```powershell
node AssistantHub/src/tests/run_tests.js
node --test AssistantHub/src/tests/*.test.mjs
Push-Location AssistantHub
node src/tests/perf.mjs
Pop-Location
```

---

## ❓ Xử lý nhanh lỗi thường gặp

- **LMS báo hết phiên đăng nhập (`SESSION_EXPIRED`):** Vào tab **Cấu hình** → bấm đăng nhập lại LMS để làm mới JWT.
- **Báo bài Zalo bị mất màu khi dán:** Đảm bảo bạn đang dán vào **Zalo PC (ứng dụng trên Windows)**, không phải Zalo Web.

---

Made with ❤️ by **Anh Tuấn** • Free for Teachers.


## Báo cáo nhận xét hằng tuần

Báo cáo tự động gồm LEC và Supply còn hiệu lực và chỉ gửi đến địa chỉ MindX đã xác minh của tài khoản hiện tại. Khi cần, bấm **Cấp quyền Gmail cho báo cáo tuần** trong thẻ tài khoản LMS. Nếu chưa có quyền gửi hoặc không xác minh được địa chỉ, hệ thống chờ kiểm tra lại.

Lớp Running được đối chiếu với phân công theo buổi. Lớp vừa kết thúc được giữ tối đa 168 giờ sau buổi cuối. Mỗi buổi Supply hết hạn sau 168 giờ từ lúc kết thúc buổi đó, kể cả chưa điền nhận xét. Nếu LMS thiếu giờ buổi học, dùng mốc hoàn tất nhận xét khi có và luôn áp dụng hạn của lớp.

Lịch bắt đầu từ 08:00 thứ Hai tiếp theo theo giờ Việt Nam. Chrome chạy lại muộn sẽ kiểm tra bù cho kỳ gần nhất. Mỗi tài khoản trên một hồ sơ Chrome có tối đa một lần gửi tự động mỗi kỳ. Không gửi khi danh sách trống. Nếu không chắc Gmail đã nhận yêu cầu, kiểm tra thư đã gửi, hệ thống không thử gửi lần hai.

Khi triển khai, bật Gmail API trong dự án Google Cloud của OAuth client, cấu hình phạm vi `gmail.send` và kiểm tra ID tiện ích khớp OAuth client Chrome. Tài khoản thử nghiệm cần có quyền truy cập ứng dụng. Khi đổi thư mục Load unpacked, ID có thể thay đổi.

Chạy thêm `node --test src/tests/*.test.mjs` để kiểm tra hạn lớp, chọn buổi, lịch và cơ chế chống gửi trùng.
