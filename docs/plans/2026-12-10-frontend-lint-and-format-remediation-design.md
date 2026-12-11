# Thiết kế & Kế hoạch Khắc phục Toàn diện Lỗi ESLint, Prettier & Khóa Cổng CI Frontend

**Ngày tạo**: 2026-12-10  
**Trạng thái**: Đã phê duyệt thiết kế (Approved)  
**Phạm vi**: Toàn bộ Frontend (`src/frontend`), Prettier toàn repo & Pipeline CI (`.github/workflows/ci.yml`, `AGENTS.md`) — triển khai theo 4 tầng (_Risk-Tiered + Domain-Sliced_)

---

## 1. Tổng kết Hiểu yêu cầu (Understanding Summary)

- **Mục tiêu cốt lõi (What)**:
  1. Xử lý sạch **21 file sai chuẩn format** `prettier@3.9.6` (Nhóm 2).
  2. Khắc phục triệt để **285 ESLint Errors** (Nhóm 3) và **456 ESLint Warnings** (Nhóm 4) trên 122 file Frontend — đưa `npx tsc --noEmit` và `npx eslint . --max-warnings=0` về **0 errors, 0 warnings**.
  3. Tích hợp bước kiểm tra `tsc --noEmit` và `eslint --max-warnings=0` vào GitHub Actions CI (`.github/workflows/ci.yml`) để khóa chặt chất lượng code lâu dài.
- **Lý do thực hiện (Why)**:
  - Triệt tiêu nguy cơ crash ứng dụng lúc runtime từ 6 lỗi gọi Hook có điều kiện sau câu lệnh `return` sớm (`react-hooks/rules-of-hooks`).
  - Xóa bỏ hiện tượng cascading renders và vi phạm quy tắc thuần khiết của React 19 (`set-state-in-effect`: 56, `immutability`: 9, `purity`: 6, `refs`: 3, `preserve-manual-memoization`: 2).
  - Nâng cao độ an toàn kiểu dữ liệu TypeScript thật sự bằng cách loại bỏ toàn bộ 185 chỗ dùng `any` (`@typescript-eslint/no-explicit-any`).
  - Chặn tình trạng lỗi tích tụ âm thầm do CI trước đây chỉ chạy Prettier mà chưa chạy ESLint & Typecheck.
- **Đối tượng phục vụ (Who)**: Đội ngũ phát triển Axiom Meeting Protocol và hệ thống kiểm định tự động CI/CD.
- **Chiến lược xử lý Rule**:
  - Sửa thật trong source code cho 100% lỗi React Hooks, JSX, `no-unused-vars`, `exhaustive-deps`, cảnh báo font và 185 lỗi `no-explicit-any`.
  - Chỉ tắt chủ động duy nhất rule `@next/next/no-img-element` (57 cảnh báo) trong `src/frontend/eslint.config.mjs`.
- **Ràng buộc dự án (Key Constraints)**:
  - Tuân thủ đầy đủ `AGENTS.md`: cố định `prettier@3.9.6`, khóa cứng kích thước UI chống nhảy giao diện (Anti-CLS), và tự động chạy `docker compose up -d --build frontend` sau khi sửa code Frontend.
- **Ngoài phạm vi (Explicit Non-Goals)**:
  - **Chừa lại Nhóm 1**: Không xóa/sửa khối đăng nhập nhanh "Tài khoản mẫu" tại `src/frontend/src/app/(auth)/login/page.tsx` (dòng 232–271), không can thiệp bài test `src/backend/tests/test_runtime_data_integrity.py`, và không chỉnh sửa code Python ở Backend.

---

## 2. Yêu cầu Phi chức năng, Giả định & Quản trị Rủi ro (NFRs, Assumptions & Key Risks)

### 2.1. Các giả định phi chức năng (Assumptions)

