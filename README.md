<p align="center">
  <img src="icons/icon-128.png" width="80" height="80" alt="Logo Tuấn Mèo Hub">
</p>

# Tuấn Mèo Hub — MindX Teacher Assistant

**Phiên bản 1.3.0 · Tiện ích Google Chrome · Manifest V3**

Tuấn Mèo Hub giúp giáo viên MindX xem lịch dạy, theo dõi tiến độ từng học viên, tìm buổi học còn thiếu nhận xét, soạn và duyệt nội dung trước khi lưu lên LMS. Bạn cũng có thể chuẩn bị tin nhắn Zalo, tra giáo trình, gửi khảo sát Teacher Point và theo dõi sản phẩm cuối khóa.

[Cài đặt](#cai-dat) · [Tổng quan và lịch dạy](#lich-day) · [Hồ sơ tiến độ](#tien-do) · [Sử dụng](#su-dung) · [Quy tắc hiển thị lớp](#lop-hoc) · [Báo cáo tuần](#bao-cao) · [Kiểm thử](#kiem-thu) · [Quyền riêng tư](PRIVACY.md)

<a id="cai-dat"></a>
## Cài đặt và cập nhật

### Cài lần đầu

1. Tải mã nguồn bằng **Code → Download ZIP** trên GitHub rồi giải nén vào một thư mục cố định. Nếu đã clone kho mã, dùng ngay thư mục gốc của kho.
2. Mở `chrome://extensions` trong Chrome và bật **Developer mode** (Chế độ dành cho nhà phát triển).
3. Nhấn **Load unpacked** (Tải tiện ích đã giải nén) và chọn thư mục chứa cả [manifest.json](manifest.json) và [index.html](index.html).
4. Ghim **Tuấn Mèo Hub** lên thanh công cụ, mở tiện ích rồi vào **Cấu hình**.
5. Nhập email MindX và thông tin đăng nhập LMS. Nhấn **Mở trình duyệt & Đăng nhập LMS** và hoàn tất đăng nhập.

Bạn có thể dùng mã nguồn trực tiếp, không cần chạy máy chủ hay cài Node.js để sử dụng tiện ích.

### Cập nhật từ bản cũ

Lưu bản nháp đang làm, cập nhật mã nguồn **trong thư mục đã nạp**, rồi nhấn **Reload** trên thẻ Tuấn Mèo Hub tại `chrome://extensions`. Mở lại Hub và kiểm tra phiên bản ở thanh bên. Gỡ tiện ích có thể làm mất dữ liệu cục bộ. Đổi thư mục có thể thay đổi ID tiện ích và ảnh hưởng quyền Google.

<a id="lich-day"></a>
## Tổng quan và lịch dạy

Mở Hub để xem lịch hôm nay, lớp cần nhận xét, Teacher Point, sản phẩm cuối khóa và các mốc Checkpoint, Demo sắp tới. Số **Cần nhận xét** tính theo lớp. Khi lịch chưa tải đủ, dấu **≥** cho biết số công việc tối thiểu đã xác định.

**Tổng quan tự cập nhật** khi bạn mở trang hoặc quay lại từ tab khác. Hub dùng lịch đã lưu theo tài khoản, chỉ tải thêm lịch còn thiếu và kiểm tra mỗi phút khi trang Tổng quan đang hiển thị. Khi dữ liệu lớp đã cũ từ 5 phút, Hub tự làm mới từ LMS.

- Chọn **Ngày**, **Tuần** hoặc **Tháng**. Dùng hai mũi tên để chuyển kỳ và **Hôm nay** để quay về hiện tại. Tuần bắt đầu từ thứ Hai theo giờ Việt Nam.
- Lớp **LEC** có màu xanh, **Supply** có màu vàng cam. Chọn mã lớp để mở đúng lớp trong **Lớp & Buổi học**.
- Chọn **+ Google Calendar** trên một buổi, kiểm tra tài khoản và giờ dạy rồi lưu sự kiện. Để xuất nhiều buổi, chọn **Xuất lịch → Tải .ics** và nhập tệp vào Google Calendar. Số trên nút là số buổi có đủ thời gian để xuất.

Lịch xuất là bản sao tại thời điểm xuất. Nếu LMS đổi lịch, hãy sửa sự kiện đã lưu để tránh trùng. Hub không yêu cầu quyền quản lý Google Calendar.

<a id="tien-do"></a>
## Hồ sơ tiến độ học viên

1. Mở một buổi của lớp bạn phụ trách với vai trò **LEC**. Trong **Học viên**, chọn **Xem tiến độ** dưới tên học viên.
2. Xem lịch sử theo ngày, buổi vắng, nhận xét đã có và các câu trùng với buổi trước. Hồ sơ chỉ lấy dữ liệu điểm danh của học viên trong lớp đang chọn và bỏ qua buổi giáo viên khác dạy thay.
3. Nếu có nhận xét, kiểm tra trích đoạn đã lọc câu trùng và xóa thông tin riêng còn sót. Chọn **Gửi phần trên cho AI** khi muốn phân tích tiến bộ, điểm mạnh, nội dung cần cải thiện, bài tập gợi ý và dự thảo nhận xét cuối khóa.
4. Đối chiếu kết quả với bài làm thực tế. Hub không tự lưu bản phân tích lên LMS. Đóng cửa sổ để kết thúc lượt xem.

<a id="su-dung"></a>
## Thao tác nhanh trong v1.3.0

- Chọn một việc trên **Tổng quan** để đến lớp hoặc buổi tương ứng. Nút ở chân thanh bên giúp thu gọn menu.
- Khi nhập ghi chú hoặc tóm tắt, Hub lưu nháp sau 350 ms tạm dừng và khi rời ô nhập. Kiểm tra trạng thái lưu trước khi đóng Hub.
- **Duyệt & Lưu** hiển thị số nhận xét đã lưu. Khi lưu riêng thành công, Hub chuyển đến học viên tiếp theo chưa lưu nếu có.
- Trong **Báo bài Zalo**, mở **Nhận xét chung của lớp** để thêm ghi chú. Khi có bài tập, mở **Tùy chọn sao chép** để sao chép riêng bài tập hoặc toàn bộ tin nhắn.
- Các nhóm đã thiết lập trong **Cấu hình** được thu gọn. Chọn **Mở** để chỉnh sửa.

## Sau mỗi buổi dạy

1. Trong **Lớp & Buổi học**, chọn **Ưu tiên fill** để tìm lớp cần bổ sung nhận xét. Tìm theo mã lớp hoặc tên khóa học, chọn thẻ lớp rồi **Xem** ở buổi cần xử lý.
2. Trong **Học viên**, kiểm tra đúng lớp, buổi, danh sách học viên và nội dung bài học. Nhập ghi chú và mức đánh giá cho từng học viên.
3. Mở **Duyệt & Lưu**, kiểm tra nội dung và điểm Checkpoint nếu có. Bạn có thể lưu từng học viên hoặc chọn **Lưu tất cả lên LMS**.
4. Kiểm tra trạng thái lưu. Nếu cần báo bài cho phụ huynh, mở **Báo bài Zalo**, xem lại nội dung và sao chép sang Zalo PC để gửi.

**Nếu dùng AI**, vào **Cấu hình**, chọn Google Gemini, OpenAI, Groq, DeepSeek hoặc OpenRouter. Nhập API key của nhà cung cấp, chọn mô hình và nhấn **Kiểm tra kết nối AI**. Có thể tùy chỉnh tiêu chí, độ dài và cách trình bày nhận xét. Hãy đọc lại nội dung do AI soạn trước khi lưu.

### Công cụ theo khóa học

| Công cụ | Khi nào dùng | Thao tác |
| --- | --- | --- |
| Giáo trình | Khi chuẩn bị bài | Tra tài liệu theo khóa và buổi, mở liên kết hoặc tạo mã QR. |
| Teacher Point | Giáo viên chính lớp Robotics (ROB), buổi 4 và 8 | Kiểm tra buổi đến hạn hoặc còn thiếu, mở phiếu khảo sát và gửi. |
| Sản phẩm cuối khóa | Giáo viên chính lớp C4K từ buổi 10 | Chọn **Tạo Google Sheet (Buổi 10–13)**, sau đó dùng **Đồng bộ & Chấm** để theo dõi tiến độ. |

<a id="lop-hoc"></a>
## Vì sao danh sách lớp có thể khác LMS?

Hub đối chiếu tài khoản MindX với phân công của lớp, từng buổi và dữ liệu điểm danh giáo viên. Số lớp **Running** trên LMS có thể lớn hơn số lớp bạn cần xử lý trong Hub.

| Trường hợp | Quy tắc hiển thị |
| --- | --- |
| Giáo viên chính (LEC) | Hiển thị lớp đang học. Lớp vừa kết thúc được giữ tối đa 168 giờ kể từ khi kết thúc buổi cuối hoặc demo. |
| Dạy thay (Supply) | Mặc định chỉ hiện các buổi bạn được phân công dạy thay. Mỗi buổi tự ẩn sau 168 giờ từ lúc kết thúc, kể cả khi chưa nhận xét. |
| Có nhiều buổi Supply | Mỗi buổi có hạn riêng. Lớp tự ẩn khi hết buổi còn hiệu lực. |
| Chưa bắt đầu, quá hạn hoặc chưa xác định được vai trò | Không đưa vào danh sách làm việc. |

Ví dụ, bạn dạy thay buổi 7 đến **20:30 ngày 20/10**. Buổi này tự ẩn lúc **20:30 ngày 27/10**, dù lớp vẫn tiếp tục học. Nếu LMS thiếu giờ buổi học, Hub dùng mốc hoàn tất nhận xét khi có và vẫn áp dụng hạn của lớp.

Việc tự ẩn chỉ ảnh hưởng giao diện Hub. Dữ liệu trên LMS vẫn được giữ nguyên. Các lớp Supply không xuất hiện trong Teacher Point và Sản phẩm cuối khóa.

<a id="bao-cao"></a>
## Báo cáo nhận xét hằng tuần

Hub mặc định tổng hợp các buổi LEC và Supply còn hiệu lực cần xử lý vào **một email lúc 08:00 thứ Hai, giờ Việt Nam**. Thư được gửi tới email MindX đã xác minh của tài khoản LMS hiện tại. Danh sách trống thì bỏ qua kỳ đó.

- **Cấp quyền lần đầu** — Trong **Cấu hình → Tài khoản LMS MindX**, nhấn **Cấp quyền Gmail cho báo cáo tuần** nếu nút này xuất hiện. Tài khoản Google bạn cấp quyền là tài khoản gửi thư.
- **Kiểm tra mẫu thư** — Mở **Công cụ báo cáo nâng cao**. **Xem báo cáo** chỉ hiển thị bản xem trước. **Gửi thử báo cáo đến email MindX** gửi thư thật, kể cả khi không còn buổi nào cần xử lý.
- **Lịch gửi** — Bắt đầu từ thứ Hai kế tiếp. Nếu Chrome đóng, Hub kiểm tra bù kỳ gần nhất khi Chrome chạy lại. Gửi thử không thay đổi lịch tự động.
- **Chống gửi trùng** — Áp dụng theo tài khoản LMS trên từng hồ sơ Chrome. Khi chưa rõ Gmail đã nhận yêu cầu hay chưa, Hub không tự gửi lại trong kỳ đó. Hãy kiểm tra mục **Đã gửi** trong Gmail.

## Dữ liệu và quyền truy cập

Hub lưu cấu hình, bản nháp và bộ nhớ đệm trên trình duyệt. Bản nháp chưa lưu lên LMS được giữ lại. Bản nháp đã lưu được dọn sau 7 ngày kể từ lần cập nhật cuối.

Các tính năng trực tuyến kết nối trực tiếp tới dịch vụ tương ứng. Khi dùng AI, dữ liệu phục vụ soạn nhận xét được gửi tới nhà cung cấp bạn chọn. Google Sheets có thể chứa tên học viên. Email báo cáo chỉ tổng hợp lớp, buổi và tiến độ, không liệt kê tên học viên. Xem [chính sách quyền riêng tư](PRIVACY.md) trước khi cấp quyền.

## Xử lý sự cố

| Hiện tượng | Cách xử lý |
| --- | --- |
| Lớp hoặc buổi chưa cập nhật | Nhấn nút làm mới ở danh sách lớp hoặc **Tải lại buổi**. Khi mở Hub, dữ liệu dưới 5 phút có thể được dùng ngay, từ 5 đến dưới 30 phút được hiển thị trong lúc đồng bộ nền. |
| Phiên LMS hết hạn | Đăng nhập lại trong **Cấu hình** và kiểm tra email MindX đang dùng. |
| Hub báo tài khoản, lớp hoặc buổi đã thay đổi | Mở lại đúng lớp và buổi, đối chiếu học viên trước khi lưu tiếp. Hub chặn thao tác khi ngữ cảnh không khớp. |
| Không nhận được báo cáo | Kiểm tra quyền Gmail, phiên LMS, email nhận và các buổi còn thiếu. Dùng **Xem báo cáo** để kiểm tra mà không gửi thư. |
| Gmail báo `403 SERVICE_DISABLED` | Người quản lý dự án Google Cloud cần bật Gmail API trong dự án chứa OAuth client của tiện ích. |
| Tin nhắn Zalo mất định dạng | Thử dán vào ứng dụng Zalo PC trên Windows. |

<a id="kiem-thu"></a>
## Dành cho người phát triển

### Cấu trúc mã nguồn

| Vị trí | Trách nhiệm |
| --- | --- |
| [extension/background.js](extension/background.js) | Service worker điều phối yêu cầu từ giao diện và các tab LMS. |
| [extension/lmsApiClient.js](extension/lmsApiClient.js), [extension/lmsQueries.js](extension/lmsQueries.js) | Phiên LMS, truy vấn GraphQL, phân công và kiểm tra ngữ cảnh khi đọc hoặc ghi. |
| [js/services/apiBridge.js](js/services/apiBridge.js), [js/services/classVisibility.js](js/services/classVisibility.js) | Giao tiếp với background, cache theo tài khoản và lớp, quy tắc hiển thị. |
| [extension/weeklyReport.js](extension/weeklyReport.js), [extension/reportTemplate.js](extension/reportTemplate.js) | Lịch báo cáo, Gmail API và hai mẫu email HTML. |
| [dashboard.js](js/tabs/dashboard.js), [calendar.js](js/tabs/calendar.js) | Tổng hợp công việc, hiển thị và xuất lịch. |
| [progress.js](js/tabs/progress.js) | Lịch sử từng học viên, lọc nội dung trùng và chuẩn bị trích đoạn cho AI. |
| [js/tabs/](js/tabs/) | Giao diện và thao tác của từng chức năng. |
| [src/tests/](src/tests/) | Kiểm thử tự động và đo hiệu năng bằng dữ liệu giả lập. |

Khi triển khai bản riêng, kiểm tra ID tiện ích khớp OAuth client Chrome trong [manifest.json](manifest.json). Cấu hình Gmail API và Google Sheets theo các chức năng sử dụng. Hai phạm vi OAuth đang khai báo là `gmail.send` và `drive.file`. Tài khoản thử nghiệm cần được phép truy cập ứng dụng Google.

### Chạy kiểm thử

Chạy từ **thư mục gốc của kho mã**, nơi có `manifest.json`. Các lệnh dưới đây đã được kiểm tra với Node.js 24.

```powershell
node src/tests/run_tests.js
node --test src/tests/*.test.mjs
node src/tests/perf.mjs
```

Hai lệnh đầu kiểm tra chức năng và các tình huống hồi quy. Lệnh cuối mô phỏng việc mở lớp A trong lúc tải lịch 9 lớp nền. Hai giá trị `selected` và `after` phải cùng là `A`. Thời gian và dung lượng JSON trong phép đo chỉ dùng để so sánh các bản chạy cùng điều kiện.

---

Phát triển bởi **Nguyễn Anh Tuấn**.
