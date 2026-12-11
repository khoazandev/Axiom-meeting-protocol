# Design: Playwright Feature Demo Clips & README Integration

## 1. Understanding Summary

- **Mục tiêu**: Xây dựng bộ kịch bản Playwright tự động thao tác demo dự án Axiom trên môi trường Docker local (`http://localhost:3001`), quay thành từng clip MP4 ngắn theo từng tính năng, lưu vào `docs/demos/` và nhúng vào `README.md`.
- **Phạm vi tính năng (6 clip ngắn)**:
  1. `01-landing-auth.mp4`: Landing Page & Auth (`/`, `/login`)
  2. `02-dashboard-calendar.mp4`: Dashboard & Calendar (`/dashboard`, `/calendar`)
  3. `03-meeting-agenda-gate.mp4`: Core Meeting & Agenda Gate (`/meetings/create`, `/meetings/[id]` với LiveKit)
  4. `04-tasks-jira.mp4`: Tasks & Jira Kanban (`/tasks`, `/jira`)
  5. `05-knowledge-ai.mp4`: Knowledge Base & AI Summary (`/knowledge`)
  6. `06-recruitment-candidate.mp4`: Recruitment & Candidate Flow (`/recruitment`, `/careers`, `/candidate`)
- **Dữ liệu & Xác thực**: Tự động tạo/seed tài khoản và dữ liệu demo sạch qua API Backend (`http://localhost:8001`) trước khi quay để giao diện đầy đủ, chạy mượt trên backend thật.
- **Đối tượng sử dụng**: Người xem GitHub repository (`README.md`) muốn nắm nhanh các tính năng chính của Axiom qua video ngắn trực quan.
- **Explicit Non-goals**: Không dùng làm CI E2E regression tests; không quay 1 video dài toàn bộ hệ thống; không dùng tài khoản/dữ liệu thật.

## 2. Assumptions (Non-Functional Requirements)

- **Thời lượng & Độ phân giải**: 10–25 giây/clip, 1280×720, tốc độ thao tác tự nhiên.
- **Định dạng & Dung lượng**: Playwright quay `.webm`, `ffmpeg` chuyển sang `.mp4` (H.264, `yuv420p`, `-an`, `-movflags +faststart`), mục tiêu < 5 MB/clip.
- **Lưu trữ**: `docs/demos/*.mp4`, gắn vào `README.md` bằng đường dẫn tương đối.
- **Bảo mật**: Chỉ dùng tài khoản và dữ liệu giả lập (synthetic demo data).
- **WebRTC / LiveKit**: Dùng Chromium flags `--use-fake-ui-for-media-stream` và `--use-fake-device-for-media-stream`.
- **Bảo trì**: Lưu script tại `scripts/record-demos.mjs` để tái sử dụng khi UI thay đổi.

## 3. Decision Log

| Quyết định                                                                | Phương án đã cân nhắc                                | Lý do chọn                                                                                                                                   |
| :------------------------------------------------------------------------ | :--------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------- |
| Lưu clip dạng `.mp4` trong thư mục `docs/demos/` và nhúng vào `README.md` | GIF/WebP inline; MP4 upload ngoài (Drive/Release)    | Người dùng chọn MP4 lưu trực tiếp trong thư mục repo và nhúng link vào `README.md`; MP4 nhẹ và sắc nét hơn GIF.                              |
| Quay toàn bộ 6 nhóm tính năng chính + luồng Tuyển dụng/Ứng viên           | Chỉ quay luồng Meeting cốt lõi; chỉ quay luồng chính | Người dùng muốn demo đầy đủ cả 2 nhóm tính năng chính và tuyển dụng.                                                                         |
| Tự động seed dữ liệu & đăng nhập qua API Backend (`localhost:8001`)       | Dùng tài khoản có sẵn thủ công; mock data            | Đảm bảo mỗi lần quay lại đều có dữ liệu sạch, nhất quán và phản ánh đúng backend thật.                                                       |
| Script Node.js Playwright độc lập (`scripts/record-demos.mjs`) + `ffmpeg` | `@playwright/test` runner; Python Playwright         | Gọn nhẹ, không cần config test runner hay xử lý `test-results/`, dễ hỗ trợ `--only=<scene>`, tận dụng Playwright `1.65.2` & `ffmpeg` sẵn có. |

## 4. Final Design

### 4.1. Kiến trúc & Luồng dữ liệu

1. **Demo Seeder (`seedDemoData`)**: Gọi API `http://localhost:8001/api/v1/...` (idempotent) để đảm bảo có tài khoản demo, cuộc họp, task/Jira, tài liệu knowledge và tin tuyển dụng mẫu.
2. **Auth State Generator**: Đăng nhập 1 lần ở context ẩn để lấy `storageState` (token/cookies), tái sử dụng cho các scene sau đăng nhập.
3. **Scene Recorder & Transcoder**: Mỗi scene chạy trong `BrowserContext` riêng (`1280×720`, `recordVideo`), đóng context để flush `.webm`, dùng `ffmpeg` chuyển sang `docs/demos/<clip>.mp4` và dọn file tạm.

### 4.2. Kịch bản 6 Clip

1. `01-landing-auth.mp4` (~15s): `/` -> scroll Hero/Features -> `/login` -> vào `/dashboard`.
2. `02-dashboard-calendar.mp4` (~12s): `/dashboard` -> `/calendar` -> xem chi tiết sự kiện.
3. `03-meeting-agenda-gate.mp4` (~22s): `/meetings/create` -> test Agenda Gate (< 20 ký tự bị chặn) -> nhập >= 20 ký tự -> tạo họp -> vào phòng LiveKit `/meetings/[id]`.
4. `04-tasks-jira.mp4` (~15s): `/tasks` -> lọc/đổi trạng thái -> `/jira` Kanban.
5. `05-knowledge-ai.mp4` (~12s): `/knowledge` -> tìm kiếm & mở tóm tắt AI.
6. `06-recruitment-candidate.mp4` (~18s): `/recruitment` -> `/careers` -> `/candidate/dashboard`.

### 4.3. Xử lý lỗi & Kiểm chứng

- Chờ `networkidle` / `waitForSelector` thay vì sleep cứng.
- Bọc `try/catch/finally` từng scene để luôn đóng context và flush video.
- Kiểm chứng sau khi quay: tồn tại đủ 6 file `.mp4`, dung lượng < 5 MB/clip, `ffprobe` xác nhận H.264 1280×720, và chạy `prettier --check` trên `README.md` và file docs.