- **Hiệu năng _(giả định)_**: Việc refactor 56 lỗi `set-state-in-effect` và 28 cảnh báo `exhaustive-deps` giúp giảm số lần re-render dây chuyền mà không tạo vòng lặp `useEffect` vô hạn hay ảnh hưởng tới độ trễ âm thanh/video phòng họp LiveKit.
- **Quy mô & Thời gian CI _(giả định)_**: Áp dụng trên ~122 file Frontend; việc bổ sung `npm ci`, `tsc --noEmit` và `eslint` cho `src/frontend` chỉ làm tăng thời gian chạy job `frontend-lint` trên GitHub Actions thêm khoảng 1–2 phút.
- **Bảo mật & Quyền riêng tư _(giả định)_**: Các DTO/interface thay thế cho `any` bám sát payload thực tế của Backend, giữ nguyên cơ chế JWT, phân quyền RBAC (Owner / Manager / Member) và token ứng viên.
- **Độ tin cậy giao diện _(giả định)_**: **Zero UI/behavioral regression** — giữ nguyên 100% bố cục, hành vi tương tác, và khả năng hiển thị ảnh từ `http://localhost:8001`, luồng `blob:`/`canvas` hiệu ứng nền phòng họp cũng như template in/xuất PDF CV.
- **Bảo trì _(giả định)_**: Mọi PR/commit sau khi hoàn tất kế hoạch đều được kiểm soát tự động bằng cổng `eslint --max-warnings=0` + `tsc --noEmit` + `prettier@3.9.6 --check`.

### 2.2. Các rủi ro trọng yếu & Biện pháp kiểm soát (Key Risks)

| Rủi ro                                                                                        | Mức độ     | Biện pháp giảm thiểu                                                                                                                                       |
| --------------------------------------------------------------------------------------------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vòng lặp gọi API vô hạn khi thêm hàm vào dependency array của `useEffect` (`exhaustive-deps`) | Cao        | Bọc hàm fetch bằng `useCallback` với dependency nguyên thủy ổn định (`id`, `orgId`, `tab`) hoặc chuyển định nghĩa hàm vào bên trong `useEffect`.           |
| Mất đồng bộ form/modal khi bỏ `setState` trong `useEffect` (`set-state-in-effect`)            | Trung bình | Dùng `key={item?.id ?? 'new'}` trên component con của Modal để React tự reset state sạch sẽ khi đổi bản ghi, hoặc gán state ngay tại hàm handler mở Modal. |
| Hỏng tính năng đăng nhập mẫu (Nhóm 1) khi sửa `login/page.tsx`                                | Trung bình | Khoanh vùng chỉ sửa dòng 39 (`useState` khởi tạo từ `searchParams`) và dòng 122, 185, 201 (`catch (err: unknown)` & i18n type); cấm chạm dòng 232–271.     |
| Nhảy layout (CLS) khi sửa JSX entities hoặc component props                                   | Thấp       | Không thay đổi bất kỳ class chiều rộng cố định (`w-*`, `shrink-0`, `truncate`, `title`) theo quy tắc Anti-CLS trong `AGENTS.md`.                           |

---

## 3. Nhật ký Quyết định (Decision Log)

