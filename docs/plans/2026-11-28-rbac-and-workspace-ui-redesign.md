# Thiết kế Kiến trúc & Phân quyền Giao diện (Member / Manager / Owner) — Axiom DX-OS

> **Ngày ban hành:** 2026-11-28  
> **Trạng thái:** Validated & Approved (Brainstorming Complete)

---

## 1. Tóm tắt Hiểu biết (Understanding Summary)

- **Mục tiêu xây dựng (What is being built):**
  1. **Phân hệ Member (`/member`):** Thu hồi quyền tạo task mới và quyền giao task cho người khác trên cả UI lẫn Backend API; Member chỉ nhận task được giao, quản lý subtask, tải tệp báo cáo đính kèm và kéo trạng thái (`Todo` → `In Progress` → `Review`).
  2. **Phân hệ Manager (`/manager`):**
     - Tách **Timeline** thành một tab riêng trên Sidebar & thanh điều hướng nhanh bên cạnh **Board** (`Todo - In Progress - Review - Done`) và **Schedule** (chuyển từ Lịch Tuần sang **Lịch Tháng**).
     - Tab **Timeline** hiển thị cấu trúc 4 cột: **`Work | Assignee | Status | Timeline`**, hỗ trợ kéo thả thanh thời gian sang trái/phải để dời ngày bắt đầu & hạn chót (`start_date` & `due_date`), hoặc kéo hai đầu mút để co giãn thời hạn và lưu trực tiếp qua API thật.
     - Bổ sung trường chọn **Deadline (`due_date`)** vào modal tạo/giao task của Manager, đồng thời cho phép Manager gán hoặc đổi người phụ trách (`assignee_id`) cho các thành viên **chỉ thuộc phòng ban của mình**.
     - Khóa quyền luân chuyển nhân sự giữa các phòng ban đối với Manager (chỉ `OWNER` và `ADMIN` mới được phép gọi API điều chuyển phòng ban).
  3. **Phân hệ Owner (`/admin`):**
     - Bổ sung một tab **"Bảng Nhiệm Vụ (Mini Jira)"** riêng trên Sidebar của Owner, cho phép Owner xem toàn bộ công việc đa phòng ban, lọc theo phòng ban/nhân sự, tạo task mới (có chọn Phòng ban, Nhân sự nhận việc, Deadline, Độ ưu tiên) và gán/chuyển giao nhiệm vụ cho bất kỳ nhân sự nào trong tổ chức.
- **Lý do tồn tại (Why it exists):** Đảm bảo phân quyền chuẩn doanh nghiệp (RBAC chặt chẽ giữa `OWNER`, `MANAGER`, `MEMBER`) và đồng bộ hóa trải nghiệm quản lý tiến độ trực quan (Board, Timeline kéo thả, Schedule theo tháng).
- **Đối tượng sử dụng (Who it is for):** Chủ tịch/Quản trị viên (`OWNER`/`ADMIN`), Trưởng bộ phận (`MANAGER`), và Chuyên viên (`MEMBER`).
- **Ràng buộc cốt lõi (Key constraints):**
  - 100% thao tác đọc/ghi dữ liệu thật trên PostgreSQL (không dùng mockdata hay localStorage).
  - Tuân thủ quy tắc chống biến dạng giao diện (**Zero-CLS / Fixed Width Dimension Locking**) trong `AGENTS.md`.
- **Không nằm trong phạm vi (Explicit non-goals):**
  - Không thay đổi luồng họp trực tuyến WebRTC/LiveKit hoặc pipeline nhận dạng giọng nói STT.
  - Không cho phép Member duyệt task sang cột `Done` (chỉ Manager/Owner mới có quyền nghiệm thu sang `Done`).

---

## 2. Các Giả định & Yêu cầu Phi chức năng (Assumptions & Non-Functional Requirements)

1. **Hiệu năng (Performance):** Thao tác kéo thả thanh Timeline và kéo thẻ Kanban sử dụng cập nhật lạc quan (Optimistic UI Update) phản hồi tức thì `< 16ms` (60fps) trên giao diện và đồng bộ ngầm với REST API trong `< 300ms`.
2. **Quy mô (Scale):** Hỗ trợ mượt mà danh sách `50–200` nhiệm vụ mỗi phòng ban trên biểu đồ Timeline và Lịch Tháng mà không gây giật lag trình duyệt.
3. **Bảo mật & Phân quyền (Security & RBAC):**
   - Mọi giới hạn phân quyền đều được kiểm tra bắt buộc ở tầng **Backend FastAPI** (`src/backend/api/v1/jira.py`, `src/backend/api/v1/organizations.py`, `src/backend/api/v1/departments.py`).
