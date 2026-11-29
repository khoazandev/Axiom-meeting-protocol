# Thiết kế Chuẩn hóa Hiển thị Biên bản & Quyết định trong `MeetingDetailsModal`

**Ngày:** 2026-11-29  
**Trạng thái:** Đã xác nhận (Validated)  
**Thành phần mục tiêu:** `src/frontend/src/components/knowledge/MeetingDetailsModal.tsx`

---

## 1. Tóm tắt Hiểu biết (Understanding Summary)

- **Nội dung xây dựng**: Nâng cấp và chuẩn hóa tab **Biên bản (`summary`)** trong `MeetingDetailsModal.tsx` để xử lý an toàn đa định dạng cho `summary.decisions` và `summary.key_points` (chuỗi văn bản nhiều dòng, mảng, JSON object/array), đồng thời tích hợp dữ liệu quyết định có cấu trúc từ endpoint `GET /api/v1/meetings/{id}/decisions`.
- **Lý do tồn tại**: Khắc phục triệt để lỗi `TypeError: summary.decisions.map is not a function` khi Backend trả về `summary.decisions` dưới dạng `string`, đồng thời hiển thị đầy đủ Điểm trọng tâm (`key_points`), danh sách Quyết định có cấu trúc, và thẻ Tổng kết Đánh giá AI cho cuộc họp phỏng vấn.
- **Đối tượng sử dụng**: Toàn bộ người dùng (Owner, Admin, Manager, Member) khi mở modal xem chi tiết hồ sơ kiến thức cuộc họp từ trang Kho tri thức, Tổng quan và Quản lý cuộc họp.
- **Ràng buộc chính**:
  - Tuân thủ quy tắc **UI Stability & Anti-Layout-Shift** trong `AGENTS.md` (khóa cứng kích thước cho các badge trạng thái/điểm số, sử dụng `truncate` kèm `title` tooltip).
  - Tự động chạy `docker compose up -d --build frontend` sau khi cập nhật code frontend.
  - Giữ nguyên hợp đồng dữ liệu hiện tại của Backend API và Database schema.
- **Phi mục tiêu (Non-goals)**:
  - Không sửa đổi schema bảng `MeetingSummary` hoặc `MeetingDecision` trong Database.
  - Không thay đổi logic trích xuất của AI/Ollama ở Backend.

---

## 2. Giả định & Yêu cầu Phi chức năng (Assumptions & NFRs)

1. **Hiệu năng (Performance)**: Gọi song song `GET /api/v1/meetings/{id}/summary` và `GET /api/v1/meetings/{id}/decisions` bằng `Promise.allSettled` để không làm tăng độ trễ mở modal.
2. **Quy mô dữ liệu (Scale)**: Mỗi cuộc họp có từ 1–20 quyết định và điểm trọng tâm, hiển thị gọn trong khung cuộn `overflow-y-auto` của modal.
3. **Bảo mật & Phân quyền (Security)**: Sử dụng header xác thực từ `getAuthHeaders()`; nếu một trong hai API trả lỗi, phần dữ liệu còn lại vẫn hoạt động độc lập.
4. **Độ tin cậy (Reliability)**: Mọi thao tác phân tích JSON/chuỗi đều bọc trong `try/catch` và kiểm tra kiểu chặt chẽ, không bao giờ ném lỗi runtime ra `ErrorBoundary`.
5. **Khả năng bảo trì (Maintainability)**: Tách biệt các hàm helper phân tích dữ liệu (`parseSummaryDecisions`, `parseSummaryKeyPoints`) với kiểu TypeScript rõ ràng.
6. **Chống trùng lặp cho Họp phỏng vấn**: Khi nhận diện `summary.decisions` là JSON kết quả phỏng vấn (`overall_score`, `grade`, `recommendation`), hiển thị thẻ Tổng kết Đánh giá AI và ẩn khối `key_points` (vì báo cáo Markdown trong `summary.summary` đã chứa bảng 4 trụ cột năng lực).

---

## 3. Nhật ký Quyết định (Decision Log)

