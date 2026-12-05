# Tứng Mèo Hub — MindX Teacher Assistant (Chrome Extension MV3)

Trợ lý tự động hóa miễn phí dành cho giáo viên MindX, giúp tiết kiệm thời gian sau mỗi buổi dạy:
- **Đồng bộ MindX LMS Zero-Tab (GraphQL + React Fiber fallback):** Quét danh sách lớp, buổi học, học viên và lưu nhận xét trực tiếp lên LMS.
- **Nhận xét AI đa nhà cung cấp (5 Providers):** Hỗ trợ Google Gemini, OpenAI, Groq, DeepSeek, OpenRouter (streaming theo nhóm 5 học viên, tự lọc model tối ưu token).
- **Chấm điểm Checkpoint & Đánh giá Năng lực:** Tự động ánh xạ mức xếp loại sang thang điểm 1–5 và câu hỏi trắc nghiệm theo đúng chuẩn từng khóa học trên LMS.
- **Kho 25 Giáo trình MindX & Mã QR Offline:** Tra cứu nhanh Slide, Link lắp ráp, StudentBook, đề/bài Checkpoint (`SI`, v.v.) và tạo mã QR ngay cả khi ngoại tuyến.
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
5. Ghim biểu tượng **Tứng Mèo Hub** trên thanh công cụ trình duyệt và bấm để mở giao diện làm việc toàn màn hình.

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
```

---

## ❓ Xử lý nhanh lỗi thường gặp

- **LMS báo hết phiên đăng nhập (`SESSION_EXPIRED`):** Vào tab **Cấu hình** → bấm đăng nhập lại LMS để làm mới JWT.
- **Báo bài Zalo bị mất màu khi dán:** Đảm bảo bạn đang dán vào **Zalo PC (ứng dụng trên Windows)**, không phải Zalo Web.

---

Made with ❤️ by **Anh Tuấn** • Free for Teachers.
