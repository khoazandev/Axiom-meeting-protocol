# Thiết kế Chuẩn hóa Co giãn Toàn Trang (Fluid & Responsive) + Compact UI

**Ngày tạo**: 2026-12-09  
**Trạng thái**: Đã phê duyệt thiết kế (Approved)  
**Phạm vi**: Toàn bộ Frontend (`src/frontend`) — triển khai theo 4 đợt (Nền tảng → Workspaces → Phòng họp → Public/Auth/Candidate/Docs)

---

## 1. Tổng kết Hiểu yêu cầu (Understanding Summary)

- **Mục tiêu kép**:
  1. **Co giãn hai chiều (Responsive & Fluid Scaling)** mượt trên mọi kích thước cửa sổ và mức thu phóng trình duyệt (`50%–200%`, từ mobile `360px` đến màn hình rộng `2K/4K`).
  2. **Mật độ gọn mặc định (Compact UI)**: Thu nhỏ kích thước/padding thẻ, giảm khoảng trống thừa ở header/toolbar và tự động tăng số cột hiển thị (`auto-fill / minmax`) để người dùng nhìn thấy nhiều thẻ/nội dung hơn trên cùng một khung hình mà vẫn dễ đọc.
- **Mở rộng theo ngữ cảnh**: Các trang dữ liệu nhiều cột (Workspaces, Kanban, Lịch, Bảng, Phòng họp) mở rộng linh hoạt theo chiều rộng màn hình (`1800px` hoặc `100%` kèm padding `clamp()`), còn trang đọc/biểu mẫu (Login, Register, Docs, Settings) giữ độ rộng đọc tối ưu (`68rem`).
- **Thu hẹp thông minh (Hybrid)**: Thẻ, thanh công cụ, bộ lọc, form và lưới tự co & xếp tầng gọn không tràn ngang; các khối nhiều cột đặc thù (bảng rộng, lịch 7 ngày, sơ đồ cây) cuộn ngang mượt **cục bộ trong khung riêng**; mọi Modal tự khóa trong `100vw` và `90dvh`.
- **Ràng buộc**:
  - Tuân thủ quy tắc chống nhảy layout (CLS) trong `AGENTS.md`: các dropdown/select trigger giữ bề rộng ổn định trên `sm+` (`w-full sm:w-... max-w-full`) để không bị phình to/co nhỏ khi đổi lựa chọn, đồng thời không tràn màn hình hẹp.
  - Đồng bộ hoàn toàn với **Theme Factory** (10 presets × Light/Dark).
- **Explicit Non-Goals**:
  - Không thay đổi API backend, logic nghiệp vụ hoặc RBAC.
  - Không thêm nút chuyển chế độ mật độ (mặc định Compact UI gọn sạch — YAGNI).
  - Không phát triển app mobile native.

---

## 2. Yêu cầu Phi chức năng & Giả định (NFRs & Assumptions)

- **Hiệu năng _(giả định)_**: Sử dụng 100% CSS hiện đại (`clamp()`, CSS Grid `auto-fill/minmax`, `dvh`, `overflow-x: clip`, Tailwind responsive utilities), không dùng `window.resize` JS listener gây layout thrashing.
- **Độ tin cậy giao diện _(giả định)_**: `document.documentElement.scrollWidth <= window.innerWidth` trên dải `375px → 2560px` và zoom `67% → 200%`; các phần tử nổi (`CurlyBracketSidebar`, `ThemeFactorySwitcher`, Toast) không che khuất nút bấm/ô nhập liệu chính.
- **Khả năng bảo trì _(giả định)_**: Tập trung hóa token container, mật độ thẻ gọn và lưới tự co giãn tại `src/frontend/src/app/globals.css` và `src/frontend/src/components/ui/TabPageHeader.tsx`.
- **Tương thích trình duyệt _(giả định)_**: Các trình duyệt hiện đại hỗ trợ `clamp()`, `dvh`, `overflow-x: clip` (Chrome, Edge, Firefox, Safari).

---

## 3. Nhật ký Quyết định (Decision Log)