| #   | Quyết định                                                                                                                | Phương án đã cân nhắc                                                          | Lý do chọn                                                                                                                                                        |
| --- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Xử lý sạch Nhóm 2 (Prettier) + Nhóm 3 (285 Errors) + Nhóm 4 (456 Warnings); **chừa lại Nhóm 1**                           | Xử lý cả 4 nhóm (xóa Tài khoản mẫu) / Chỉ sửa Errors bỏ qua Warnings           | Đạt chuẩn sạch 100% cho toàn bộ Frontend linter & formatter nhưng vẫn giữ nguyên tiện ích đăng nhập nhanh "Tài khoản mẫu" phục vụ demo.                           |
| D2  | Sửa thật trong code toàn bộ 185 lỗi `no-explicit-any`; tắt duy nhất `@next/next/no-img-element` trong `eslint.config.mjs` | Chuyển 57 thẻ `<img>` sang `<Image />` / Tắt cả `no-explicit-any` trong config | Đảm bảo type-safety thực chất cho codebase, đồng thời tránh lỗi vỡ ảnh avatar HTTP local (`localhost:8001`), `blob:` WebRTC/canvas và lỗi render khi xuất PDF CV. |
| D3  | Bổ sung `tsc --noEmit` và `eslint --max-warnings=0` vào `.github/workflows/ci.yml` & `AGENTS.md`                          | Giữ nguyên CI hiện tại (chỉ kiểm tra Prettier)                                 | Chặn triệt để lỗi ESLint/TypeScript tái phát trong các commit và PR tiếp theo.                                                                                    |
| D4  | Kiến trúc thực thi **Phân tầng Rủi ro + Chia 5 cụm Domain** (_Risk-Tiered + Domain-Sliced_)                               | Quét ngang từng rule toàn repo / Cuốn chiếu A–Z từng thư mục                   | Cô lập các thay đổi nhạy cảm về luồng React 19 Hooks ở Tầng 1 trước khi quét kiểu dữ liệu & biến thừa song song trên 5 cụm file không giao nhau ở Tầng 2.         |

---

## 4. Thiết kế Chi tiết & Lộ trình Thực thi 4 Tầng (Final Design)

### 4.1. Tầng 0 — Cấu hình ESLint & Chuẩn hóa Shared Types (`eslint.config.mjs`, `lib/`, `types/`)

1. **Cập nhật `src/frontend/eslint.config.mjs`**:
   - Tắt rule `@next/next/no-img-element: 'off'`.
   - Cấu hình `@typescript-eslint/no-unused-vars` với `{ argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }` để hỗ trợ chữ ký hàm bắt buộc giữ tham số vị trí.
2. **Bổ sung tiện ích & Shared Types nền tảng (tuân thủ YAGNI)**:
   - Tạo helper thu hẹp lỗi thống nhất (ví dụ `getErrorMessage(error: unknown, fallback?: string): string` trong `src/frontend/src/lib/api.ts`) xử lý chuẩn cả đối tượng `Error`, response lỗi dạng `{ detail?: string; message?: string }` và chuỗi.
   - Bổ sung/chuẩn hóa các DTO interface thực sự dùng chung tại `src/frontend/src/lib/api.ts`, `src/frontend/src/lib/recruitment-api.ts` (xóa 6 chỗ `any` nội tại) và `src/frontend/src/types/` (dọn biến thừa `isDev` trong `types/cv.ts`).
   - Mở rộng kiểu cho dictionary đa ngôn ngữ (i18n) đối với các khóa đang phải ép `(t.auth as any)` hoặc `(t.nav as any)`.

### 4.2. Tầng 1 — Khắc phục Nhóm Lỗi React 19 Hooks & Luồng State Nhạy cảm (46 files / ~110 vấn đề)

Thực hiện tuần tự, kiểm tra kỹ hành vi state và `tsc --noEmit` ngay sau khi hoàn tất:

1. **Nhóm khẩn cấp `react-hooks/rules-of-hooks` (6 errors — nguy cơ crash runtime)**:
   - `components/recruitment/CandidateAssessmentReviewPanel.tsx` (5 chỗ `useMemo` ở dòng 188, 194, 198, 209, 254).
   - `components/recruitment/JobOpeningDetailModal.tsx` (1 chỗ `React.useMemo` ở dòng 55).
   - **Cách sửa**: Đưa toàn bộ Hook lên trên câu lệnh `if (!isOpen || !data) return null;` và xử lý an toàn trường hợp dữ liệu `null/undefined` bên trong thân `useMemo`.
