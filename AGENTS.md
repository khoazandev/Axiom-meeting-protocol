# Frontend Docker Build Rule

Mỗi khi bạn thực hiện bất kỳ thay đổi nào liên quan đến code của frontend (các file trong thư mục `src/frontend`), bạn **PHẢI** tự động chạy lệnh sau ở thư mục gốc của dự án (`c:\Users\lamphatdev\Desktop\Axiom-meeting-protocol`) để build lại docker container nhằm làm mới trang web:

```bash
docker compose up -d --build frontend
```

Sau khi chạy lệnh trên, hãy chờ hoặc báo cho người dùng biết để họ có thể refresh lại trang (`http://localhost:3001`).

# UI Stability & Anti-Layout-Shift Rule (Quy tắc chống biến dạng giao diện)

Khi thiết kế hoặc cập nhật các thành phần UI có nội dung thay đổi động (như Bộ lọc, Dropdown Select, Badge trạng thái, Thẻ tóm tắt...):

1. **Khóa cứng kích thước (Fixed Width / Dimension Locking)**: Phải đặt kích thước cố định rõ ràng (ví dụ `width="170px"`, `w-44`, hoặc `shrink-0 w-[...]`) cho nút kích hoạt để khi người dùng chọn mục ngắn/dài khác nhau, nút bấm KHÔNG BAO GIỜ bị phình to hoặc co nhỏ làm nhảy giao diện (Cumulative Layout Shift - CLS) của các phần tử xung quanh.
2. **Loại bỏ chú thích ngoặc đơn rườm rà trên Trigger**:
   - Nhãn nút trigger chỉ hiển thị định danh ngắn gọn súc tích (ví dụ: `ADMIN`, `MANAGER`, `MEMBER`, `OWNER` thay vì `ADMIN (Quản trị viên)`).
   - Phần giải thích chi tiết, vai trò đầy đủ và badge chỉ đưa vào danh sách popup bên trong menu khi mở ra (`description`, `badge`).
3. **Truncate an toàn**: Luôn bọc nhãn bằng `truncate` và gán thuộc tính `title` để hiển thị tooltip khi rê chuột nếu nhãn vượt quá chiều rộng cho phép.
4. **Không đặt badge mở rộng tự phát trên nút trigger**: Chỉ hiển thị badge phụ trên trigger khi thực sự cần thiết và đã tính toán đủ độ rộng cố định.

# Pre-Push Quality & CI Gate Rule (Quy tắc bắt buộc trước khi push Git)

**TUYỆT ĐỐI KHÔNG** `git push` khi chưa chạy và vượt qua toàn bộ các bước kiểm tra khớp với CI (`.github/workflows/ci.yml`) ở máy local.

### Các nguyên nhân đã từng gây fail CI cần tránh lặp lại

1. **Lệch phiên bản Prettier**: CI dùng đúng version trong `package-lock.json` (hiện tại là `3.9.6`) và kiểm tra cả các file `.md`, `.json`, `.css`, `.ts`, `.tsx`. Nếu format bằng version khác hoặc quên format file `.md`/`.css`, job `frontend-lint` sẽ fail.
2. **Test DB không được cô lập**: SQLite test (`test_shared.db` trong `src/backend/conftest.py`) nếu không `drop_all()` sạch sẽ trước/sau mỗi test sẽ gây lỗi `UNIQUE constraint failed` dây chuyền ở các test sau.
3. **Không chạy full `pytest` khi sửa service/config/model**: Các lỗi như dùng sai tên trường config (`FRONTEND_URL` thay vì `frontend_base_url`) hoặc sai enum (`meeting_type`) chỉ lộ ra khi chạy toàn bộ bộ test.

### Checklist bắt buộc phải PASS 100% trước khi `git commit` / `git push`

1. **Kiểm tra & sửa định dạng Prettier (đúng version `package-lock.json`)**:
   ```bash
   npx --yes prettier@3.9.6 --write "**/*.{js,jsx,ts,tsx,json,md}" src/frontend/src/app/globals.css
   npx --yes prettier@3.9.6 --check "**/*.{js,jsx,ts,tsx,json,md}" src/frontend/src/app/globals.css
   ```
   _(Lưu ý: Mọi thay đổi cuối cùng kể cả file `.md` hoặc `AGENTS.md` cũng phải chạy lại bước này trước khi commit)._
2. **Kiểm tra toàn bộ Backend Unit Tests (khớp với CI)**:
   ```bash
   .venv\Scripts\python.exe -m pytest src/backend/tests/ --ignore=src/backend/tests/test_llm_extraction.py --ignore=src/backend/tests/test_e2e_extraction.py -v
   ```
   Phải đạt **100% passed, 0 failed, 0 errors**.
3. **Dọn file tạm trước khi commit**: Xóa các file sinh ra khi test (ví dụ `test_shared.db`), kiểm tra `git status` sạch sẽ rồi mới `git add`, `git commit`, `git push`.
4. **Xác nhận CI sau khi push**: Chạy `gh pr checks <pr-number> --watch` (nếu có PR) hoặc `gh run list --limit 3` để xác nhận toàn bộ check trên GitHub đều xanh.