| #   | Quyết định                                                                  | Phương án đã cân nhắc                            | Lý do chọn                                                                              |
| --- | --------------------------------------------------------------------------- | ------------------------------------------------ | --------------------------------------------------------------------------------------- |
| D1  | Co giãn hai chiều (Fluid mở rộng + Responsive thu hẹp)                      | Chỉ fix thu hẹp / Chỉ mở rộng màn lớn            | Đáp ứng cả nhu cầu xem nhiều hơn khi zoom out lẫn không vỡ layout khi zoom in           |
| D2  | Kiến trúc Tokenized Fluid Shells + CSS Auto-Fit Grids                       | Root `font-size: clamp()` / `@container` toàn bộ | Giữ nguyên zoom gốc trình duyệt (WCAG 1.4.4), không over-engineer, dễ bảo trì tập trung |
| D3  | Trần nội dung theo ngữ cảnh (`1800px` / `100%` / `68rem`)                   | Full-bleed `100%` mọi trang / Trần cứng `1440px` | Tối ưu không gian cho bảng/Kanban/lịch mà vẫn đảm bảo trải nghiệm đọc cho form/docs     |
| D4  | Mật độ gọn mặc định (Compact UI, thẻ `p-3`, `minmax 260px`)                 | Siêu gọn Dense / Có nút chuyển mật độ            | Tăng lượng thông tin nhìn thấy ngay mặc định mà vẫn dễ đọc, tránh thêm nút thừa         |
| D5  | Xử lý khối nhiều cột kiểu Hybrid (`overflow-x-auto` cục bộ + Modal `90dvh`) | Card Stack toàn bộ / Cuộn ngang cấp trang        | Giữ đúng bố cục Lịch 7 ngày & Bảng dữ liệu nhưng tuyệt đối không làm vỡ/tràn trang      |

---

## 4. Thiết kế Chi tiết (Final Design)

### 4.1. Đợt 1 — Nền tảng Co giãn & Compact Tokens (`globals.css`, `layout.tsx`, `TabPageHeader.tsx`)

- **Chống tràn ngang cấp trang**:
  - Đặt `overflow-x: clip;` trên `html, body` (bảo toàn `position: sticky`).
  - Giữ `html { font-size: 16px; }` để trình duyệt zoom chuẩn xác.
- **3 lớp Shell chuẩn trong `globals.css`**:
  - `.axiom-shell-fluid`: `width: 100%; max-width: 1800px; margin-inline: auto; padding-inline: clamp(0.75rem, 2vw, 2rem);`
  - `.axiom-shell-full`: `width: 100%; padding-inline: clamp(0.5rem, 1vw, 1.25rem);`
  - `.axiom-shell-reading`: `width: 100%; max-width: 68rem; margin-inline: auto; padding-inline: clamp(0.75rem, 2vw, 1.5rem);`
- **Compact Grids & Cards**:
  - `.axiom-grid-cards`: `display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr)); gap: 0.75rem;`
  - `.axiom-grid-kpi`: `display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 190px), 1fr)); gap: 0.75rem;`
  - `.axiom-card-compact`: padding `0.75rem` (`p-3`), bo góc `0.75rem` (`rounded-xl`).
  - `.axiom-scroll-x`: `width: 100%; overflow-x: auto; -webkit-overflow-scrolling: touch;`
- **Compact `TabPageHeader.tsx`**:
  - Khung header thu gọn: `px-3.5 sm:px-4 py-2.5 sm:py-3`, tiêu đề `text-sm sm:text-base`.
  - Chuẩn hóa chiều cao nút action/input/select/segment xuống `h-8` (`32px`) gọn gàng hơn.
  - `actions` dùng `flex flex-wrap items-center gap-1.5 min-w-0 max-w-full`; các dropdown trigger đặt `w-full sm:w-... max-w-full`.

### 4.2. Đợt 2 — Workspaces (`/admin`, `/manager`, `/member`) & Core Tabs

- **Page Shells (`admin/page.tsx`, `manager/page.tsx`, `member/page.tsx`)**:
  - Chuyển toàn bộ `max-w-7xl` sang `.axiom-shell-fluid`; thu gọn padding dọc `<main>` từ `py-7` xuống `py-4 sm:py-5`.
  - Ẩn `CurlyBracketSidebar` nổi bên trái ở `< lg` (`hidden lg:block`) để không cản tầm nhìn khi thu nhỏ cửa sổ/zoom in (vì thanh tab trên header đã đáp ứng cuộn ngang).
- **Compact Card Views**:
  - Chuyển danh sách thẻ tại `ManagerMeetingsTab`, `MemberMeetingsTab`, `ManagerTeamTab`, `MeetingArchiveRepository`, `RecruitmentTab`, `ManagerRecruitmentTab`, `Admin` KPI/Org/Member cards sang `.axiom-grid-cards` / `.axiom-grid-kpi` với thẻ gọn (`p-3`, khoảng cách `space-y-1.5`, chữ gọn + `min-w-0 truncate` + `title`).