4. **Độ tin cậy & Thông báo (Reliability):** Khi Manager hoặc Owner giao/chuyển giao task cho một nhân sự, hệ thống tự động lưu DB, ghi nhận `due_date`/`start_date` và bắn thông báo thời gian thực qua SSE tới người nhận.
5. **Khả năng bảo trì (Maintainability):** Tái sử dụng schema `Issue` của PostgreSQL để dữ liệu đồng bộ tuyệt đối giữa tab Timeline, tab Board của Manager và Bảng Nhiệm Vụ / Lộ trình Gantt của Owner.

---

## 3. Nhật ký Quyết định Thiết kế (Decision Log)

| Mã     | Quyết định                                                                                                                              | Các phương án đã cân nhắc                                                                          | Lý do lựa chọn                                                                                                |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| **D1** | Thu hồi quyền tạo task mới & quyền gán task của `MEMBER` trên cả UI và API (`403 Forbidden`)                                            | (A) Ẩn quyền tạo task chính, chỉ nhận việc & làm subtask; (B) Cho tự tạo task cá nhân              | Đảm bảo luồng phân công công việc rõ ràng từ cấp Quản lý/Owner xuống Thành viên.                              |
| **D2** | Tách `Timeline` thành một mục riêng trên Sidebar của Manager bên cạnh `Board` và `Schedule (Lịch tháng)`                                | (A) Sub-tab trong Board; (B) Gộp 3 sub-tab; (C) Tách mục riêng trên Sidebar                        | Giúp bảng 4 cột `Work - Assignee - Status - Timeline` có toàn bộ không gian màn hình, dễ quan sát và kéo thả. |
| **D3** | Cơ chế kéo thả thanh Timeline hỗ trợ cả kéo trượt (Move: dời Start Date & Deadline) và kéo 2 cạnh đầu/cuối (Resize: tăng/giảm Deadline) | (A) Move + Resize lưu API thật; (B) Chỉ kéo ngang dời Deadline; (C) Kéo dọc thứ tự dòng            | Cung cấp trải nghiệm điều phối lịch trình trực quan giống Jira Timeline chuẩn doanh nghiệp.                   |
| **D4** | Thêm tab `"Bảng Nhiệm Vụ (Mini Jira)"` riêng trên Sidebar của Owner (`/admin`)                                                          | (A) Nút giao việc trong DepartmentsTab; (B) Tab Mini Jira riêng trên Sidebar của Owner             | Cho phép Owner quản lý, lọc và giao nhiệm vụ xuyên suốt toàn bộ 5 phòng ban tại một không gian tập trung.     |
| **D5** | Sử dụng kiến trúc đồng nhất trên bảng `issues` + Custom HTML5 Pointer Events Drag Timeline 60fps                                        | (A) Bảng `issues` đồng nhất + Custom Pointer Drag; (B) Bảng DB riêng; (C) Thư viện Gantt bên thứ 3 | Tránh lệch dữ liệu giữa Board và Timeline, không phụ thuộc thư viện nặng, tuân thủ tuyệt đối Zero-CLS.        |

---

## 4. Thiết kế Chi tiết (Final Design Specification)

### 4.1. Kiến trúc Phân quyền Backend API & Dữ liệu

1. **Khóa quyền luân chuyển nhân sự phòng ban (`src/backend/api/v1/organizations.py` & `src/backend/api/v1/departments.py`):**
   - Tại `PATCH /api/v1/organizations/{org_id}/members/{user_id}/department` và `POST /api/v1/organizations/{org_id}/departments/{dept_id}/members`:
   - Kiểm tra vai trò của `current_user` trong `OrganizationMember`. Chỉ cho phép `OWNER` hoặc `ADMIN`. Nếu là `MANAGER` hoặc `MEMBER` → trả về `403 Forbidden`.
2. **Phân quyền Tạo & Giao Task (`src/backend/api/v1/jira.py`):**
   - **`POST /api/v1/jira/issues`:**
     - Nếu `current_user` là `MEMBER` và task không phải là `SUBTASK` (`payload.type != "SUBTASK"` và `not payload.parent_id`) → trả về `403 Forbidden`.
     - Nếu `current_user` là `MANAGER` (không phải `OWNER`/`ADMIN`): kiểm tra `payload.assignee_id` (nếu có). Nếu `assignee_id` khác `current_user.id`, người nhận bắt buộc phải có bản ghi `DepartmentMember` cùng `department_id` với Manager và không phải là `OWNER`/`ADMIN`. Nếu vi phạm → trả về `403 Forbidden`.
   - **`PUT /api/v1/jira/issues/{issue_id_or_key}`:**
     - Nếu `current_user` là `MEMBER`:
       - Nếu `payload.assignee_id` được gửi lên và khác `issue.assignee_id` hiện tại → trả về `403 Forbidden`.
       - Nếu `payload.status == "DONE"` → trả về `403 Forbidden`.
     - Nếu `current_user` là `MANAGER`:
       - Nếu thay đổi `payload.assignee_id`, người nhận mới phải thuộc cùng `department_id` với Manager → nếu khác phòng ban trả về `403 Forbidden`.