| Quyết định                  | Phương án đã cân nhắc                                                                                                         | Lý do lựa chọn                                                                                                       |
| :-------------------------- | :---------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------- |
| **Phạm vi xử lý**           | 1. Chuẩn hóa toàn diện `MeetingDetailsModal`<br>2. Chỉ vá nhanh lỗi `.map()`<br>3. Đổi schema Backend API                     | Giữ tương thích ngược 100% với Backend hiện tại, đồng thời bổ sung hiển thị `key_points` và dữ liệu từ `/decisions`. |
| **Xử lý dữ liệu Phỏng vấn** | 1. Tự động nhận diện JSON phỏng vấn và hiển thị thẻ Scorecard<br>2. Ép thành dòng text thường<br>3. Ẩn hoàn toàn              | Tránh in chuỗi JSON thô ra giao diện người dùng và làm nổi bật kết quả chấm điểm AI.                                 |
| **Kiến trúc triển khai**    | 1. Chuẩn hóa gọn trong `MeetingDetailsModal.tsx`<br>2. Tạo `summaryParser.ts` dùng chung<br>3. Thêm computed fields ở Backend | Tuân thủ nguyên tắc YAGNI, rủi ro thấp nhất, cô lập thay đổi trong đúng component đang gặp lỗi.                      |

---

## 4. Thiết kế Chi tiết (Final Design)

### 4.1. Kiểu dữ liệu & Bộ phân tích (Types & Parsers)

```typescript
interface InterviewScoreMeta {
  overall_score?: number;
  grade?: string;
  recommendation?: string;
}

interface StructuredDecisionItem {
  id: string;
  description: string;
  status?: string;
  rationale?: string | null;
  evidence_sentence?: string | null;
  proposer_name?: string | null;
}

interface ParsedDecisionsResult {
  interviewScore: InterviewScoreMeta | null;
  items: string[];
}
```

- **`parseSummaryDecisions(rawDecisions: unknown): ParsedDecisionsResult`**:

  - Kiểm tra giá trị rỗng (`null`, `undefined`, `""`).
  - Nếu là chuỗi JSON (`{...}` hoặc `[...]`): bọc `JSON.parse` trong `try/catch`. Nếu là object chứa `overall_score` / `grade` / `recommendation`, trả về `interviewScore`. Nếu là mảng, trích xuất chuỗi từ từng phần tử.
  - Nếu là mảng JS: chuẩn hóa từng phần tử về chuỗi.
  - Nếu là chuỗi văn bản nhiều dòng: tách theo `\n`, loại bỏ tiền tố số thứ tự/bullet (`1.`, `-`, `*`, `•`), lọc bỏ các dòng rỗng.

- **`parseSummaryKeyPoints(rawKeyPoints: unknown, isInterview: boolean): string[]`**:
  - Nếu `isInterview` là `true` hoặc chuỗi JSON chứa mảng trụ cột (`pillar_name`), trả về `[]`.
  - Nếu là chuỗi văn bản hoặc mảng: tách dòng theo `\n`, loại bỏ ký tự bullet đầu dòng và trả về mảng chuỗi sạch.

### 4.2. Luồng tải dữ liệu (`loadData`)

Khi `activeTab === 'summary'`:

- Thực thi `Promise.allSettled([fetch('/api/v1/meetings/${meetingId}/summary'), fetch('/api/v1/meetings/${meetingId}/decisions')])`.
- Cập nhật `summary` và `structuredDecisions` độc lập nhau.

### 4.3. Giao diện Hiển thị & Quy tắc Chống Biến dạng (UI Layout & Stability)

1. **Thẻ Tổng kết Đánh giá Phỏng vấn AI** (hiển thị khi `parsedDecisions.interviewScore` khác `null`):
   - Hiển thị Tổng điểm (`overall_score/100`), Xếp loại (`grade`) và Khuyến nghị (`recommendation`).
   - Các badge khóa cứng kích thước (`shrink-0 w-28 text-center truncate`) kèm `title` tooltip.
2. **Khối Tóm tắt (`summary.summary`)**:
   - Hiển thị nội dung Markdown bằng `ReactMarkdown` và `remarkGfm`.
3. **Khối Điểm trọng tâm (`parsedKeyPoints.length > 0`)**:
   - Hiển thị danh sách các điểm chính thảo luận trong cuộc họp.
4. **Khối Quyết định (`structuredDecisions.length > 0 || parsedDecisions.items.length > 0`)**:
   - Ưu tiên render từ `structuredDecisions` (kèm badge trạng thái cố định kích thước `shrink-0 w-24 text-center truncate`, người đề xuất và câu dẫn chứng nếu có).
   - Nếu `structuredDecisions` rỗng, fallback sang render danh sách `parsedDecisions.items`.

### 4.4. Kiểm thử & Triển khai (Testing & Build)

- Kiểm tra không còn lỗi runtime khi mở `MeetingDetailsModal` với cuộc họp thường (có `decisions` dạng chuỗi nhiều dòng) và cuộc họp phỏng vấn (có `decisions` dạng chuỗi JSON).
- Chạy lệnh `docker compose up -d --build frontend` theo đúng quy tắc dự án.
