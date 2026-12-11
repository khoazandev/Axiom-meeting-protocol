# Thiết kế: Biểu đồ cho Jira Space Summary và Admin Overview

## Understanding Summary

- **Xây gì:** Thêm biểu đồ (Recharts) vào Jira Space Summary (`SpaceSummaryView`) và Admin Overview (`OverviewPulseTab`).
- **Vì sao:** Hiện chỉ có thanh tiến độ CSS thủ công, khó nhìn xu hướng và phân bố số liệu.
- **Cho ai:** Owner/Admin (Overview), thành viên và quản lý của Space (Summary).
- **Biểu đồ:**
  - Space Summary: donut trạng thái, bar ưu tiên, bar loại công việc, bar workload theo thành viên, burndown, line throughput (tạo và hoàn thành theo ngày).
  - Admin Overview: cuộc họp theo tuần (stacked theo trạng thái), task hoàn thành theo tuần.
- **Backend:** thêm `Issue.completed_at` và hai endpoint thống kê.
- **Non-goals:** Manager, Member, `/dashboard`, `/tasks`, `/knowledge`; bảng `issue_status_history`; cumulative flow; export; bộ lọc thời gian tùy biến.

## Assumptions

1. Endpoint trả dữ liệu đã gom theo ngày (tối đa 30 ngày), phản hồi dưới 500 ms với vài nghìn issue. Recharts tải động.
2. Dùng đúng cơ chế phân quyền Space và Organization hiện có.
3. Hỗ trợ theme sáng và tối, có skeleton, trạng thái rỗng, lỗi, chiều cao khung cố định (chống layout shift).
4. Khoảng thời gian xu hướng cố định 30 ngày (Space) và 8 tuần (Overview).
5. Số liệu cũ được ước lượng, có chú thích trên biểu đồ xu hướng.
6. Burndown tính theo **số issue**, không theo story points.

## Decision Log

| #   | Quyết định                                                                | Phương án đã xem xét                                            | Lý do                                                            |
| --- | ------------------------------------------------------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------- |
| 1   | Phạm vi: Space Summary và Admin Overview                                  | Thêm Manager/Member; tất cả trang                               | Hai nơi nhiều số liệu nhất, làm đúng trước rồi mở rộng           |
| 2   | Có biểu đồ xu hướng theo thời gian                                        | Chỉ dùng dữ liệu hiện có                                        | Người dùng cần burndown và throughput                            |
| 3   | Thêm cột `Issue.completed_at` (migration lấy `updated_at` cho dữ liệu cũ) | Bảng `issue_status_history`; chỉ dùng `created_at`/`updated_at` | Đơn giản, đủ cho burndown và throughput; sai số chỉ ở dữ liệu cũ |
| 4   | Thư viện Recharts                                                         | Tự vẽ SVG; Chart.js                                             | Dựa trên React/SVG, dễ theo theme, có sẵn tooltip và responsive  |
| 5   | Một endpoint thống kê cho mỗi nguồn                                       | Mỗi biểu đồ một endpoint; frontend tự tính                      | Ít request, tính toán gom ở DB, số liệu nhất quán                |
| 6   | Mọi thay đổi trạng thái qua helper `apply_status_change`                  | Gán `completed_at` rải rác                                      | Không bỏ sót luồng nào                                           |
| 7   | Burndown theo số issue                                                    | Theo story points                                               | Không phải issue nào cũng có points                              |

## Thiết kế

### Backend

- `Issue.completed_at` (`DateTime`, nullable, index). Migration một lần: các issue đang DONE nhận `completed_at = updated_at`.
- Helper `apply_status_change(issue, new_status)`: vào DONE thì gán `now` nếu đang rỗng; rời DONE thì xóa. Mọi luồng đổi trạng thái (cập nhật issue, board drag-drop, bulk update, seeder, trích xuất task từ cuộc họp) đều dùng helper này.
- `GET /jira/projects/{id}/analytics?days=30` trả về `throughput` (tạo và hoàn thành theo ngày), `burndown` (còn mở và đường lý tưởng theo ngày), `workload` (mở và đã xong theo thành viên).
- `GET /analytics/overview-trends?weeks=8` trả về cuộc họp theo tuần (theo trạng thái) và task hoàn thành theo tuần của tổ chức.
- Phân quyền dùng dependency hiện có và lọc theo `organization_id`. Truy vấn gom nhóm ở DB.

### Frontend

- Thêm `recharts`; các biểu đồ nằm trong `components/charts/` và tải bằng `next/dynamic` (`ssr: false`).
- Component dùng chung: `ChartCard` (khung, skeleton, rỗng, lỗi, nút thử lại), `DonutChart`, `BarListChart`, `TrendChart`. Màu lấy từ biến CSS của theme; có `aria-label` và tooltip.
- Space Summary: lưới biểu đồ dưới khối "Luồng Trạng Thái". Donut trạng thái, bar ưu tiên và loại công việc tính từ issue đã có; workload, throughput, burndown lấy từ hook `useSpaceAnalytics`.
- Admin Overview: hai biểu đồ từ `overview-trends`.
- Mỗi biểu đồ lỗi độc lập; số liệu ước lượng có chú thích nhỏ.

### Kiểm thử và rủi ro

- Backend (pytest, chạy trong CI): helper gán và xóa `completed_at`; endpoint trả đúng trên dữ liệu mẫu có ngày cố định; phân quyền và tham số `days`.
- Frontend: `tsc`, ESLint, Prettier; kiểm tra tay loading, rỗng, lỗi, sáng/tối.
- Rủi ro: bỏ sót luồng đổi trạng thái (tìm mọi chỗ gán `.status`), số liệu cũ ước lượng, bundle tăng (giảm bằng tải động).
