# Design: User Flow Demos (3 Videos), Member Dual-Schedule UI & Task–Transcript Linkage

## 1. Understanding Summary

- **Mục tiêu**: Nâng cấp 2 tính năng thực tế trên Frontend/Backend và quay **3 video demo MP4 (Light Mode, `1280×720`)** thể hiện trọn vẹn luồng **User (`MEMBER`)** với dữ liệu nối tiếp xuyên suốt cả 3 clip, sau đó gắn vào `README.md`:
  1. `user-01-meeting-lifecycle.mp4`: Tạo cuộc họp, nhập thông tin & Agenda, vào phòng LiveKit, mời user thứ 2, 2 user trò chuyện (2 browser context + đẩy hội thoại qua API transcript & subtitle real-time), kết thúc cuộc họp (`EndMeetingModal`), tóm tắt AI & trích xuất công việc, chỉnh sửa người phụ trách + deadline và đẩy lên MiniJira.
  2. `user-02-jira-schedules.mp4`: Xem MiniJira Kanban (`/member?tab=jira`), xem **Timeline Công Việc MiniJira** (`/member?tab=timeline`) và xem **Lịch Cuộc Họp** (`/member?tab=calendar`) tách biệt rõ ràng.
  3. `user-03-knowledge-linkage.mp4`: Xem lịch sử cuộc họp trong Kho Tài Liệu & AI (`/member?tab=knowledge`), mở `MeetingDetailsModal`, xem danh sách Task trích xuất kèm `evidence_quote` và bấm nhảy sang tab **Bản ghi (Transcript)** với highlight đúng câu thoại nguồn.
- **Explicit Non-goals**: Không sửa luồng Admin/Recruitment; không dùng audio microphone thật cho Whisper; không lưu cứng API key vào mã nguồn hay Git.

## 2. Assumptions (Non-Functional Requirements)

- **Giao diện & Định dạng**: Light Mode (`colorScheme: 'light'`, `axiom_theme = light`), `1280×720`, MP4 H.264 (`yuv420p`, `-crf 26`, `-movflags +faststart`).
- **Thời lượng**: Video 1 ~25–35s; Video 2 & 3 ~15–22s/clip.
- **LLM Provider tạm thời**: Hỗ trợ `OPENAI_API_KEY` qua biến môi trường runtime (`gpt-4o-mini`) cho tóm tắt & trích xuất công việc khi test/quay demo; giữ nguyên Ollama mặc định khi không có key.
- **Docker Rebuild**: Bắt buộc chạy `docker compose up -d --build frontend` sau khi sửa code trong `src/frontend` theo quy tắc `AGENTS.md`.
- **UI Stability**: Các nút lọc/tab sử dụng kích thước cố định (`shrink-0`, `truncate`) tránh CLS.

## 3. Decision Log

| Quyết định                                                                                                               | Phương án đã cân nhắc                                              | Lý do chọn                                                                                                                        |
| :----------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------- |
| Dùng 2 browser context Playwright (Host + Guest) + đẩy kịch bản hội thoại qua API `/transcripts` & `/agent-subtitle`     | Phát file audio giả lập cho Whisper; chỉ quay 1 context            | Hiển thị thật 2 người tham gia LiveKit cùng phụ đề & script real-time chính xác, ổn định.                                         |
| Tách riêng 2 mục trên Sidebar của Member: **Lịch Cuộc Họp (`calendar`)** và **Timeline Công Việc MiniJira (`timeline`)** | Gộp chung vào 1 lịch; chỉ thêm 2 tab con trong `MemberCalendarTab` | Người dùng muốn quản lý lịch họp và timeline công việc MiniJira riêng biệt, đồng bộ trực tiếp với bố cục Sidebar của Manager.     |
| Hiển thị Task trích xuất + `evidence_quote` kèm nút nhảy & highlight câu thoại nguồn trong `MeetingDetailsModal`         | Để riêng tab Tóm tắt và Bản ghi không liên kết                     | Minh họa trực quan khả năng truy xuất nguồn gốc (provenance) từ Action Item về đúng câu thoại trong cuộc họp.                     |
| Nối tiếp dữ liệu xuyên suốt 3 video từ cùng 1 cuộc họp vừa tạo                                                           | Quay 3 video độc lập trên dữ liệu seed sẵn                         | Tạo câu chuyện nhất quán: tạo họp & chốt task ở Video 1 → xuất hiện trên Jira & Timeline ở Video 2 → truy ngược script ở Video 3. |
| Hỗ trợ OpenAI API qua `OPENAI_API_KEY` runtime env thay tạm Ollama                                                       | Chạy Ollama local; mock API response                               | Phản hồi nhanh, chất lượng trích xuất task & summary tiếng Việt cao, không commit secret vào repo.                                |

## 4. Final Design

### 4.1. Nâng cấp Frontend (`src/frontend`)

- **Sidebar & Routing (`/member`)**: Thêm mục `timeline` (**Timeline Công Việc MiniJira**) vào `MemberCurlyBracketSidebar.tsx`, `MemberSidebar.tsx`, và `src/frontend/src/app/member/page.tsx`; cập nhật nhãn `calendar` thành **Lịch Cuộc Họp**.
- **`MemberTimelineTab.tsx`**: Lấy danh sách project & issues từ `jiraApi`, hiển thị timeline Gantt theo tuần/tháng với `due_date`, màu trạng thái (`TODO`/`IN_PROGRESS`/`IN_REVIEW`/`DONE`), cảnh báo hạn và bộ lọc cố định kích thước (`Của tôi` / `Tất cả`).
- **`MeetingDetailsModal.tsx`**: Tải `GET /api/v1/meetings/{meetingId}/follow-up-tasks`, hiển thị card Action Items có `evidence_quote` và nút **"Xem câu thoại nguồn"** → chuyển sang tab `transcript`, `scrollIntoView` + highlight đúng `transcript_segment_id` / câu trích dẫn.

### 4.2. Nâng cấp Backend (`src/backend`)

- Trong `meeting_end_service.py` và `task_extractor.py` (cũng như `decision_extractor.py` nếu gọi khi kết thúc họp): bổ sung helper gọi OpenAI Chat Completions (`gpt-4o-mini`) khi `settings.openai_api_key` có giá trị; fallback nguyên vẹn về Ollama khi không cấu hình `OPENAI_API_KEY`.
- Truyền `OPENAI_API_KEY` vào container `backend` chỉ qua runtime env cục bộ (không ghi vào Git).

### 4.3. Pipeline quay 3 Video (`scripts/record-user-demos.mjs`) & Kiểm chứng

- Quay nối tiếp 3 clip `user-01-meeting-lifecycle.mp4`, `user-02-jira-schedules.mp4`, `user-03-knowledge-linkage.mp4` vào `docs/demos/` ở Light Mode.
- Gắn 3 clip vào `README.md` dưới mục **User Flow Demos**.
- Kiểm chứng: `pytest` backend 100% pass, `docker compose up -d --build frontend`, `ffprobe` xác nhận 3 file MP4 H.264 `1280×720`, `prettier@3.9.6 --check` pass, `git status` sạch không lộ secret.