2. **Nhóm `react-hooks/set-state-in-effect` (56 errors)**:
   - Trọng điểm tại: `MeetingArchiveRepository.tsx`, `SpaceWorkspaceHub.tsx`, `meeting-room-client.tsx`, `RecruitmentTab.tsx`, `SpaceListAndBacklogViews.tsx`, `CreateProfessionalJobModal.tsx`, `date-time-picker.tsx`, `login/page.tsx`...
   - **3 mẫu refactor chuẩn**:
     - _Khởi tạo từ URL/Props_: Chuyển `useEffect(() => { if (emailParam) setEmail(emailParam); }, [])` thành `useState(() => searchParams.get('email') ?? '')`.
     - _Giá trị dẫn xuất (Derived state)_: Thay state phụ thuộc hoàn toàn vào props/state khác bằng `useMemo` hoặc tính trực tiếp khi render.
     - _Đồng bộ Form/Modal khi mở hoặc đổi đối tượng_: Truyền `key={recordId}` cho thân form hoặc cập nhật state trực tiếp trong event handler mở modal/chọn item.
3. **Nhóm React Compiler Purity & Refs (`immutability`: 9, `purity`: 6, `refs`: 3, `preserve-manual-memoization`: 2)**:
   - Di chuyển khai báo hàm (`useCallback` / async loaders) lên **trước** `useEffect` gọi chúng (tránh lỗi `immutability` sử dụng biến trước khi khai báo hoặc mutate giá trị đóng gói).
   - Đưa `new Date()`, `Date.now()`, `Math.random()` ra khỏi pha render trực tiếp; đặt vào hàm khởi tạo sự kiện hoặc `useEffect`.
   - Không đọc/ghi `ref.current` trực tiếp trong quá trình tính toán JSX render (`refs`).
   - Đồng bộ dependency của `useMemo`/`useCallback` khớp với thuộc tính truy cập thực tế (`preserve-manual-memoization`).
4. **Nhóm `react-hooks/exhaustive-deps` (28 warnings)**:
   - Ổn định hóa các hàm tải dữ liệu bằng `useCallback` hoặc đặt hàm async vào bên trong `useEffect` kèm cờ `let cancelled = false` để dọn dẹp an toàn.

### 4.3. Tầng 2 — Quét 5 Cụm Domain Độc lập (122 files — Types, Unused Vars, JSX & Fonts)

Sau khi Tầng 0 và Tầng 1 xanh, chia phần việc còn lại (`185` lỗi `no-explicit-any`, `369` cảnh báo `no-unused-vars`, `16` lỗi `react/no-unescaped-entities`, `2` lỗi `react/jsx-no-comment-textnodes`, `2` cảnh báo font) thành **5 cụm thư mục hoàn toàn tách rời** (không đụng file nhau, có thể thực thi song song):

| Cụm                                 | Phạm vi thư mục / file                                                                                                                                                                                                                                                                        | Mục tiêu xử lý chính                                                                                                                                                                                                                                     |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Cụm A** _(Tuyển dụng & CV)_       | `components/cv/**`, `components/recruitment/**`, `components/candidate/**`, `app/(candidate)/**`, `app/assessment/**`, `app/careers/**`                                                                                                                                                       | Chuẩn hóa kiểu dữ liệu CV Studio, hồ sơ ứng viên, bài đánh giá; dọn import icon thừa & sửa JSX entities.                                                                                                                                                 |
| **Cụm B** _(Quản trị & Lưu trữ)_    | `components/admin/**`, `components/archive/**`, `app/admin/**`                                                                                                                                                                                                                                | Định kiểu rõ cho cây tổ chức, bảng nhân sự, lịch phòng ban, kho lưu trữ cuộc họp; xóa biến/import dư.                                                                                                                                                    |
| **Cụm C** _(Quản lý & Thành viên)_  | `components/manager/**`, `components/member/**`, `app/manager/**`, `app/member/**`, `app/(dashboard)/**`                                                                                                                                                                                      | Chuẩn hóa kiểu dữ liệu Kanban/Calendar/Team/Settings của Manager & Member; dọn `unused-vars`.                                                                                                                                                            |
| **Cụm D** _(Jira & Phòng họp)_      | `components/jira/**`, `components/meetings/**`, `app/meetings/**`, `hooks/**`                                                                                                                                                                                                                 | Định kiểu chặt cho Space views, LiveKit tracks/messages, audio hooks (`useAudioDucking`, `useTranslationAudioMuting`).                                                                                                                                   |
| **Cụm E** _(Core, Auth & UI chung)_ | `app/layout.tsx`, `app/(auth)/**`, `app/(marketing)/**`, `app/page.tsx`, `app/theme-demo/**`, `components/home/**`, `components/ui/**`, `components/layout/**`, `components/docs/**`, `components/knowledge/**`, `components/profile/**`, `components/LottiePlayer.tsx`, `lib/**`, `types/**` | Xử lý cảnh báo font Google Material Symbols tại `app/layout.tsx` (thêm `&display=swap` + chú thích disable cục bộ `no-page-custom-font` cho App Router); sửa `login/page.tsx` **không chạm dòng 232–271**; chuẩn hóa `LottiePlayer` animation data type. |