- **Kanban Board & Space Hub (`SpaceWorkspaceHub.tsx`, `SpaceSummaryAndBoardViews.tsx`, `SpaceListAndBacklogViews.tsx`)**:
  - Cột Kanban dùng `grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3`, cột tự co giãn chiều cao theo viewport (`max-h-[calc(100dvh-280px)] min-h-[280px]`).
  - Thẻ task thu gọn (`p-2.5 space-y-1.5`), thẻ `+` cuối cột cao gọn `min-h-[64px]`.
  - Thanh sub-tab 7 mục bọc `overflow-x-auto max-w-full` để không bao giờ tràn header khi thu hẹp.
- **Lịch 7 ngày, Bảng rộng, Sơ đồ tổ chức**:
  - Bọc lưới 7 cột tại `ManagerCalendarTab`, `DepartmentCalendarView`, `SpaceTimelineCalendarDocsViews` và `CompanyOrgTree` trong `.axiom-scroll-x` kèm `min-w-[680px]` (hoặc `min-w-[780px]` cho sơ đồ cây) để cuộn ngang mượt cục bộ mà không phá vỡ trang.
  - Bảng nhân sự/capacity/audit bọc `.axiom-scroll-x`.
- **Modals (`SpaceModals`, `UserProfileModal`, `CreateProfessionalJobModal`, `CreateMeetingModal`...)**:
  - Backdrop `p-3 sm:p-4`, hộp modal `w-full max-w-[min(calc(100vw-1.5rem),...)] max-h-[90dvh] flex flex-col overflow-hidden`, phần nội dung `overflow-y-auto min-h-0 flex-1`.

### 4.3. Đợt 3 — Phòng họp trực tuyến (`/meetings/[id]`)

- **Pre-join Lobby (`MeetingPreJoinLobby.tsx`)**: Dùng `.axiom-shell-fluid`, khung video `aspect-video w-full`, xếp cột tự động trên `< lg`.
- **Meeting Room (`meeting-room-client.tsx`)**:
  - Khung gốc `h-dvh w-full overflow-hidden flex flex-col`.
  - Vùng Video Grid: `flex-1 min-w-0 min-h-0`.
  - Control Bar đáy: `flex-wrap justify-center gap-1.5 px-2 py-2` để nút không bị cắt khi zoom `175%–200%`.
  - Side panel (Transcript / AI / Chat / Participants): `lg:w-[clamp(280px,26vw,380px)]` trên desktop; trên `< lg` chuyển thành overlay drawer `fixed inset-y-0 right-0 w-[min(100vw,360px)] z-40`.

### 4.4. Đợt 4 — Public, Auth, Candidate, Assessment & Docs

- **Landing (`/`, `HeroSection`, `Anamorphic3DMeeting`, `StickyFeatureShowcase`)**: Loại bỏ bề rộng cứng vượt viewport, đảm bảo `overflow-x-clip`, dùng `clamp()` cho tiêu đề lớn.
- **Auth (`/login`, `/register`, `AuthLivelyStage`)**: Dùng `.axiom-shell-reading` + `min-h-dvh`, thẻ form gọn `max-w-md w-full`, đồ họa phụ co gọn hoặc ẩn trên `< lg`.
- **Careers / Candidate / Assessment / Docs / Theme Demo**: Áp dụng `.axiom-shell-fluid` (và `.axiom-shell-reading` cho bài đọc `/docs`), thẻ việc làm & thẻ demo dùng `.axiom-grid-cards` gọn.
- **Floating Switcher (`ThemeFactorySwitcher`)**: Gọn vị trí trên màn nhỏ (`bottom-3 right-3 sm:bottom-5 sm:right-5`).

---

## 5. Edge Cases & Ma trận Kiểm thử

- **Zoom In `175%–200%` trên laptop `1366px–1440px`** (~`680px–720px` CSS px): kiểm tra không tràn ngang (`scrollWidth <= innerWidth`), mọi nút/modal đều thao tác được.
- **Zoom Out `67%–75%` / màn `1920px–2560px`**: kiểm tra khung `.axiom-shell-fluid` mở rộng mượt tới `1800px` và lưới thẻ tự lên `4–6` cột gọn.
- **Chống nhảy layout (CLS)**: kiểm tra đổi giá trị select/filter trên desktop không làm giật các nút lân cận.
- **Gates bắt buộc**:
  1. `cd src/frontend && npx tsc --noEmit` — **0 errors**.
  2. `docker compose up -d --build frontend` — container khởi động thành công, các route chính trả về `HTTP 200 OK`.
  3. Kiểm tra trực quan Light/Dark + Theme Factory presets.