3. **Hỗ trợ cập nhật `start_date` và `due_date` (`src/backend/schemas/jira.py` & `src/backend/api/v1/jira.py`):**
   - Bổ sung `start_date: Optional[datetime] = None` vào `IssueCreate`, `IssueUpdate` và `IssueResponse` (ánh xạ đọc/ghi với `issue.created_at` để bảo toàn tương thích ngược với PostgreSQL schema hiện hành).

### 4.2. Thiết kế Giao diện Frontend

1. **Member (`src/frontend/src/components/member/MemberJiraWorkspaceTab.tsx`):**
   - Ẩn hoàn toàn nút `"Thêm Task"` và modal tạo task mới.
   - Hiển thị thông tin Người phụ trách ở chế độ Read-only trong modal chi tiết task.
   - Đổi nhãn 4 cột Kanban đồng bộ: **`Todo`**, **`In Progress`**, **`Review`**, **`Done`**.
2. **Manager (`src/frontend/src/app/manager/page.tsx` & `src/frontend/src/components/manager/`):**
   - **Sidebar (`ManagerCurlyBracketSidebar.tsx`):**
     - Cập nhật danh sách tab: `Cuộc Họp Phòng Ban (meetings)`, `Lộ Trình Timeline (timeline)`, `Bảng Nhiệm Vụ (kanban - Board)`, `Lịch Trình Tháng (calendar - Schedule)`, `Nhân Sự Phòng Ban (team)`, `Kho Tài Liệu (archives)`.
   - **Tab `Timeline` mới (`src/frontend/src/components/manager/ManagerTimelineTab.tsx`):**
     - Bảng 4 cột cố định độ rộng chống CLS:
       1. `Work` (`w-64`): Mã `key`, tiêu đề công việc, nút mở chi tiết.
       2. `Assignee` (`w-44`): Dropdown chọn nhanh thành viên trong phòng ban để gán/chuyển giao việc tức thì.
       3. `Status` (`w-36`): Dropdown chọn nhanh trạng thái (`Todo`, `In Progress`, `Review`, `Done`).
       4. `Timeline` (`flex-1`): Lưới cột các ngày trong khoảng thời gian (14/21/30 ngày). Mỗi task có thanh tiến độ kéo thả được:
          - Kéo phần thân thanh sang trái/phải để dời cả `start_date` và `due_date`.
          - Kéo mép trái hoặc mép phải của thanh để co giãn `start_date` hoặc `due_date` (kẹp độ dài tối thiểu 1 ngày).
          - Khi thả chuột (`onPointerUp`), gọi `jiraApi.updateIssue(task.id, { start_date, due_date })`.
   - **Tab `Board` (`ManagerKanbanTaskTab.tsx`):**
     - 4 cột hiển thị chuẩn: **`Todo - In Progress - Review - Done`**.
     - Modal Tạo Task bổ sung ô chọn **Hạn chót / Deadline (`due_date` - `<input type="date" />`)**.
     - Modal Chi tiết Task bổ sung dropdown cho phép Manager đổi **Người phụ trách (`Assignee`)** (chỉ liệt kê thành viên thuộc phòng ban của Manager) và đổi **Deadline (`due_date`)**.
   - **Tab `Schedule` (`ManagerCalendarTab.tsx`):**
     - Chuyển từ lịch tuần 7 ngày sang **Lịch Tháng 42 ô (6 tuần × 7 ngày từ Thứ Hai → Chủ Nhật)**.
     - Thanh điều hướng Tháng trước / Hôm nay / Tháng sau cùng `AxiomSelect` chọn Tháng (`width="130px"`) và Năm (`width="100px"`).
     - Hiển thị đầy đủ các cuộc họp trong tháng theo từng ô ngày, bấm vào xem chi tiết hoặc tham gia phòng họp.
3. **Owner (`src/frontend/src/app/admin/page.tsx` & `src/frontend/src/components/admin/`):**
   - Bổ sung mục **`jira` ("Bảng Nhiệm Vụ Mini Jira")** vào `CurlyBracketSidebar.tsx`.
   - Tạo component `src/frontend/src/components/admin/OwnerJiraWorkspaceTab.tsx`:
     - Hiển thị bảng Kanban 4 cột (`Todo - In Progress - Review - Done`) của toàn tổ chức.
     - Bộ lọc cố định kích thước (`AxiomSelect`): Lọc theo **Phòng ban** (`Tất cả phòng ban` hoặc từng phòng ban) và lọc theo **Nhân sự**.
     - Nút **"+ Giao Nhiệm Vụ Mới"** mở modal cho phép Owner chọn **Phòng ban**, chọn **Nhân sự nhận việc** (tự động lọc nhân sự theo phòng ban đã chọn hoặc toàn công ty), nhập **Tên nhiệm vụ**, **Mô tả**, **Mức độ ưu tiên**, và **Deadline (`due_date`)**.
     - Trong modal chi tiết task, Owner có thể chuyển giao người phụ trách (`Assignee`) và cập nhật `Deadline` cho bất kỳ nhân sự nào.