### 4.4. Tầng 3 — Chuẩn hóa Prettier 3.9.6, Rebuild Docker & Khóa Cổng CI

1. **Sửa định dạng toàn bộ 21+ file bằng đúng phiên bản Prettier của dự án**:
   ```bash
   npx --yes prettier@3.9.6 --write "**/*.{js,jsx,ts,tsx,json,md}" src/frontend/src/app/globals.css
   ```
2. **Nâng cấp `.github/workflows/ci.yml` (job `frontend-lint`)**:
   - Giữ bước kiểm tra Prettier ở thư mục gốc (`npm ci` + `npm run format:check`).
   - Thêm bước cài dependencies cho `src/frontend` (`npm --prefix src/frontend ci`).
   - Thêm bước kiểm tra TypeScript (`npx --prefix src/frontend tsc --noEmit`).
   - Thêm bước kiểm tra ESLint nghiêm ngặt (`npx --prefix src/frontend eslint . --max-warnings=0`).
3. **Đồng bộ `AGENTS.md`**:
   - Bổ sung lệnh `tsc --noEmit` và `eslint . --max-warnings=0` vào mục _Checklist bắt buộc phải PASS 100% trước khi `git commit` / `git push`_.
   - Chạy lại `prettier@3.9.6 --write` và `--check` lần cuối sau khi cập nhật `AGENTS.md`.
4. **Build lại Docker Frontend (theo quy tắc bắt buộc trong `AGENTS.md`)**:
   ```bash
   docker compose up -d --build frontend
   ```

---

## 5. Ma trận Kiểm thử & Tiêu chí Nghiệm thu (Acceptance Gates)

Kế hoạch chỉ được coi là hoàn tất khi toàn bộ 5 cổng kiểm tra dưới đây đạt **100% PASS**:

1. **TypeScript Compiler Gate**:
   - Lệnh: `Push-Location src/frontend; npx tsc --noEmit; Pop-Location`
   - Kỳ vọng: Exit code `0` (**0 errors**).
2. **ESLint Zero-Tolerance Gate**:
   - Lệnh: `Push-Location src/frontend; npx eslint . --max-warnings=0; Pop-Location`
   - Kỳ vọng: Exit code `0` (**0 errors, 0 warnings**).
3. **Prettier 3.9.6 Gate**:
   - Lệnh: `npx --yes prettier@3.9.6 --check "**/*.{js,jsx,ts,tsx,json,md}" src/frontend/src/app/globals.css`
   - Kỳ vọng: Exit code `0` (**All matched files use Prettier code style!**).
4. **Bảo toàn Nhóm 1 Gate**:
   - Khối "Tài khoản mẫu" tại `src/frontend/src/app/(auth)/login/page.tsx` giữ nguyên 100% chức năng và giao diện.
5. **Production Build & Docker Runtime Gate**:
   - Lệnh: `docker compose up -d --build frontend`
   - Kỳ vọng: Quá trình `next build` bên trong Docker thành công mỹ mãn, container `frontend` ở trạng thái `Up`, truy cập `http://localhost:3001` và `http://localhost:3001/login` trả về `HTTP 200 OK`.
