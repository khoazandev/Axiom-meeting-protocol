# Thiết kế: Gộp Lịch họp thành Action trong tab Cuộc họp

- **Ngày**: 2026-12-09
- **Phạm vi**: Manager (`/manager`) & Member (`/member`) workspaces

## 1. Tóm tắt yêu cầu (Understanding Summary)

- Gộp tab **Lịch** độc lập thành bộ chuyển đổi chế độ xem dạng segmented (`Danh sách | Lịch`) đặt trực tiếp trên thanh `actions` của `TabPageHeader` trong tab **Cuộc họp**.
- Gỡ bỏ tab **Lịch** khỏi thanh menu ngang và thanh dock bên trái trên cả trang **Manager** và **Member**, đánh số lại phím tắt `⌘1..⌘N` liền mạch.
- Khi ở chế độ `Lịch`, hiển thị trực tiếp lưới lịch sẵn có (Manager: Lịch tháng 42 ô; Member: Lưới tuần 7 ngày), bỏ nút `Danh sách` bị lặp bên trong và không lồng khung `TabPageHeader` thứ hai.
- Giữ tương thích ngược cho các đường dẫn `/calendar`, `/manager?tab=calendar`, `/member?tab=calendar` (tự mở tab `Cuộc họp` ở chế độ `Lịch`).
- **Non-goals**: Không sửa API backend, không gộp thêm chế độ Lịch tháng/tuần chéo giữa Manager và Member, không đụng vào Jira Space Calendar.

## 2. Yêu cầu phi chức năng & Giả định (NFRs & Assumptions)

- **Hiệu năng**: Dùng chung 1 mảng `meetings` từ `*MeetingsTab`, truyền xuống `*CalendarTab` qua `externalMeetings` để tránh gọi API trùng lặp và bỏ polling kép.
- **Ổn định giao diện (Anti-CLS)**: Bộ chuyển `Danh sách | Lịch` dùng chuẩn `TAB_SEGMENT_WRAP` (`h-9`), cố định chiều rộng để không nhảy layout khi đổi chế độ.
- **Bảo mật & Phân quyền**: Giữ nguyên bộ lọc `department_id` và quy tắc ẩn cuộc họp cấp cao (`isHighLevelMeeting`) trên Member.
- **Đồng bộ dữ liệu**: Tạo cuộc họp mới trong tab `Cuộc họp` cập nhật ngay cả chế độ `Danh sách` và `Lịch`.

## 3. Nhật ký quyết định (Decision Log)

| Quyết định                                              | Phương án đã cân nhắc                              | Lý do chọn                                                        |
| ------------------------------------------------------- | -------------------------------------------------- | ----------------------------------------------------------------- |
| Áp dụng cho cả Manager & Member                         | Chỉ làm trên Manager                               | Đồng bộ trải nghiệm người dùng giữa các vai trò                   |
| Segmented `Danh sách \| Lịch` ngay trên `TabPageHeader` | Modal/Drawer hoặc nút chuyển trang kèm nút Back    | Trực quan, không che màn hình, khớp thiết kế `TabPageHeader`      |
| Nhúng `*CalendarTab` (`embedded` + `externalMeetings`)  | Gộp code vào `*MeetingsTab` hoặc tạo `MeetingsHub` | Giữ cấu trúc file gọn, tránh >2.000 dòng, 0 API thừa, rủi ro thấp |

## 4. Thiết kế chi tiết (Final Design)

### 4.1. Điều hướng & Phím tắt

- **Manager** (`ManagerCurlyBracketSidebar.tsx`, `manager/page.tsx`):
  - `ManagerNavKey`: `'meetings' | 'kanban' | 'team' | 'archives' | 'recruitment'` (`⌘1`..`⌘5`).
  - Hỗ trợ query `?tab=calendar` hoặc `?view=calendar` → kích hoạt `activeTab = 'meetings'` + `meetingsInitialView = 'calendar'`.
- **Member** (`MemberCurlyBracketSidebar.tsx`, `member/page.tsx`):
  - `MemberSectionKey`: `'meetings' | 'jira' | 'knowledge' | 'settings'` (`⌘1`..`⌘4`).
  - Hỗ trợ query `?tab=calendar` hoặc `?view=calendar` → kích hoạt `activeSection = 'meetings'` + `meetingsInitialView = 'calendar'`.
- **Redirect** (`src/frontend/src/app/(dashboard)/calendar/page.tsx`):
  - Chuyển hướng `/calendar` → `/manager?tab=meetings&view=calendar` hoặc `/member?tab=meetings&view=calendar`.

### 4.2. Kiến trúc Component & Action Bar

- **`ManagerMeetingsTab` & `MemberMeetingsTab`**:
  - Nhận prop `initialViewMode?: 'list' | 'calendar'`.
  - Quản lý state `viewMode` (`'list' | 'calendar'`).
  - Thêm cụm `TAB_SEGMENT_WRAP` (`Danh sách | Lịch`) trên thanh `actions` của `TabPageHeader`.
  - Khi `viewMode === 'list'`: hiển thị `bottomBar` lọc trạng thái + danh sách thẻ cuộc họp như hiện tại.
  - Khi `viewMode === 'calendar'`: hiển thị `ManagerCalendarTab` / `MemberCalendarTab` với `embedded={true}` và `externalMeetings={meetings}`.
- **`ManagerCalendarTab` & `MemberCalendarTab`**:
  - Nhận thêm `embedded?: boolean`, `externalMeetings?: Meeting[]`, `externalLoading?: boolean`.
  - Khi `embedded === true`: ẩn `<TabPageHeader />`, luôn dùng lưới lịch (`grid`), đặt cụm điều hướng tháng/tuần chuẩn `h-9` ngay đầu khung lịch, và không chạy `setInterval` gọi API riêng khi có `externalMeetings`.

### 4.3. Kế hoạch xác minh

1. `npx tsc --noEmit` tại `src/frontend` đạt 0 lỗi.
2. Rebuild Docker frontend (`docker compose up -d --build frontend`).
3. Kiểm tra thực tế: chuyển `Danh sách | Lịch` trên Manager & Member, test redirect `/calendar`, kiểm tra theme đồng bộ và tạo cuộc họp mới hiện ngay trên lịch.
