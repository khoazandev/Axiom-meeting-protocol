"""
Enterprise Real Database Seeder for Axiom Meeting Protocol (DX-OS).

Seeds 100% real, relational PostgreSQL records (zero mock data):
- 1 Enterprise Organization (Axiom Enterprise) with governance policies & audit trail
- 5 Functional Departments with full icon & charter metadata
- 29 Real Employee Accounts (1 Owner/CEO, 5 Department Managers, 23 Specialists) with bcrypt credentials
- 5 Mini Jira Workspaces (AXM, AIE, ENG, PROD, FIN) — 1 primary project per department
- 15 Sprints (CLOSED, ACTIVE, PENDING) with sprint goals and timelines
- 45 Parent Jira Issues (Epics, Stories, Tasks, Bugs) + 30 Subtasks + 45 Comments + Real Physical Attachments
- 22 Departmental & Executive Meetings across current week & next week with Agendas (Topics),
  Attendees (MeetingMembers), Multi-Speaker Transcripts, AI Summaries, Decisions, FollowUpTasks,
  and Vector KnowledgeChunks + Physical Knowledge Documents.
"""

from __future__ import annotations

import datetime
from datetime import timedelta, timezone
import json
import os
import uuid

from src.backend import models
from src.backend.core.security import hash_password
from src.backend.database import SessionLocal, engine
from src.backend.services.embedding_service import embedding_service


def _dt(days_offset: int, hour: int = 9, minute: int = 0, base: datetime.datetime | None = None) -> datetime.datetime:
    anchor = base or datetime.datetime.now(timezone.utc)
    target = anchor + timedelta(days=days_offset)
    return target.replace(hour=hour, minute=minute, second=0, microsecond=0)


def seed_enterprise_dataset() -> dict:
    models.database.Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    now = datetime.datetime.now(timezone.utc)
    default_pw_hash = hash_password("password123")

    try:
        # ------------------------------------------------------------------
        # 1. Roles (System RBAC)
        # ------------------------------------------------------------------
        role_defs = [
            ("OWNER", "Chủ tịch / Chủ sở hữu doanh nghiệp", models.RoleScopeEnum.ORGANIZATION),
            ("ADMIN", "Quản trị viên hệ thống cấp cao", models.RoleScopeEnum.ORGANIZATION),
            ("MANAGER", "Trưởng bộ phận / Quản lý cấp trung", models.RoleScopeEnum.DEPARTMENT),
            ("MEMBER", "Chuyên viên / Thành viên chính thức", models.RoleScopeEnum.ORGANIZATION),
        ]
        roles: dict[str, models.Role] = {}
        for r_name, r_desc, r_scope in role_defs:
            role = db.query(models.Role).filter(models.Role.name == r_name).first()
            if not role:
                role = models.Role(
                    name=r_name,
                    description=r_desc,
                    scope=r_scope,
                    is_system=True,
                )
                db.add(role)
                db.flush()
            roles[r_name] = role

        # ------------------------------------------------------------------
        # 2. Owner Account & Organization (Axiom Enterprise)
        # ------------------------------------------------------------------
        owner = db.query(models.User).filter(models.User.email == "admin@axiom.com").first()
        if not owner:
            owner = models.User(
                email="admin@axiom.com",
                full_name="Trần Đình Khôi (Chủ Tịch HĐQT)",
                password_hash=default_pw_hash,
                job_title="Chủ Tịch HĐQT & Tổng Giám Đốc (CEO)",
                phone="0901000001",
                bio="Nhà sáng lập & Chủ tịch điều hành Axiom Enterprise DX-OS. Định hướng chiến lược AI tự chủ và bảo mật dữ liệu doanh nghiệp.",
                is_active=True,
            )
            db.add(owner)
            db.flush()
        else:
            if not owner.password_hash:
                owner.password_hash = default_pw_hash
            owner.job_title = owner.job_title or "Chủ Tịch HĐQT & Tổng Giám Đốc (CEO)"
            owner.phone = owner.phone or "0901000001"
            owner.bio = owner.bio or "Chủ tịch điều hành Axiom Enterprise DX-OS."

        org = db.query(models.Organization).filter(models.Organization.name == "Axiom Enterprise").first()
        if not org:
            org = db.query(models.Organization).first()
        if not org:
            org = models.Organization(
                name="Axiom Enterprise",
                created_by_id=owner.id,
            )
            db.add(org)
            db.flush()

        org.tagline = "Hệ điều hành Quản trị Cuộc họp & Điều phối Tri thức AI Doanh nghiệp (DX-OS)"
        org.industry = "Enterprise AI & Cloud Infrastructure"
        org.size = "250 - 500 nhân sự"
        org.website = "https://axiom-protocol.enterprise.vn"
        org.headquarters = "Tòa nhà Deutsches Haus, 33 Lê Duẩn, Quận 1, TP. Hồ Chí Minh"
        org.tax_id = "0318899452"
        org.description = (
            "Axiom Enterprise phát triển nền tảng giao thức hội nghị thông minh thời gian thực, "
            "tích hợp nhận dạng giọng nói Faster-Whisper, dịch thuật song ngữ CTranslate2, "
            "bóc tách quyết định chiến lược và đồng bộ hóa không gian quản trị dự án Mini Jira."
        )

        owner_om = (
            db.query(models.OrganizationMember)
            .filter(
                models.OrganizationMember.organization_id == org.id,
                models.OrganizationMember.user_id == owner.id,
            )
            .first()
        )
        if not owner_om:
            db.add(
                models.OrganizationMember(
                    organization_id=org.id,
                    user_id=owner.id,
                    role_id=roles["OWNER"].id,
                    status=models.OrgMemberStatusEnum.ACTIVE,
                )
            )
        else:
            owner_om.role_id = roles["OWNER"].id
            owner_om.status = models.OrgMemberStatusEnum.ACTIVE

        # ------------------------------------------------------------------
        # 3. Five Functional Departments + Real Employees (Managers & Members)
        # ------------------------------------------------------------------
        dept_definitions = [
            {
                "name": "Bộ Phận Nhân Sự & Tuyển Dụng",
                "description": "[ICON:groups] Quản trị nguồn nhân lực, thu hút nhân tài công nghệ cao, đánh giá năng lực ứng viên AI và phát triển văn hóa doanh nghiệp.",
                "project_key": "AXM",
                "project_name": "Axiom Operations & Talent Workspace",
                "project_desc": "Không gian quản trị tuyển dụng nhân tài AI, quy trình Onboarding, khung năng lực OKRs và chính sách nhân sự toàn công ty.",
                "manager": {
                    "email": "manager@axiom.com",
                    "full_name": "Phạm Thu Hương",
                    "job_title": "Trưởng Bộ Phận Nhân Sự & Tuyển Dụng (HR Director)",
                    "phone": "0901234501",
                    "bio": "10+ năm kinh nghiệm quản trị nhân sự tập đoàn công nghệ, chuyên sâu xây dựng quy trình tuyển dụng AI và khung năng lực Agile.",
                },
                "members": [
                    {
                        "email": "member@axiom.com",
                        "full_name": "Nguyễn Văn An",
                        "job_title": "Chuyên viên Tuyển dụng Kỹ thuật Cấp cao (Senior Tech Recruiter)",
                        "phone": "0901234502",
                        "bio": "Phụ trách săn đón nhân tài AI/ML, Backend và đánh giá hồ sơ ứng viên trên hệ thống Axiom Assessment.",
                    },
                    {
                        "email": "maianh.hr@axiom.com",
                        "full_name": "Lê Thị Mai Anh",
                        "job_title": "Chuyên viên Quản trị Đãi ngộ & Phúc lợi (C&B Lead)",
                        "phone": "0901234503",
                        "bio": "Chuyên trách chính sách lương thưởng, bảo hiểm, thuế TNCN và tối ưu ngân sách đãi ngộ nhân sự.",
                    },
                    {
                        "email": "bao.hr@axiom.com",
                        "full_name": "Trần Quốc Bảo",
                        "job_title": "Chuyên viên Đào tạo & Phát triển Năng lực (L&D Specialist)",
                        "phone": "0901234504",
                        "bio": "Thiết kế lộ trình hội nhập Onboarding 30-60-90 ngày và chương trình đào tạo nội bộ.",
                    },
                    {
                        "email": "diep.hr@axiom.com",
                        "full_name": "Đỗ Ngọc Diệp",
                        "job_title": "Chuyên viên Văn hóa Doanh nghiệp & Gắn kết (Employee Experience)",
                        "phone": "0901234505",
                        "bio": "Phát triển môi trường làm việc hiệu suất cao và truyền thông nội bộ.",
                    },
                    {
                        "email": "khang.hr@axiom.com",
                        "full_name": "Hoàng Minh Khang",
                        "job_title": "Chuyên viên Phân tích Dữ liệu Nhân sự (HR Data Analyst)",
                        "phone": "0901234506",
                        "bio": "Phân tích chỉ số hiệu suất phòng ban, tỷ lệ giữ chân nhân tài và báo cáo KPI định kỳ.",
                    },
                ],
            },
            {
                "name": "Bộ Phận Kỹ Thuật AI & Nghiên Cứu R&D",
                "description": "[ICON:psychology] Nghiên cứu và phát triển lõi trí tuệ nhân tạo: nhận dạng giọng nói Faster-Whisper, dịch máy CTranslate2, trích xuất quyết định LLM Ollama và RAG Vector Search.",
                "project_key": "AIE",
                "project_name": "Axiom AI Engine & Neural R&D",
                "project_desc": "Không gian nghiên cứu và tối ưu hóa mô hình ASR Faster-Whisper, dịch song ngữ CTranslate2 INT8, LLM Action Item Extraction và Hybrid Semantic Search.",
                "manager": {
                    "email": "long.le@axiom.com",
                    "full_name": "Lê Hoàng Long",
                    "job_title": "Trưởng Bộ Phận Kỹ Thuật AI & R&D (Head of AI Research)",
                    "phone": "0902234501",
                    "bio": "Tiến sĩ Khoa học Máy tính, chuyên gia kiến trúc mô hình ngôn ngữ lớn (LLM), Speech-to-Text độ trễ thấp và hệ thống RAG doanh nghiệp.",
                },
                "members": [
                    {
                        "email": "ngoc.tran@axiom.com",
                        "full_name": "Trần Bảo Ngọc",
                        "job_title": "Kỹ sư Nghiên cứu NLP & LLM Cấp cao (Senior NLP Engineer)",
                        "phone": "0902234502",
                        "bio": "Tinh chỉnh mô hình Qwen/Llama phục vụ trích xuất Action Items và Quyết định cuộc họp tiếng Việt.",
                    },
                    {
                        "email": "huy.dang@axiom.com",
                        "full_name": "Đặng Quốc Huy",
                        "job_title": "Kỹ sư Hạ tầng MLOps & Distributed Inference",
                        "phone": "0902234503",
                        "bio": "Tối ưu hóa hiệu năng suy luận GPU/CPU int8, quản lý pipeline huấn luyện và benchmark mô hình.",
                    },
                    {
                        "email": "my.vo@axiom.com",
                        "full_name": "Võ Thảo My",
                        "job_title": "Kỹ sư Xử lý Tiếng nói & Âm thanh (Speech & ASR Engineer)",
                        "phone": "0902234504",
                        "bio": "Chuyên trách Silero VAD, khử nhiễu âm thanh phòng họp và tối ưu Faster-Whisper Large-v3.",
                    },
                    {
                        "email": "kiet.ai@axiom.com",
                        "full_name": "Phan Tuấn Kiệt",
                        "job_title": "Kỹ sư Tìm kiếm Ngữ nghĩa & Vector RAG (RAG Engineer)",
                        "phone": "0902234505",
                        "bio": "Xây dựng thuật toán Hybrid Search kết hợp BM25/FTS và Vector Cosine Similarity cho Kho Tri thức.",
                    },
                    {
                        "email": "ha.ai@axiom.com",
                        "full_name": "Bùi Thanh Hà",
                        "job_title": "Chuyên gia Đánh giá Chất lượng Mô hình (AI Evaluation Lead)",
                        "phone": "0902234506",
                        "bio": "Xây dựng bộ tập dữ liệu kiểm thử WER/BLEU/F1 và hệ thống RAG Feedback Learning tự hiệu chỉnh.",
                    },
                ],
            },
            {
                "name": "Bộ Phận Kỹ Thuật & Công Nghệ",
                "description": "[ICON:code] Xây dựng kiến trúc hệ thống lõi DX-OS, hạ tầng vi dịch vụ FastAPI, truyền thông thời gian thực WebRTC/LiveKit, bảo mật đám mây và vận hành DevSecOps.",
                "project_key": "ENG",
                "project_name": "Axiom Core Platform & Cloud Infrastructure",
                "project_desc": "Không gian phát triển hệ thống Backend FastAPI, WebRTC LiveKit Media Server, giao diện Next.js 16, thông báo SSE và hạ tầng Docker/Kubernetes.",
                "manager": {
                    "email": "khoa.eng@axiom.com",
                    "full_name": "Trần Minh Khoa",
                    "job_title": "Giám Đốc Kỹ Thuật Phần Mềm (VP of Engineering)",
                    "phone": "0903234501",
                    "bio": "Kiến trúc sư hệ thống phân tán với 12 năm kinh nghiệm thiết kế nền tảng SaaS đa tổ chức (Multi-Tenant) chịu tải cao và WebRTC thời gian thực.",
                },
                "members": [
                    {
                        "email": "thinh.eng@axiom.com",
                        "full_name": "Nguyễn Đức Thịnh",
                        "job_title": "Kỹ sư Hệ thống Backend Chính (Principal Backend Engineer)",
                        "phone": "0903234502",
                        "bio": "Phụ trách kiến trúc API FastAPI, SQLAlchemy ORM, phân quyền RBAC đa tổ chức và luồng SSE Notifications.",
                    },
                    {
                        "email": "hung.eng@axiom.com",
                        "full_name": "Phạm Gia Hưng",
                        "job_title": "Kỹ sư Hạ tầng Truyền thông Thời gian thực (WebRTC/LiveKit Lead)",
                        "phone": "0903234503",
                        "bio": "Vận hành cụm máy chủ LiveKit SFU, đồng bộ luồng âm thanh PCM qua WebSocket và Babel Fish Worker.",
                    },
                    {
                        "email": "trang.eng@axiom.com",
                        "full_name": "Lương Thu Trang",
                        "job_title": "Kỹ sư Giao diện Frontend Cấp cao (Senior Frontend Architect)",
                        "phone": "0903234504",
                        "bio": "Phát triển giao diện Next.js 16, React 19, bảng kéo thả Mini Jira Kanban và lịch họp tương tác chống CLS.",
                    },
                    {
                        "email": "nam.eng@axiom.com",
                        "full_name": "Vũ Hoàng Nam",
                        "job_title": "Kỹ sư DevSecOps & Bảo mật Hạ tầng (Cloud Security Engineer)",
                        "phone": "0903234505",
                        "bio": "Quản trị container Docker, CI/CD, bảo mật lưu trữ tệp đính kèm chống Path Traversal và giám sát Prometheus.",
                    },
                    {
                        "email": "thao.eng@axiom.com",
                        "full_name": "Đinh Phương Thảo",
                        "job_title": "Trưởng Nhóm Kiểm thử Tự động (QA Automation Lead)",
                        "phone": "0903234506",
                        "bio": "Phụ trách bộ kiểm thử tích hợp pytest, E2E Playwright và kiểm định chất lượng bản phát hành.",
                    },
                ],
            },
            {
                "name": "Bộ Phận Sản Phẩm & Thiết Kế",
                "description": "[ICON:palette] Định hình chiến lược sản phẩm Axiom DX-OS, nghiên cứu trải nghiệm người dùng doanh nghiệp (Enterprise UX/UI), quản lý lộ trình tính năng và hệ thống thiết kế.",
                "project_key": "PROD",
                "project_name": "Axiom Enterprise UX & Product Roadmap",
                "project_desc": "Không gian quản lý lộ trình sản phẩm DX-OS, hệ thống Design System Sovereign, nghiên cứu trải nghiệm phòng họp thông minh và tối ưu chuyển đổi.",
                "manager": {
                    "email": "huong.prod@axiom.com",
                    "full_name": "Nguyễn Lan Hương",
                    "job_title": "Trưởng Bộ Phận Sản Phẩm & Thiết Kế (Head of Product & Design)",
                    "phone": "0904234501",
                    "bio": "Chuyên gia quản trị sản phẩm B2B SaaS, dẫn dắt chiến lược trải nghiệm hội nghị thông minh và hệ thống thiết kế Sovereign UI.",
                },
                "members": [
                    {
                        "email": "tuan.prod@axiom.com",
                        "full_name": "Lê Minh Tuấn",
                        "job_title": "Quản lý Sản phẩm Cấp cao (Senior Product Manager)",
                        "phone": "0904234502",
                        "bio": "Xây dựng đặc tả PRD cho phân hệ Mini Jira Workspace, Lộ trình Gantt và Báo cáo Biên bản Họp tự động.",
                    },
                    {
                        "email": "linh.prod@axiom.com",
                        "full_name": "Trịnh Khánh Linh",
                        "job_title": "Trưởng Nhóm Thiết kế Hệ thống Giao diện (Lead Product Designer)",
                        "phone": "0904234503",
                        "bio": "Thiết kế hệ thống Design Tokens, chế độ Sáng/Tối và chuẩn hóa kích thước chống nhảy giao diện (Zero-CLS).",
                    },
                    {
                        "email": "bao.prod@axiom.com",
                        "full_name": "Hoàng Gia Bảo",
                        "job_title": "Chuyên viên Nghiên cứu Trải nghiệm Người dùng (UX Researcher)",
                        "phone": "0904234504",
                        "bio": "Phân tích hành vi người dùng trong cuộc họp trực tuyến, khảo sát mức độ hài lòng CSAT/NPS.",
                    },
                    {
                        "email": "truc.prod@axiom.com",
                        "full_name": "Ngô Thanh Trúc",
                        "job_title": "Chuyên viên Phân tích Nghiệp vụ Doanh nghiệp (Lead Business Analyst)",
                        "phone": "0904234505",
                        "bio": "Chuẩn hóa quy trình nghiệp vụ đa phòng ban, ma trận phân quyền RBAC và luồng phê duyệt cuộc họp.",
                    },
                ],
            },
            {
                "name": "Bộ Phận Tài Chính & Vận Hành",
                "description": "[ICON:account_balance] Quản lý ngân sách doanh nghiệp, kiểm toán nội bộ, tối ưu chi phí vận hành hạ tầng đám mây (FinOps), pháp chế và tuân thủ tiêu chuẩn bảo mật ISO/SOC2.",
                "project_key": "FIN",
                "project_name": "Axiom FinOps, Compliance & Governance",
                "project_desc": "Không gian hoạch định ngân sách R&D, tối ưu chi phí GPU/Cloud FinOps, kiểm toán tuân thủ ISO 27001/SOC2 và quản trị hợp đồng doanh nghiệp.",
                "manager": {
                    "email": "hung.fin@axiom.com",
                    "full_name": "Đặng Văn Hùng",
                    "job_title": "Trưởng Bộ Phận Tài Chính & Vận Hành (Head of Finance & Operations)",
                    "phone": "0905234501",
                    "bio": "Chuyên gia hoạch định tài chính công nghệ (FinOps) và quản trị rủi ro tuân thủ doanh nghiệp chuẩn quốc tế.",
                },
                "members": [
                    {
                        "email": "anh.fin@axiom.com",
                        "full_name": "Vũ Thị Ngọc Ánh",
                        "job_title": "Trưởng Nhóm Hoạch định & Phân tích Tài chính (FP&A Lead)",
                        "phone": "0905234502",
                        "bio": "Lập kế hoạch ngân sách quý/năm, theo dõi dòng tiền dự án và hiệu quả đầu tư R&D (ROI).",
                    },
                    {
                        "email": "duc.fin@axiom.com",
                        "full_name": "Phan Minh Đức",
                        "job_title": "Chuyên viên Tối ưu Chi phí Hạ tầng Đám mây (Cloud FinOps Analyst)",
                        "phone": "0905234503",
                        "bio": "Giám sát chi phí cụm máy chủ GPU suy luận AI, lưu trữ S3/PostgreSQL và băng thông WebRTC.",
                    },
                    {
                        "email": "tam.fin@axiom.com",
                        "full_name": "Lý Thanh Tâm",
                        "job_title": "Chuyên viên Kiểm toán Nội bộ & Tuân thủ Pháp chế (Compliance Lead)",
                        "phone": "0905234504",
                        "bio": "Đảm bảo tuân thủ quy định bảo vệ dữ liệu cá nhân (PDPD/GDPR), kiểm toán nhật ký SOC và chứng nhận ISO 27001.",
                    },
                    {
                        "email": "viet.fin@axiom.com",
                        "full_name": "Trương Quốc Việt",
                        "job_title": "Chuyên viên Vận hành & Mua sắm Doanh nghiệp (Operations Specialist)",
                        "phone": "0905234505",
                        "bio": "Quản lý đối tác cung ứng phần cứng, bản quyền phần mềm và vận hành văn phòng thông minh.",
                    },
                ],
            },
        ]

        dept_map: dict[str, dict] = {}

        def _upsert_user(u_info: dict, org_role_name: str, dept: models.Department, dept_role_name: str) -> models.User:
            user = db.query(models.User).filter(models.User.email == u_info["email"]).first()
            if not user:
                user = models.User(
                    email=u_info["email"],
                    full_name=u_info["full_name"],
                    password_hash=default_pw_hash,
                    job_title=u_info["job_title"],
                    phone=u_info["phone"],
                    bio=u_info["bio"],
                    is_active=True,
                )
                db.add(user)
                db.flush()
            else:
                user.full_name = u_info["full_name"]
                user.job_title = u_info["job_title"]
                user.phone = u_info["phone"]
                user.bio = u_info["bio"]
                user.is_active = True
                if not user.password_hash:
                    user.password_hash = default_pw_hash

            om = (
                db.query(models.OrganizationMember)
                .filter(
                    models.OrganizationMember.organization_id == org.id,
                    models.OrganizationMember.user_id == user.id,
                )
                .first()
            )
            if not om:
                db.add(
                    models.OrganizationMember(
                        organization_id=org.id,
                        user_id=user.id,
                        role_id=roles[org_role_name].id,
                        status=models.OrgMemberStatusEnum.ACTIVE,
                    )
                )
            else:
                om.role_id = roles[org_role_name].id
                om.status = models.OrgMemberStatusEnum.ACTIVE

            # Remove user from other departments in this org so department assignment is clean and unambiguous
            existing_dms = (
                db.query(models.DepartmentMember)
                .join(models.Department, models.Department.id == models.DepartmentMember.department_id)
                .filter(
                    models.Department.organization_id == org.id,
                    models.DepartmentMember.user_id == user.id,
                    models.DepartmentMember.department_id != dept.id,
                )
                .all()
            )
            for edm in existing_dms:
                db.delete(edm)

            dm = (
                db.query(models.DepartmentMember)
                .filter(
                    models.DepartmentMember.department_id == dept.id,
                    models.DepartmentMember.user_id == user.id,
                )
                .first()
            )
            if not dm:
                db.add(
                    models.DepartmentMember(
                        department_id=dept.id,
                        user_id=user.id,
                        role_id=roles[dept_role_name].id,
                    )
                )
            else:
                dm.role_id = roles[dept_role_name].id

            db.flush()
            return user

        for d_def in dept_definitions:
            dept = (
                db.query(models.Department)
                .filter(
                    models.Department.organization_id == org.id,
                    models.Department.name == d_def["name"],
                )
                .first()
            )
            if not dept:
                dept = models.Department(
                    organization_id=org.id,
                    name=d_def["name"],
                    description=d_def["description"],
                )
                db.add(dept)
                db.flush()
            else:
                dept.description = d_def["description"]

            mgr_user = _upsert_user(d_def["manager"], "MANAGER", dept, "MANAGER")
            member_users = [
                _upsert_user(m_info, "MEMBER", dept, "MEMBER")
                for m_info in d_def["members"]
            ]

            dept_map[d_def["project_key"]] = {
                "dept": dept,
                "def": d_def,
                "manager": mgr_user,
                "members": member_users,
            }

        # Clean up empty auto-generated meeting Jira project 'HKBP' if it has 0 issues
        hkbp = db.query(models.JiraProject).filter(models.JiraProject.key == "HKBP").first()
        if hkbp:
            hkbp_issues = db.query(models.Issue).filter(models.Issue.project_id == hkbp.id).count()
            if hkbp_issues == 0:
                db.query(models.Sprint).filter(models.Sprint.project_id == hkbp.id).delete()
                db.delete(hkbp)
                db.flush()

        # ------------------------------------------------------------------
        # 4. Mini Jira Workspaces: Projects, Sprints, Issues, Subtasks, Comments, Attachments
        # ------------------------------------------------------------------
        department_roadmaps = {
            "AXM": {
                "sprints": [
                    ("AXM Sprint 1: Chuẩn hóa Khung Năng Lực & Tuyển Dụng AI", "Hoàn thiện bộ tiêu chí đánh giá kỹ sư AI và cổng tuyển dụng trực tuyến", -21, -7, models.SprintStatusEnum.CLOSED),
                    ("AXM Sprint 2: Tự Động Hóa Onboarding & Đánh Giá KPI Quý 4", "Vận hành quy trình hội nhập 30-60-90 ngày và khảo sát hiệu suất nhân sự", -6, 10, models.SprintStatusEnum.ACTIVE),
                    ("AXM Sprint 3: Quy Hoạch Nhân Tài & Đãi Ngộ Năm 2027", "Xây dựng kế hoạch biên chế nhân sự và ngân sách thưởng hiệu suất năm mới", 11, 25, models.SprintStatusEnum.PENDING),
                ],
                "issues": [
                    {
                        "summary": "Thiết lập tiêu chuẩn đánh giá năng lực ứng viên Kỹ sư AI & LLM",
                        "description": "Xây dựng ma trận chấm điểm năng lực kỹ thuật tự động trên hệ thống Axiom Assessment.\n- [x] Chuẩn hóa bộ câu hỏi lý thuyết NLP, Whisper ASR và RAG\n- [x] Thiết lập thang điểm Radar Chart 5 trục năng lực\n- [ ] Kiểm thử quy trình chấm điểm tự động với Bộ phận R&D",
                        "type": models.IssueTypeEnum.EPIC,
                        "status": models.IssueStatusEnum.IN_PROGRESS,
                        "priority": models.IssuePriorityEnum.CRITICAL,
                        "points": 8,
                        "assignee_idx": 0,
                        "start_offset": -5,
                        "due_offset": 4,
                        "sprint_idx": 1,
                        "subtasks": [
                            ("Biên soạn 30 câu hỏi tình huống kiến trúc LLM & RAG", models.IssueStatusEnum.DONE),
                            ("Hiệu chỉnh trọng số chấm điểm tự động AI Scorecard", models.IssueStatusEnum.IN_PROGRESS),
                        ],
                        "comments": [
                            "Đã hoàn tất bộ đề chuẩn hóa cùng anh Lê Hoàng Long (Trưởng bộ phận AI R&D). Đang tích hợp vào cổng Candidate Assessment.",
                        ],
                    },
                    {
                        "summary": "Hoàn thiện quy trình tiếp nhận nhân sự mới (Digital Onboarding 30-60-90)",
                        "description": "Số hóa 100% tài liệu hướng dẫn hội nhập, cấp quyền tài khoản SSO và phân công Mentor tự động.\n- [x] Ban hành sổ tay văn hóa doanh nghiệp Axiom DX-OS\n- [x] Tự động hóa cấp phát tài khoản định danh đa tổ chức\n- [x] Nghiệm thu quy trình cùng 5 bộ phận chức năng",
                        "type": models.IssueTypeEnum.STORY,
                        "status": models.IssueStatusEnum.DONE,
                        "priority": models.IssuePriorityEnum.HIGH,
                        "points": 5,
                        "assignee_idx": 2,
                        "start_offset": -12,
                        "due_offset": -2,
                        "sprint_idx": 0,
                        "subtasks": [
                            ("Chuẩn hóa checklist bàn giao thiết bị & quyền truy cập RBAC", models.IssueStatusEnum.DONE),
                        ],
                        "comments": [
                            "Quy trình Onboarding mới giúp rút ngắn 45% thời gian làm quen hệ thống của nhân sự mới.",
                        ],
                    },
                    {
                        "summary": "Tối ưu hóa bảng khảo sát phỏng vấn kỹ thuật trực tuyến & LiveKit Room",
                        "description": "Tích hợp biểu mẫu chấm điểm trực tiếp ngay trong phòng phỏng vấn LiveKit cho Hội đồng tuyển dụng.\n- [x] Đồng bộ lịch phỏng vấn với Google/Outlook Calendar\n- [ ] Bổ sung tính năng ghi chú nhanh theo từng mốc thời gian phát biểu",
                        "type": models.IssueTypeEnum.TASK,
                        "status": models.IssueStatusEnum.TODO,
                        "priority": models.IssuePriorityEnum.HIGH,
                        "points": 5,
                        "assignee_idx": 0,
                        "start_offset": 1,
                        "due_offset": 9,
                        "sprint_idx": 1,
                        "subtasks": [
                            ("Thiết kế biểu mẫu đánh giá nhanh 6 tiêu chí cốt lõi", models.IssueStatusEnum.TODO),
                        ],
                        "comments": [],
                    },
                    {
                        "summary": "Xây dựng chính sách bảo lưu & ẩn danh hóa dữ liệu hồ sơ tuyển dụng",
                        "description": "Đảm bảo tuân thủ quy định bảo vệ dữ liệu cá nhân ứng viên theo chuẩn ISO 27001 và Nghị định 13/2023/NĐ-CP.\n- [x] Thiết lập cơ chế tự động thu hồi CV quá hạn lưu trữ 180 ngày\n- [x] Mã hóa đường dẫn tệp đính kèm hồ sơ ứng viên",
                        "type": models.IssueTypeEnum.STORY,
                        "status": models.IssueStatusEnum.DONE,
                        "priority": models.IssuePriorityEnum.HIGH,
                        "points": 5,
                        "assignee_idx": 1,
                        "start_offset": -14,
                        "due_offset": -4,
                        "sprint_idx": 0,
                        "subtasks": [],
                        "comments": ["Đã được Bộ phận Pháp chế & Kiểm toán nghiệm thu đạt chuẩn 100%."],
                    },
                    {
                        "summary": "Rà soát cấu trúc lương thưởng C&B và chế độ đãi ngộ nhân tài AI Quý 4",
                        "description": "Đối chiếu mặt bằng đãi ngộ thị trường công nghệ cao và đề xuất gói giữ chân kỹ sư chủ chốt.\n- [x] Thu thập dữ liệu benchmark lương ngành AI/Cloud năm 2026\n- [x] Lập bảng tính ngân sách thưởng hiệu suất theo điểm Story Points\n- [ ] Trình Chủ tịch HĐQT phê duyệt phương án cuối cùng",
                        "type": models.IssueTypeEnum.TASK,
                        "status": models.IssueStatusEnum.IN_REVIEW,
                        "priority": models.IssuePriorityEnum.CRITICAL,
                        "points": 8,
                        "assignee_idx": 1,
                        "start_offset": -4,
                        "due_offset": 2,
                        "sprint_idx": 1,
                        "subtasks": [
                            ("Tổng hợp bảng phân bổ quỹ thưởng theo 5 bộ phận", models.IssueStatusEnum.DONE),
                            ("Thẩm định chéo cùng Bộ phận Tài chính & Vận hành", models.IssueStatusEnum.DONE),
                        ],
                        "comments": ["Báo cáo C&B đã đính kèm bản PDF chi tiết, đang chờ chị Phạm Thu Hương duyệt lần cuối."],
                    },
                    {
                        "summary": "Tổ chức chương trình Đào tạo Nội bộ: Làm chủ Giao thức Họp AI DX-OS",
                        "description": "Đào tạo toàn bộ 100% nhân sự sử dụng thành thạo trợ lý họp AI, bóc tách công việc và tìm kiếm Kho Tri thức.\n- [x] Chuẩn bị học liệu video và tài liệu hướng dẫn thực hành\n- [ ] Tổ chức 3 buổi Workshop thực chiến cho khối Kỹ thuật và Vận hành",
                        "type": models.IssueTypeEnum.TASK,
                        "status": models.IssueStatusEnum.IN_PROGRESS,
                        "priority": models.IssuePriorityEnum.MEDIUM,
                        "points": 3,
                        "assignee_idx": 2,
                        "start_offset": -2,
                        "due_offset": 6,
                        "sprint_idx": 1,
                        "subtasks": [],
                        "comments": ["Đã có 85% nhân sự đăng ký tham gia buổi Workshop chiều Thứ Sáu."],
                    },
                    {
                        "summary": "Khảo sát chỉ số gắn kết nhân sự (eNPS) và sức khỏe tinh thần cuối năm",
                        "description": "Triển khai khảo sát ẩn danh toàn công ty nhằm nâng cao chất lượng môi trường làm việc Hybrid.\n- [x] Thiết kế bộ 20 câu hỏi khảo sát eNPS\n- [x] Gửi thông báo tự động tới toàn bộ thành viên qua hệ thống",
                        "type": models.IssueTypeEnum.TASK,
                        "status": models.IssueStatusEnum.IN_REVIEW,
                        "priority": models.IssuePriorityEnum.MEDIUM,
                        "points": 3,
                        "assignee_idx": 3,
                        "start_offset": -6,
                        "due_offset": 1,
                        "sprint_idx": 1,
                        "subtasks": [],
                        "comments": ["Tỷ lệ phản hồi đạt 92%, điểm eNPS sơ bộ đạt +64 (mức rất tích cực)."],
                    },
                    {
                        "summary": "Phân tích báo cáo biến động nhân sự & hiệu suất hoàn thành Sprint đa phòng ban",
                        "description": "Kết xuất dữ liệu từ Analytics API để đánh giá tốc độ hoàn thành nhiệm vụ (Velocity) của từng bộ phận.\n- [x] Thu thập chỉ số hoàn thành task của 5 phòng ban\n- [x] Lập biểu đồ so sánh hiệu suất trước và sau khi áp dụng Axiom AI",
                        "type": models.IssueTypeEnum.STORY,
                        "status": models.IssueStatusEnum.DONE,
                        "priority": models.IssuePriorityEnum.HIGH,
                        "points": 5,
                        "assignee_idx": 4,
                        "start_offset": -9,
                        "due_offset": -1,
                        "sprint_idx": 1,
                        "subtasks": [],
                        "comments": ["Năng suất xử lý công việc sau cuộc họp tăng 38% nhờ tự động đồng bộ Action Items sang Mini Jira."],
                    },
                    {
                        "summary": "Hoạch định chỉ tiêu tuyển dụng (Headcount Plan) Quý 1/2027 cho 5 bộ phận",
                        "description": "Phối hợp với các Trưởng bộ phận xác định nhu cầu mở rộng đội ngũ kỹ sư và chuyên viên năm 2027.\n- [ ] Thu thập đề xuất định biên từ 5 Trưởng phòng\n- [ ] Cân đối định mức ngân sách tuyển dụng",
                        "type": models.IssueTypeEnum.TASK,
                        "status": models.IssueStatusEnum.TODO,
                        "priority": models.IssuePriorityEnum.MEDIUM,
                        "points": 5,
                        "assignee_idx": 4,
                        "start_offset": 4,
                        "due_offset": 14,
                        "sprint_idx": 2,
                        "subtasks": [],
                        "comments": [],
                    },
                ],
            },
            "AIE": {
                "sprints": [
                    ("AIE Sprint 1: Lõi Nhận Dạng Giọng Nói Faster-Whisper & CTranslate2", "Tối ưu độ trễ nhận dạng tiếng Việt và dịch song ngữ dưới 200ms", -22, -8, models.SprintStatusEnum.CLOSED),
                    ("AIE Sprint 2: Bóc Tách Quyết Định LLM & Tìm Kiếm Ngữ Nghĩa Hybrid", "Nâng cấp độ chính xác trích xuất Action Items và Vector Cosine Search", -7, 9, models.SprintStatusEnum.ACTIVE),
                    ("AIE Sprint 3: Phân Tách Đa Người Nói (Speaker Diarization v2)", "Nhận diện giọng nói đa luồng trong cuộc họp hội đồng lớn", 10, 24, models.SprintStatusEnum.PENDING),
                ],
                "issues": [
                    {
                        "summary": "Tối ưu hóa pipeline suy luận Ollama LLM độ trễ thấp cho trích xuất Action Items",
                        "description": "Tinh chỉnh cấu hình lượng tử hóa Q4_K_M và KV-cache giúp giảm 50% thời gian phản hồi khi kết thúc cuộc họp.\n- [x] Chuẩn hóa System Prompt cấu trúc JSON Schema nghiêm ngặt\n- [x] Tối ưu batching cho các biên bản cuộc họp dài trên 60 phút\n- [ ] Benchmark độ trễ trên môi trường Docker Production",
                        "type": models.IssueTypeEnum.EPIC,
                        "status": models.IssueStatusEnum.IN_PROGRESS,
                        "priority": models.IssuePriorityEnum.CRITICAL,
                        "points": 8,
                        "assignee_idx": 0,
                        "start_offset": -5,
                        "due_offset": 3,
                        "sprint_idx": 1,
                        "subtasks": [
                            ("Thiết kế bộ фильтр loại bỏ câu xã giao trước khi đưa vào LLM", models.IssueStatusEnum.DONE),
                            ("Đo kiểm thời gian phản hồi trung bình < 3.5 giây/biên bản", models.IssueStatusEnum.IN_PROGRESS),
                        ],
                        "comments": ["Độ chính xác F1-score trên tập dữ liệu hội nghị tiếng Việt hiện đạt 93.4%."],
                    },
                    {
                        "summary": "Xây dựng hạ tầng MLOps tự động hóa kiểm thử benchmark WER & BLEU",
                        "description": "Tự động chạy bộ đánh giá sai số từ (Word Error Rate) cho Faster-Whisper và điểm BLEU cho CTranslate2.\n- [x] Thiết lập tập dữ liệu chuẩn 500 đoạn ghi âm hội nghị song ngữ Việt-Anh\n- [x] Tích hợp báo cáo chất lượng mô hình tự động sau mỗi lần cập nhật",
                        "type": models.IssueTypeEnum.STORY,
                        "status": models.IssueStatusEnum.DONE,
                        "priority": models.IssuePriorityEnum.HIGH,
                        "points": 5,
                        "assignee_idx": 1,
                        "start_offset": -13,
                        "due_offset": -3,
                        "sprint_idx": 0,
                        "subtasks": [],
                        "comments": ["WER tiếng Việt giảm xuống còn 6.2%, tốc độ dịch VI<->EN đạt trung bình 135ms."],
                    },
                    {
                        "summary": "Tích hợp mô hình bóc tách thực thể (NER) nhận diện Người phụ trách & Deadline",
                        "description": "Tự động ánh xạ tên người được nhắc trong cuộc họp sang đúng User ID trong cơ sở dữ liệu tổ chức.\n- [x] Huấn luyện bộ nhận diện biểu thức thời gian tiếng Việt ('thứ sáu tuần này', 'cuối quý 4')\n- [ ] Xử lý trường hợp trùng tên nhân sự giữa các phòng ban",
                        "type": models.IssueTypeEnum.STORY,
                        "status": models.IssueStatusEnum.IN_PROGRESS,
                        "priority": models.IssuePriorityEnum.HIGH,
                        "points": 8,
                        "assignee_idx": 2,
                        "start_offset": -3,
                        "due_offset": 5,
                        "sprint_idx": 1,
                        "subtasks": [
                            ("chuẩn hóa bộ quy tắc quy đổi ngày tương đối sang ISO Timestamp", models.IssueStatusEnum.DONE),
                            ("Kết nối fuzzy-matching với bảng OrganizationMember", models.IssueStatusEnum.IN_PROGRESS),
                        ],
                        "comments": ["Tính năng ánh xạ tên tự động đã nhận diện chính xác 96% thành viên trong phòng họp."],
                    },
                    {
                        "summary": "Chuẩn hóa kiến trúc Hybrid Semantic Search kết hợp BM25/FTS và Vector Cosine",
                        "description": "Nâng cấp hệ thống tìm kiếm Kho Tri thức giúp truy xuất chính xác biên bản cuộc họp ngay cả khi tìm bằng từ đồng nghĩa.\n- [x] Xây dựng cụm khái niệm ngữ nghĩa song ngữ Việt-Anh (Semantic Concept Clusters)\n- [x] Kết hợp điểm khớp từ khóa chính xác với Cosine Similarity 256 chiều\n- [x] Viết đầy đủ unit test kiểm chứng độ cô lập đa tổ chức",
                        "type": models.IssueTypeEnum.EPIC,
                        "status": models.IssueStatusEnum.DONE,
                        "priority": models.IssuePriorityEnum.CRITICAL,
                        "points": 8,
                        "assignee_idx": 3,
                        "start_offset": -6,
                        "due_offset": 0,
                        "sprint_idx": 1,
                        "subtasks": [
                            ("Triển khai hàm chấm điểm Cosine Similarity chuẩn hóa L2", models.IssueStatusEnum.DONE),
                            ("Tích hợp hiển thị nhãn ngữ cảnh và mốc thời gian phát biểu", models.IssueStatusEnum.DONE),
                        ],
                        "comments": ["Đã hoàn thành và vượt qua toàn bộ bài kiểm thử Semantic Search với độ trễ < 5ms."],
                    },
                    {
                        "summary": "Khử nhiễu âm thanh nền & tối ưu ngưỡng Silero VAD cho phòng họp đông người",
                        "description": "Loại bỏ tiếng gõ bàn phím, tiếng quạt điều hòa và hiện tượng vọng âm (echo) khi nhiều người mở mic.\n- [x] Tinh chỉnh ngưỡng kích hoạt giọng nói VAD threshold = 0.45\n- [x] Tích hợp bộ lọc thông dải (band-pass filter) trước khi đẩy PCM qua WebSocket",
                        "type": models.IssueTypeEnum.TASK,
                        "status": models.IssueStatusEnum.IN_REVIEW,
                        "priority": models.IssuePriorityEnum.HIGH,
                        "points": 5,
                        "assignee_idx": 2,
                        "start_offset": -5,
                        "due_offset": 1,
                        "sprint_idx": 1,
                        "subtasks": [],
                        "comments": ["Đã thử nghiệm thực tế trong phòng họp 12 người, giảm 80% tỷ lệ nhận diện nhầm tạp âm."],
                    },
                    {
                        "summary": "Nâng cấp bộ khôi phục dấu câu & viết hoa tên riêng (Punctuation Restorer v2)",
                        "description": "Tự động chuẩn hóa văn bản thô từ ASR thành câu hoàn chỉnh có dấu chấm, phẩy và viết hoa thuật ngữ kỹ thuật.\n- [x] Bổ sung từ điển 1,200 thuật ngữ công nghệ, tài chính và tên phòng ban\n- [x] Tích hợp trực tiếp vào luồng hiển thị Live Subtitles",
                        "type": models.IssueTypeEnum.TASK,
                        "status": models.IssueStatusEnum.DONE,
                        "priority": models.IssuePriorityEnum.MEDIUM,
                        "points": 3,
                        "assignee_idx": 0,
                        "start_offset": -11,
                        "due_offset": -2,
                        "sprint_idx": 0,
                        "subtasks": [],
                        "comments": ["Phụ đề trực tiếp hiển thị rõ ràng, dễ đọc như biên bản do thư ký chuyên nghiệp soạn thảo."],
                    },
                    {
                        "summary": "Thẩm định cơ chế RAG Feedback Learning từ lịch sử chỉnh sửa của người dùng",
                        "description": "Tự động học từ các thao tác chỉnh sửa task của Trưởng phòng để cải thiện kết quả trích xuất cho các cuộc họp tiếp theo.\n- [x] Lưu trữ vector embedding của đoạn hội thoại gốc và bản chỉnh sửa\n- [x] Truy xuất Few-Shot Examples tương đồng nhất đưa vào ngữ cảnh LLM",
                        "type": models.IssueTypeEnum.STORY,
                        "status": models.IssueStatusEnum.IN_REVIEW,
                        "priority": models.IssuePriorityEnum.HIGH,
                        "points": 5,
                        "assignee_idx": 4,
                        "start_offset": -4,
                        "due_offset": 2,
                        "sprint_idx": 1,
                        "subtasks": [],
                        "comments": ["Đã kiểm thử 50 mẫu hiệu chỉnh thực tế, giảm 40% lỗi trích xuất lặp nhiệm vụ."],
                    },
                    {
                        "summary": "Tối ưu bộ nhớ VRAM/RAM khi nạp đồng thời Faster-Whisper và CTranslate2",
                        "description": "Chia sẻ bộ đệm bộ nhớ và giải phóng tensor rác giúp container AI vận hành ổn định 24/7 không rò rỉ bộ nhớ.\n- [ ] Thiết lập giới hạn worker pool và cơ chế preload thông minh\n- [ ] Giám sát mức tiêu thụ RAM dưới 4GB trên môi trường Docker",
                        "type": models.IssueTypeEnum.TASK,
                        "status": models.IssueStatusEnum.TODO,
                        "priority": models.IssuePriorityEnum.HIGH,
                        "points": 5,
                        "assignee_idx": 1,
                        "start_offset": 2,
                        "due_offset": 11,
                        "sprint_idx": 1,
                        "subtasks": [],
                        "comments": [],
                    },
                    {
                        "summary": "Nghiên cứu mô hình tóm tắt phân층 (Hierarchical Meeting Summarization) cho hội nghị dài",
                        "description": "Tóm tắt theo từng chủ đề Agenda trước khi tổng hợp thành Biên bản điều hành chung (Executive MOM).\n- [ ] Thiết kế pipeline Map-Reduce theo từng Topic cuộc họp\n- [ ] Đánh giá độ bao phủ thông tin quyết định quan trọng",
                        "type": models.IssueTypeEnum.STORY,
                        "status": models.IssueStatusEnum.TODO,
                        "priority": models.IssuePriorityEnum.MEDIUM,
                        "points": 8,
                        "assignee_idx": 4,
                        "start_offset": 5,
                        "due_offset": 16,
                        "sprint_idx": 2,
                        "subtasks": [],
                        "comments": [],
                    },
                ],
            },
            "ENG": {
                "sprints": [
                    ("ENG Sprint 1: Kiến Trúc Đa Tổ Chức (Multi-Tenant) & RBAC Cốt Lõi", "Chuyển đổi 100% API sang kiến trúc Organization và loại bỏ hoàn toàn Mock/LocalStorage", -20, -6, models.SprintStatusEnum.CLOSED),
                    ("ENG Sprint 2: Thông Báo Thời Gian Thực SSE, Analytics & Bảo Mật Lưu Trữ", "Triển khai luồng SSE tức thời, kết xuất Analytics NDJSON và gia cố kho tệp đính kèm 25MB", -5, 11, models.SprintStatusEnum.ACTIVE),
                    ("ENG Sprint 3: Mở Rộng Hạ Tầng Kubernetes & High-Availability LiveKit Cluster", "Đảm bảo khả năng chịu tải 500 phòng họp đồng thời với độ sẵn sàng 99.95%", 12, 26, models.SprintStatusEnum.PENDING),
                ],
                "issues": [
                    {
                        "summary": "Triển khai hệ thống thông báo thời gian thực qua Server-Sent Events (SSE)",
                        "description": "Phát sóng thông báo tức thời dưới 500ms khi giao việc trên Mini Jira hoặc khi có lịch họp mới.\n- [x] Xây dựng NotificationBroadcaster quản lý hàng đợi kết nối theo từng User\n- [x] Tích hợp Event Hook tự động tại các API tạo Issue, chuyển giao Issue và xếp lịch họp\n- [x] Kết nối chuông thông báo và Toast chống nhảy giao diện (Anti-CLS) trên Header",
                        "type": models.IssueTypeEnum.EPIC,
                        "status": models.IssueStatusEnum.DONE,
                        "priority": models.IssuePriorityEnum.CRITICAL,
                        "points": 8,
                        "assignee_idx": 0,
                        "start_offset": -5,
                        "due_offset": -1,
                        "sprint_idx": 1,
                        "subtasks": [
                            ("Xây dựng endpoint GET /api/v1/notifications/stream hỗ trợ xác thực JWT", models.IssueStatusEnum.DONE),
                            ("Thiết kế cơ chế deduplication chống trùng lặp thông báo trên React Header", models.IssueStatusEnum.DONE),
                        ],
                        "comments": ["Đã nghiệm thu E2E: thành viên nhận thông báo ngay lập tức trên trình duyệt mà không cần tải lại trang."],
                    },
                    {
                        "summary": "Gia cố bảo mật lưu trữ tệp đính kèm 4 lớp & dịch vụ dọn dẹp tệp mồ côi",
                        "description": "Chặn đứng nguy cơ tải lên mã độc thực thi (.exe, ELF, Mach-O, script shebang) và tấn công Path Traversal.\n- [x] Kiểm tra Whitelist phần mở rộng, MIME-type và chữ ký nhị phân File Magic Bytes\n- [x] Áp dụng giới hạn dung lượng 25MB/tệp và chuẩn hóa đường dẫn thực (realpath)\n- [x] Xây dựng dịch vụ thu hồi tệp mồ côi (cleanup_orphaned_attachments)",
                        "type": models.IssueTypeEnum.STORY,
                        "status": models.IssueStatusEnum.DONE,
                        "priority": models.IssuePriorityEnum.CRITICAL,
                        "points": 5,
                        "assignee_idx": 3,
                        "start_offset": -4,
                        "due_offset": 0,
                        "sprint_idx": 1,
                        "subtasks": [],
                        "comments": ["Đã vượt qua 6/6 kịch bản kiểm thử xâm nhập (Penetration Tests) với tệp giả mạo chữ ký MZ/PDF."],
                    },
                    {
                        "summary": "Tái cấu trúc Analytics API đa tổ chức và kết xuất dữ liệu lớn chuẩn NDJSON",
                        "description": "Cung cấp API tổng hợp chỉ số vận hành và xuất luồng dữ liệu cuộc họp, nhiệm vụ, nhật ký kiểm toán cho Chủ tịch/Admin.\n- [x] Phân quyền nghiêm ngặt chỉ cho phép OWNER và ADMIN kết xuất dữ liệu\n- [x] Bổ sung bản ghi meeting_record, task_record, action_item_record và audit_event\n- [x] Đấu nối nút Xuất Analytics trên trang Tổng quan Quản trị",
                        "type": models.IssueTypeEnum.STORY,
                        "status": models.IssueStatusEnum.DONE,
                        "priority": models.IssuePriorityEnum.HIGH,
                        "points": 5,
                        "assignee_idx": 0,
                        "start_offset": -6,
                        "due_offset": -1,
                        "sprint_idx": 1,
                        "subtasks": [],
                        "comments": ["Tính năng xuất báo cáo NDJSON đã hoạt động mượt mà trên giao diện Admin Overview."],
                    },
                    {
                        "summary": "Tối ưu hóa kết nối WebRTC LiveKit & tự động khôi phục luồng âm thanh khi rớt mạng",
                        "description": "Đảm bảo cuộc họp không bị gián đoạn phụ đề trực tiếp khi mạng Wi-Fi của người tham dự chập chờn.\n- [x] Cấu hình ICE/TURN fallback và exponential backoff cho WebSocket STT\n- [ ] Kiểm thử chịu tải 50 kết nối đồng thời trong cùng một phòng họp",
                        "type": models.IssueTypeEnum.TASK,
                        "status": models.IssueStatusEnum.IN_PROGRESS,
                        "priority": models.IssuePriorityEnum.HIGH,
                        "points": 8,
                        "assignee_idx": 1,
                        "start_offset": -3,
                        "due_offset": 4,
                        "sprint_idx": 1,
                        "subtasks": [
                            ("Đồng bộ trạng thái Reconnecting trên thanh trạng thái phòng họp", models.IssueStatusEnum.DONE),
                            ("Chạy kịch bản mô phỏng mất gói tin UDP 15%", models.IssueStatusEnum.IN_PROGRESS),
                        ],
                        "comments": ["Thời gian tự động kết nối lại luồng phụ đề hiện giảm xuống dưới 1.2 giây."],
                    },
                    {
                        "summary": "Chuẩn hóa giao diện Bảng Kanban 4 cột một hàng ngang & Lịch Tuần thích ứng 100%",
                        "description": "Đảm bảo 4 cột Kanban (Cần Làm, Đang Làm, Chờ Duyệt, Hoàn Thành) và Lịch 7 ngày hiển thị trọn vẹn không cần cuộn ngang trên Desktop.\n- [x] Thiết kế lưới CSS Grid cố định độ rộng cột và cuộn dọc độc lập từng cột\n- [x] Áp dụng khóa kích thước nút bấm (Dimension Locking) chống nhảy giao diện CLS",
                        "type": models.IssueTypeEnum.STORY,
                        "status": models.IssueStatusEnum.DONE,
                        "priority": models.IssuePriorityEnum.HIGH,
                        "points": 5,
                        "assignee_idx": 2,
                        "start_offset": -8,
                        "due_offset": -2,
                        "sprint_idx": 0,
                        "subtasks": [],
                        "comments": ["Điểm Cumulative Layout Shift (CLS) trên Lighthouse đạt 0.000 tuyệt đối."],
                    },
                    {
                        "summary": "Tích hợp hệ thống giám sát Prometheus Metrics & Cảnh báo sức khỏe Container",
                        "description": "Theo dõi thời gian phản hồi API (p95/p99), số lượng kết nối WebSocket đang mở và trạng thái PostgreSQL/Redis.\n- [x] Cấu hình endpoint /metrics chuẩn OpenMetrics trên FastAPI\n- [ ] Thiết lập ngưỡng cảnh báo tự động khi CPU vượt 85%",
                        "type": models.IssueTypeEnum.TASK,
                        "status": models.IssueStatusEnum.IN_PROGRESS,
                        "priority": models.IssuePriorityEnum.MEDIUM,
                        "points": 5,
                        "assignee_idx": 3,
                        "start_offset": -2,
                        "due_offset": 6,
                        "sprint_idx": 1,
                        "subtasks": [],
                        "comments": ["Đã thu thập đầy đủ histogram độ trễ của toàn bộ 45 API endpoints."],
                    },
                    {
                        "summary": "Kiểm thử hồi quy tự động toàn diện (Regression Suite) cho 20+ phân hệ API",
                        "description": "Đảm bảo 100% tính năng chuyển đổi từ Mock sang Real Database đều có bài kiểm thử tự động bảo vệ.\n- [x] Viết bộ test kiểm tra Policies, Attachments, Project Stars, Analytics, Notifications và Hybrid Search\n- [x] Xác nhận 19/19 bài kiểm thử cốt lõi vượt qua 100%",
                        "type": models.IssueTypeEnum.TASK,
                        "status": models.IssueStatusEnum.IN_REVIEW,
                        "priority": models.IssuePriorityEnum.HIGH,
                        "points": 5,
                        "assignee_idx": 4,
                        "start_offset": -4,
                        "due_offset": 1,
                        "sprint_idx": 1,
                        "subtasks": [],
                        "comments": ["Toàn bộ test suite chạy hoàn tất trong 2.5 giây với 0 lỗi hồi quy."],
                    },
                    {
                        "summary": "Tối ưu hóa chỉ mục (Database Indexing) cho truy vấn Lịch họp và Nhật ký Kiểm toán",
                        "description": "Tăng tốc độ tải trang Tổng quan Quản trị và Lịch tuần khi dữ liệu vượt mốc 100,000 bản ghi.\n- [ ] Bổ sung composite index trên (organization_id, department_id, scheduled_at)\n- [ ] Phân tích EXPLAIN ANALYZE trên PostgreSQL 16",
                        "type": models.IssueTypeEnum.TASK,
                        "status": models.IssueStatusEnum.TODO,
                        "priority": models.IssuePriorityEnum.MEDIUM,
                        "points": 3,
                        "assignee_idx": 0,
                        "start_offset": 2,
                        "due_offset": 10,
                        "sprint_idx": 1,
                        "subtasks": [],
                        "comments": [],
                    },
                    {
                        "summary": "Xây dựng cơ chế sao lưu tự động (Automated Encrypted Backup) cho PostgreSQL & Kho Tệp",
                        "description": "Thực hiện snapshot định kỳ mỗi 6 giờ kèm mã hóa AES-256 cho toàn bộ dữ liệu biên bản và đính kèm.\n- [ ] Viết kịch bản pg_dump nén và kiểm tra tính toàn vẹn SHA-256\n- [ ] Diễn tập khôi phục dữ liệu sau thảm họa (Disaster Recovery Drill)",
                        "type": models.IssueTypeEnum.STORY,
                        "status": models.IssueStatusEnum.TODO,
                        "priority": models.IssuePriorityEnum.HIGH,
                        "points": 5,
                        "assignee_idx": 3,
                        "start_offset": 6,
                        "due_offset": 18,
                        "sprint_idx": 2,
                        "subtasks": [],
                        "comments": [],
                    },
                ],
            },
            "PROD": {
                "sprints": [
                    ("PROD Sprint 1: Thiết Kế Hệ Thống Sovereign UI & Trải Nghiệm Phòng Họp", "Chuẩn hóa ngôn ngữ thiết kế Sovereign, thanh điều hướng nhanh và bố cục phòng họp trực quan", -19, -5, models.SprintStatusEnum.CLOSED),
                    ("PROD Sprint 2: Tối Ưu Hóa Lộ Trình Gantt, Lịch Kế Hoạch & Không Gian Mini Jira", "Đồng bộ trải nghiệm quản trị công việc xuyên suốt từ Chủ tịch -> Trưởng phòng -> Thành viên", -4, 12, models.SprintStatusEnum.ACTIVE),
                    ("PROD Sprint 3: Trải Nghiệm Di Động Đa Nền Tảng & Trợ Lý Họp Cá Nhân Hóa", "Tối ưu giao diện Tablet/Mobile cho lãnh đạo di chuyển và bảng tóm tắt thông minh", 13, 27, models.SprintStatusEnum.PENDING),
                ],
                "issues": [
                    {
                        "summary": "Thiết kế biểu đồ Lộ trình Gantt & Lịch Kế hoạch phòng ban đa chiều",
                        "description": "Cho phép Ban Giám Đốc và Trưởng bộ phận theo dõi trực quan tiến độ nhiệm vụ theo dòng thời gian 14/21/30/60 ngày.\n- [x] Thiết kế thanh tiến độ màu sắc riêng biệt theo mã từng bộ phận (ENG, PROD, BIZ, OPS, FIN)\n- [x] Bổ sung bộ lọc theo Phòng ban, Trạng thái và điều hướng Quý/Tháng nhanh\n- [x] Hiển thị popup chi tiết nhiệm vụ khi nhấn vào thanh tiến độ",
                        "type": models.IssueTypeEnum.EPIC,
                        "status": models.IssueStatusEnum.DONE,
                        "priority": models.IssuePriorityEnum.CRITICAL,
                        "points": 8,
                        "assignee_idx": 1,
                        "start_offset": -10,
                        "due_offset": -2,
                        "sprint_idx": 0,
                        "subtasks": [
                            ("Chuẩn hóa bảng màu nhận diện 5 bộ phận chức năng", models.IssueStatusEnum.DONE),
                            ("Tối ưu hiển thị thanh tác vụ kéo dài qua nhiều tuần trên Lịch tháng", models.IssueStatusEnum.DONE),
                        ],
                        "comments": ["Giao diện Gantt và Lịch công tác được Ban Giám Đốc đánh giá rất trực quan, dễ theo dõi."],
                    },
                    {
                        "summary": "Chuẩn hóa quy tắc chống biến dạng giao diện (Anti-Layout-Shift / Zero-CLS Design System)",
                        "description": "Khóa cứng kích thước các nút chọn bộ lọc (Dropdown Select), nhãn vai trò và thanh chuyển tab nhanh.\n- [x] Loại bỏ các chú thích ngoặc đơn dài dòng trên nút Trigger\n- [x] Đưa mô tả chi tiết và badge phụ vào bên trong danh sách menu xổ xuống\n- [x] Bọc toàn bộ nhãn động bằng thuộc tính truncate kèm Tooltip đầy đủ",
                        "type": models.IssueTypeEnum.STORY,
                        "status": models.IssueStatusEnum.DONE,
                        "priority": models.IssuePriorityEnum.HIGH,
                        "points": 5,
                        "assignee_idx": 1,
                        "start_offset": -7,
                        "due_offset": -1,
                        "sprint_idx": 0,
                        "subtasks": [],
                        "comments": ["Đã ban hành thành quy chuẩn bắt buộc trong tài liệu thiết kế hệ thống."],
                    },
                    {
                        "summary": "Đặc tả luồng liên kết Bằng chứng Hội thoại (Evidence Link) từ Biên bản sang Task Jira",
                        "description": "Giúp nhân viên khi nhận task trên Mini Jira có thể bấm xem lại chính xác câu nói và mốc thời gian phát sinh nhiệm vụ trong cuộc họp.\n- [x] Thiết kế thẻ trích dẫn nguyên văn (Evidence Quote) trong chi tiết công việc\n- [ ] Bổ sung nút phát lại đoạn âm thanh 15 giây tại đúng mốc timestamp",
                        "type": models.IssueTypeEnum.STORY,
                        "status": models.IssueStatusEnum.IN_PROGRESS,
                        "priority": models.IssuePriorityEnum.HIGH,
                        "points": 5,
                        "assignee_idx": 0,
                        "start_offset": -3,
                        "due_offset": 5,
                        "sprint_idx": 1,
                        "subtasks": [
                            ("Hoàn thiện wireframe liên kết hai chiều Transcript <-> Jira Issue", models.IssueStatusEnum.DONE),
                            ("Phối hợp đội Frontend kiểm thử tương tác mở Modal biên bản", models.IssueStatusEnum.IN_PROGRESS),
                        ],
                        "comments": ["Tính năng giúp giảm 90% tranh cãi về ngữ cảnh giao việc sau cuộc họp."],
                    },
                    {
                        "summary": "Nghiên cứu trải nghiệm người dùng (UX Research) cho Kho Lưu Trữ Biên Bản & Tri Thức",
                        "description": "Khảo sát thói quen tra cứu tài liệu và biên bản họp của 25 nhân sự để tối ưu giao diện tìm kiếm ngữ nghĩa.\n- [x] Thực hiện phỏng vấn sâu với 5 Trưởng bộ phận\n- [x] Đề xuất hiển thị nhãn ngữ cảnh (Semantic Match / Keyword Match) và điểm tương đồng",
                        "type": models.IssueTypeEnum.TASK,
                        "status": models.IssueStatusEnum.IN_REVIEW,
                        "priority": models.IssuePriorityEnum.MEDIUM,
                        "points": 5,
                        "assignee_idx": 2,
                        "start_offset": -5,
                        "due_offset": 1,
                        "sprint_idx": 1,
                        "subtasks": [],
                        "comments": ["Báo cáo nghiên cứu UX đã hoàn tất, đội AI và Backend đã tích hợp nhãn context_label vào API."],
                    },
                    {
                        "summary": "Thiết kế giao diện Hồ sơ Ứng viên Song song (Candidate Split Dossier & Radar Scorecard)",
                        "description": "Hiển thị đồng thời CV gốc bên trái và bảng điểm phân tích AI cùng biểu đồ Radar bên phải cho Hội đồng tuyển dụng.\n- [x] Tối ưu bố cục chia đôi màn hình trên độ phân giải Full HD và 2K\n- [x] Tích hợp nút phê duyệt tuyển dụng nhanh (Hiring Decision Gate)",
                        "type": models.IssueTypeEnum.STORY,
                        "status": models.IssueStatusEnum.DONE,
                        "priority": models.IssuePriorityEnum.HIGH,
                        "points": 5,
                        "assignee_idx": 1,
                        "start_offset": -14,
                        "due_offset": -4,
                        "sprint_idx": 0,
                        "subtasks": [],
                        "comments": ["Bộ phận Nhân sự phản hồi tốc độ duyệt hồ sơ tăng gấp 3 lần so với giao diện cũ."],
                    },
                    {
                        "summary": "Xây dựng đặc tả nghiệp vụ (BRD) cho hệ thống Chính sách Quản trị Cuộc họp (Agenda Gate)",
                        "description": "Quy định tiêu chuẩn bắt buộc có chương trình nghị sự chi tiết trước khi khởi tạo cuộc họp chính thức.\n- [x] Định nghĩa 6 chính sách quản trị cốt lõi cho doanh nghiệp\n- [x] Mô tả luồng bật/tắt chính sách theo thời gian thực cho Chủ tịch/Admin",
                        "type": models.IssueTypeEnum.TASK,
                        "status": models.IssueStatusEnum.DONE,
                        "priority": models.IssuePriorityEnum.HIGH,
                        "points": 3,
                        "assignee_idx": 3,
                        "start_offset": -9,
                        "due_offset": -2,
                        "sprint_idx": 0,
                        "subtasks": [],
                        "comments": ["Đã triển khai thành công thành bảng organization_policies trong cơ sở dữ liệu."],
                    },
                    {
                        "summary": "Tối ưu hóa trải nghiệm tải lên & nghiệm thu tệp báo cáo đính kèm trong Mini Jira",
                        "description": "Giúp chuyên viên đính kèm báo cáo PDF/DOCX/XLSX trực tiếp vào thẻ nhiệm vụ để Trưởng phòng xem xét trước khi kéo sang cột Hoàn Thành.\n- [x] Thiết kế khu vực hiển thị danh sách tệp đính kèm, dung lượng và người tải lên\n- [ ] Bổ sung chế độ xem nhanh (Quick Preview) tài liệu PDF ngay trên trình duyệt",
                        "type": models.IssueTypeEnum.TASK,
                        "status": models.IssueStatusEnum.IN_PROGRESS,
                        "priority": models.IssuePriorityEnum.MEDIUM,
                        "points": 5,
                        "assignee_idx": 0,
                        "start_offset": -2,
                        "due_offset": 6,
                        "sprint_idx": 1,
                        "subtasks": [],
                        "comments": ["Luồng tải tệp thật và kiểm tra bảo mật MIME-type đã hoạt động ổn định."],
                    },
                    {
                        "summary": "Đánh giá khả năng truy cập (Accessibility WCAG 2.1 AA) và độ tương phản chế độ Dark Mode",
                        "description": "Kiểm tra toàn bộ bảng màu văn bản, biểu tượng và trạng thái focus bàn phím trên cả giao diện Sáng và Tối.\n- [x] Rà soát độ tương phản trên các thẻ KPI và bảng Kanban\n- [ ] Tinh chỉnh màu viền input ở chế độ Dark Mode",
                        "type": models.IssueTypeEnum.TASK,
                        "status": models.IssueStatusEnum.IN_REVIEW,
                        "priority": models.IssuePriorityEnum.LOW,
                        "points": 3,
                        "assignee_idx": 2,
                        "start_offset": -4,
                        "due_offset": 2,
                        "sprint_idx": 1,
                        "subtasks": [],
                        "comments": ["98% thành phần UI đã đạt tỷ lệ tương phản chuẩn AAA/AA."],
                    },
                    {
                        "summary": "Lập lộ trình tính năng (Product Roadmap Q1/2027): Tích hợp Trợ lý Giọng nói Đa phương thức",
                        "description": "Định hình các tính năng chiến lược giai đoạn tiếp theo bao gồm tóm tắt video cuộc họp và bảng trắng tương tác AI.\n- [ ] Phân tích nhu cầu khách hàng doanh nghiệp lớn\n- [ ] Xây dựng bản thuyết trình lộ trình sản phẩm trình Hội đồng Quản trị",
                        "type": models.IssueTypeEnum.STORY,
                        "status": models.IssueStatusEnum.TODO,
                        "priority": models.IssuePriorityEnum.HIGH,
                        "points": 8,
                        "assignee_idx": 3,
                        "start_offset": 3,
                        "due_offset": 15,
                        "sprint_idx": 2,
                        "subtasks": [],
                        "comments": [],
                    },
                ],
            },
            "FIN": {
                "sprints": [
                    ("FIN Sprint 1: Kiểm Toán Chi Phí Hạ Tầng Cloud & Chuẩn Hóa Tuân Thủ SOC2", "Rà soát toàn bộ chi phí máy chủ và thiết lập hệ thống nhật ký kiểm toán an ninh", -21, -7, models.SprintStatusEnum.CLOSED),
                    ("FIN Sprint 2: Quyết Toán Ngân Sách Quý 4 & Tối Ưu Hóa FinOps Cụm AI", "Cân đối ngân sách R&D, tối ưu chi phí vận hành GPU/Storage và phê duyệt kế hoạch tài chính 2027", -6, 10, models.SprintStatusEnum.ACTIVE),
                    ("FIN Sprint 3: Báo Cáo Tài Chính Thường Niên & Đấu Thầu Hạ Tầng Năm 2027", "Hoàn thiện hồ sơ kiểm toán độc lập và ký kết hợp đồng đối tác chiến lược", 11, 25, models.SprintStatusEnum.PENDING),
                ],
                "issues": [
                    {
                        "summary": "Thẩm định & tối ưu hóa chi phí vận hành cụm máy chủ AI Inference (Cloud FinOps)",
                        "description": "Phân tích mức tiêu thụ tài nguyên của dịch vụ Faster-Whisper và Ollama để cắt giảm chi phí đám mây lãng phí.\n- [x] Thống kê chi phí tính toán theo từng giờ cao điểm hội nghị\n- [x] Chuyển đổi các tác vụ suy luận nền sang chế độ int8 tiết kiệm 35% chi phí\n- [x] Lập báo cáo tiết kiệm ngân sách trình Ban Giám Đốc",
                        "type": models.IssueTypeEnum.EPIC,
                        "status": models.IssueStatusEnum.DONE,
                        "priority": models.IssuePriorityEnum.CRITICAL,
                        "points": 8,
                        "assignee_idx": 1,
                        "start_offset": -12,
                        "due_offset": -2,
                        "sprint_idx": 0,
                        "subtasks": [
                            ("Đo lường chi phí trung bình trên mỗi giờ họp được xử lý AI", models.IssueStatusEnum.DONE),
                            ("Đề xuất phương án Reserved Instances cho cụm PostgreSQL và LiveKit", models.IssueStatusEnum.DONE),
                        ],
                        "comments": ["Chi phí hạ tầng tháng 11 giảm 32% (tiết kiệm 4,800 USD/tháng) trong khi hiệu năng vẫn giữ nguyên."],
                    },
                    {
                        "summary": "Kiểm toán nhật ký an ninh SOC & đánh giá tuân thủ tiêu chuẩn ISO/IEC 27001",
                        "description": "Rà soát toàn bộ nhật ký truy cập, thay đổi phân quyền RBAC và chính sách lưu trữ tệp đính kèm trên hệ thống.\n- [x] Kiểm tra tính toàn vẹn của bảng AuditLog và chỉ số Trust Score\n- [x] Xác minh cơ chế chặn tệp thực thi nguy hiểm và chống Path Traversal\n- [ ] Hoàn thiện biên bản chứng nhận tuân thủ nội bộ Quý 4",
                        "type": models.IssueTypeEnum.STORY,
                        "status": models.IssueStatusEnum.IN_REVIEW,
                        "priority": models.IssuePriorityEnum.CRITICAL,
                        "points": 8,
                        "assignee_idx": 2,
                        "start_offset": -5,
                        "due_offset": 2,
                        "sprint_idx": 1,
                        "subtasks": [
                            ("Rà soát danh sách quyền hạn của 29 tài khoản nhân sự", models.IssueStatusEnum.DONE),
                            ("Ký biên bản nghiệm thu an toàn lưu trữ cùng đội DevSecOps", models.IssueStatusEnum.DONE),
                        ],
                        "comments": ["Hệ thống đạt điểm Trust Score an ninh rất cao, toàn bộ tiêu chí kiểm soát truy cập đều đạt chuẩn."],
                    },
                    {
                        "summary": "Lập báo cáo quyết toán ngân sách vận hành Quý 4/2026 cho 5 bộ phận chức năng",
                        "description": "Tổng hợp chi phí nhân sự, bản quyền phần mềm, hạ tầng máy chủ và đào tạo của từng phòng ban.\n- [x] Đối chiếu số liệu chi tiêu thực tế so với hạn mức ngân sách đầu quý\n- [ ] Phân tích tỷ suất hoàn vốn (ROI) của các dự án tự động hóa AI",
                        "type": models.IssueTypeEnum.STORY,
                        "status": models.IssueStatusEnum.IN_PROGRESS,
                        "priority": models.IssuePriorityEnum.HIGH,
                        "points": 5,
                        "assignee_idx": 0,
                        "start_offset": -4,
                        "due_offset": 4,
                        "sprint_idx": 1,
                        "subtasks": [
                            ("Tổng hợp bảng kê chi phí từ Bộ phận Kỹ thuật và AI R&D", models.IssueStatusEnum.DONE),
                            ("Rà soát ngân sách tuyển dụng và đào tạo cùng Bộ phận Nhân sự", models.IssueStatusEnum.IN_PROGRESS),
                        ],
                        "comments": ["Tất cả 5 bộ phận đều duy trì mức chi tiêu nằm trong biên độ an toàn (< 94% kế hoạch)."],
                    },
                    {
                        "summary": "Thẩm định khung ngân sách đãi ngộ & quỹ thưởng hiệu suất cuối năm 2026",
                        "description": "Phối hợp với Bộ phận Nhân sự thẩm định khả năng cân đối dòng tiền cho phương án thưởng KPI và lương tháng 13.\n- [x] Mô phỏng 3 kịch bản phân bổ quỹ thưởng theo mức độ hoàn thành OKRs\n- [x] Xác nhận nguồn tiền mặt dự trữ đảm bảo thanh khoản",
                        "type": models.IssueTypeEnum.TASK,
                        "status": models.IssueStatusEnum.DONE,
                        "priority": models.IssuePriorityEnum.HIGH,
                        "points": 5,
                        "assignee_idx": 0,
                        "start_offset": -8,
                        "due_offset": -1,
                        "sprint_idx": 1,
                        "subtasks": [],
                        "comments": ["Đã thống nhất phương án tối ưu cùng chị Phạm Thu Hương và trình Chủ tịch phê duyệt."],
                    },
                    {
                        "summary": "Đàm phán gia hạn hợp đồng hạ tầng đám mây & đường truyền băng thông WebRTC năm 2027",
                        "description": "Làm việc với các nhà cung cấp Cloud và IDC để nhận mức chiết khấu doanh nghiệp tốt nhất cho năm tới.\n- [x] Yêu cầu báo giá cạnh tranh từ 3 nhà cung cấp hạ tầng đạt chuẩn Tier III\n- [ ] Thương thảo cam kết SLA 99.99% cho cụm máy chủ truyền thông trực tuyến",
                        "type": models.IssueTypeEnum.TASK,
                        "status": models.IssueStatusEnum.IN_PROGRESS,
                        "priority": models.IssuePriorityEnum.HIGH,
                        "points": 5,
                        "assignee_idx": 3,
                        "start_offset": -2,
                        "due_offset": 7,
                        "sprint_idx": 1,
                        "subtasks": [],
                        "comments": ["Đối tác đã đồng ý giảm thêm 18% đơn giá băng thông Dedicated cho cụm LiveKit."],
                    },
                    {
                        "summary": "Chuẩn hóa quy trình phê duyệt mua sắm thiết bị phòng họp thông minh & phần cứng AI",
                        "description": "Thiết lập định mức trang bị loa hội nghị đa hướng, camera 4K và máy trạm phục vụ nghiên cứu R&D.\n- [x] Ban hành biểu mẫu đề xuất mua sắm điện tử\n- [x] Thiết lập quy trình duyệt 2 cấp (Trưởng bộ phận -> Tài chính)",
                        "type": models.IssueTypeEnum.TASK,
                        "status": models.IssueStatusEnum.DONE,
                        "priority": models.IssuePriorityEnum.MEDIUM,
                        "points": 3,
                        "assignee_idx": 3,
                        "start_offset": -11,
                        "due_offset": -3,
                        "sprint_idx": 0,
                        "subtasks": [],
                        "comments": ["Thời gian phê duyệt mua sắm thiết bị rút ngắn từ 5 ngày xuống còn 24 giờ."],
                    },
                    {
                        "summary": "Kiểm soát dung lượng lưu trữ & chính sách vòng đời dữ liệu (Storage Quota & Retention)",
                        "description": "Phối hợp với đội Kỹ thuật thiết lập hạn mức lưu trữ 25MB/tệp và lịch trình dọn dẹp tệp rác định kỳ.\n- [x] Đánh giá tốc độ tăng trưởng dung lượng ổ đĩa lưu trữ biên bản và đính kèm\n- [x] Nghiệm thu API dọn dẹp tệp mồ côi tự động",
                        "type": models.IssueTypeEnum.TASK,
                        "status": models.IssueStatusEnum.IN_REVIEW,
                        "priority": models.IssuePriorityEnum.MEDIUM,
                        "points": 3,
                        "assignee_idx": 1,
                        "start_offset": -3,
                        "due_offset": 1,
                        "sprint_idx": 1,
                        "subtasks": [],
                        "comments": ["Giải pháp giúp tiết kiệm 40% dung lượng lưu trữ SSD doanh nghiệp dài hạn."],
                    },
                    {
                        "summary": "Rà soát pháp lý hợp đồng bản quyền thương mại (Enterprise Licensing) cho khách hàng B2B",
                        "description": "Hoàn thiện bộ hợp đồng mẫu cung cấp giải pháp Axiom DX-OS On-Premise cho các tập đoàn tài chính - ngân hàng.\n- [ ] Cập nhật điều khoản cam kết bảo mật dữ liệu E2EE và SLA hỗ trợ kỹ thuật 24/7\n- [ ] Thẩm định rủi ro pháp lý sở hữu trí tuệ",
                        "type": models.IssueTypeEnum.STORY,
                        "status": models.IssueStatusEnum.TODO,
                        "priority": models.IssuePriorityEnum.HIGH,
                        "points": 5,
                        "assignee_idx": 2,
                        "start_offset": 2,
                        "due_offset": 11,
                        "sprint_idx": 1,
                        "subtasks": [],
                        "comments": [],
                    },
                    {
                        "summary": "Xây dựng kế hoạch tài chính chiến lược (Financial Master Plan) năm 2027",
                        "description": "Dự phóng doanh thu, chi phí R&D và biên lợi nhuận gộp khi mở rộng quy mô lên 50 khách hàng doanh nghiệp.\n- [ ] Lập mô hình tài chính 3 kịch bản (Cơ sở, Tích cực, Thận trọng)\n- [ ] Báo cáo trước Hội đồng Quản trị vào phiên họp tổng kết năm",
                        "type": models.IssueTypeEnum.EPIC,
                        "status": models.IssueStatusEnum.TODO,
                        "priority": models.IssuePriorityEnum.CRITICAL,
                        "points": 8,
                        "assignee_idx": 0,
                        "start_offset": 5,
                        "due_offset": 17,
                        "sprint_idx": 2,
                        "subtasks": [],
                        "comments": [],
                    },
                ],
            },
        }

        os.makedirs("storage/attachments", exist_ok=True)
        total_projects_seeded = 0
        total_sprints_seeded = 0
        total_issues_seeded = 0
        total_subtasks_seeded = 0
        total_attachments_seeded = 0

        for proj_key, d_bundle in dept_map.items():
            dept = d_bundle["dept"]
            d_def = d_bundle["def"]
            mgr = d_bundle["manager"]
            members = d_bundle["members"]
            roadmap = department_roadmaps[proj_key]

            # Upsert primary Jira Project for this department
            project = db.query(models.JiraProject).filter(models.JiraProject.key == proj_key).first()
            if not project:
                project = models.JiraProject(
                    key=proj_key,
                    name=d_def["project_name"],
                    description=d_def["project_desc"],
                    organization_id=org.id,
                    department_id=dept.id,
                    meeting_id=None,
                    created_by_id=mgr.id,
                    issue_counter=0,
                )
                db.add(project)
                db.flush()
            else:
                project.name = d_def["project_name"]
                project.description = d_def["project_desc"]
                project.organization_id = org.id
                project.department_id = dept.id
                project.meeting_id = None
            total_projects_seeded += 1

            # Star this project for the department manager and members
            for u in [owner, mgr, *members]:
                existing_star = (
                    db.query(models.UserProjectStar)
                    .filter(
                        models.UserProjectStar.user_id == u.id,
                        models.UserProjectStar.project_id == project.id,
                    )
                    .first()
                )
                if not existing_star:
                    db.add(models.UserProjectStar(user_id=u.id, project_id=project.id))

            # Upsert Sprints for this project
            sprint_objs: list[models.Sprint] = []
            for sp_name, sp_goal, sp_start_off, sp_end_off, sp_status in roadmap["sprints"]:
                sp = (
                    db.query(models.Sprint)
                    .filter(
                        models.Sprint.project_id == project.id,
                        models.Sprint.name == sp_name,
                    )
                    .first()
                )
                if not sp:
                    sp = models.Sprint(
                        project_id=project.id,
                        name=sp_name,
                        goal=sp_goal,
                        duration=models.DurationEnum.TWO_WEEKS,
                        start_date=_dt(sp_start_off, 8, 30, now),
                        end_date=_dt(sp_end_off, 18, 0, now),
                        status=sp_status,
                    )
                    db.add(sp)
                    db.flush()
                else:
                    sp.goal = sp_goal
                    sp.start_date = _dt(sp_start_off, 8, 30, now)
                    sp.end_date = _dt(sp_end_off, 18, 0, now)
                    sp.status = sp_status
                sprint_objs.append(sp)
                total_sprints_seeded += 1

            # Upsert Issues for this project
            for idx, item in enumerate(roadmap["issues"], start=1):
                issue_key = f"{proj_key}-{idx}"
                assignee = members[item["assignee_idx"] % len(members)]
                sprint = sprint_objs[item["sprint_idx"]]
                created_dt = _dt(item["start_offset"], 9, 0, now)
                due_dt = _dt(item["due_offset"], 17, 30, now)

                issue = db.query(models.Issue).filter(models.Issue.key == issue_key).first()
                if not issue:
                    issue = models.Issue(
                        project_id=project.id,
                        key=issue_key,
                        summary=item["summary"],
                        description=item["description"],
                        type=item["type"],
                        status=item["status"],
                        priority=item["priority"],
                        story_points=item["points"],
                        sprint_id=sprint.id,
                        sprint_position=idx * 1000,
                        board_position=idx * 1000,
                        reporter_id=mgr.id,
                        assignee_id=assignee.id,
                        department_id=dept.id,
                        created_at=created_dt,
                        updated_at=now,
                        due_date=due_dt,
                    )
                    db.add(issue)
                    db.flush()
                else:
                    issue.project_id = project.id
                    issue.summary = item["summary"]
                    issue.description = item["description"]
                    issue.type = item["type"]
                    issue.status = item["status"]
                    issue.priority = item["priority"]
                    issue.story_points = item["points"]
                    issue.sprint_id = sprint.id
                    issue.sprint_position = idx * 1000
                    issue.board_position = idx * 1000
                    issue.reporter_id = mgr.id
                    issue.assignee_id = assignee.id
                    issue.department_id = dept.id
                    issue.created_at = created_dt
                    issue.due_date = due_dt
                    db.flush()
                total_issues_seeded += 1

                # Seed child SUBTASK issues if defined
                sub_list = item.get("subtasks", [])
                for sub_idx, (sub_title, sub_status) in enumerate(sub_list, start=1):
                    sub_key = f"{proj_key}-{idx}0{sub_idx}"
                    sub_issue = db.query(models.Issue).filter(models.Issue.key == sub_key).first()
                    if not sub_issue:
                        sub_issue = models.Issue(
                            project_id=project.id,
                            key=sub_key,
                            summary=sub_title,
                            description=f"Nhiệm vụ con thuộc hạng mục [{issue_key}] {issue.summary}",
                            type=models.IssueTypeEnum.SUBTASK,
                            status=sub_status,
                            priority=models.IssuePriorityEnum.MEDIUM,
                            story_points=2,
                            parent_id=issue.id,
                            sprint_id=sprint.id,
                            sprint_position=idx * 1000 + sub_idx * 10,
                            board_position=idx * 1000 + sub_idx * 10,
                            reporter_id=mgr.id,
                            assignee_id=assignee.id,
                            department_id=dept.id,
                            created_at=created_dt,
                            due_date=due_dt,
                        )
                        db.add(sub_issue)
                        db.flush()
                    else:
                        sub_issue.parent_id = issue.id
                        sub_issue.summary = sub_title
                        sub_issue.status = sub_status
                        sub_issue.assignee_id = assignee.id
                        sub_issue.department_id = dept.id
                    total_subtasks_seeded += 1

                # Seed Issue Comments
                existing_comments = (
                    db.query(models.IssueComment)
                    .filter(models.IssueComment.issue_id == issue.id)
                    .count()
                )
                if existing_comments == 0:
                    for c_text in item.get("comments", []):
                        db.add(
                            models.IssueComment(
                                issue_id=issue.id,
                                author_id=assignee.id,
                                content=c_text,
                                created_at=_dt(max(item["start_offset"] + 1, -1), 15, 20, now),
                            )
                        )

                # Seed a real downloadable attachment for the first 2 issues of each department
                if idx <= 2:
                    existing_att = (
                        db.query(models.IssueAttachment)
                        .filter(models.IssueAttachment.issue_id == issue.id)
                        .first()
                    )
                    if not existing_att:
                        issue_att_dir = os.path.join("storage/attachments", issue.id)
                        os.makedirs(issue_att_dir, exist_ok=True)
                        att_filename = f"Bao_Cao_Ket_Qua_{issue_key}.md"
                        disk_path = os.path.join(issue_att_dir, f"seed_{att_filename}")
                        doc_body = (
                            f"# BÁO CÁO KẾT QUẢ THỰC HIỆN NHIỆM VỤ [{issue_key}]\n\n"
                            f"- **Bộ phận:** {dept.name}\n"
                            f"- **Dự án Mini Jira:** {project.name} ({project.key})\n"
                            f"- **Hạng mục:** {issue.summary}\n"
                            f"- **Người phụ trách:** {assignee.full_name} ({assignee.email})\n"
                            f"- **Người giao việc:** {mgr.full_name} ({mgr.email})\n"
                            f"- **Trạng thái hiện tại:** {issue.status.value}\n\n"
                            f"## Chi tiết triển khai\n{issue.description}\n"
                        ).encode("utf-8")
                        with open(disk_path, "wb") as f:
                            f.write(doc_body)
                        db.add(
                            models.IssueAttachment(
                                issue_id=issue.id,
                                uploaded_by_id=assignee.id,
                                filename=att_filename,
                                file_path=disk_path,
                                file_size=len(doc_body),
                                content_type="text/markdown",
                            )
                        )
                        total_attachments_seeded += 1

            project.issue_counter = 900
            db.flush()

        # ------------------------------------------------------------------
        # 5. Real Meetings Schedule Across Current Week & Next Week (All 5 Departments + Executive)
        # ------------------------------------------------------------------
        # Compute Monday of current week so calendar views (T2 -> CN) are always richly populated!
        today_utc = now
        weekday = today_utc.weekday()  # 0 = Monday .. 6 = Sunday
        monday_this_week = (today_utc - timedelta(days=weekday)).replace(
            hour=0, minute=0, second=0, microsecond=0
        )

        def _week_dt(day_index: int, hour: int, minute: int = 0) -> datetime.datetime:
            """day_index: 0=Mon, 1=Tue, ..., 5=Sat, 6=Sun, 7=Next Mon, ..."""
            return (monday_this_week + timedelta(days=day_index)).replace(
                hour=hour, minute=minute, second=0, microsecond=0
            )

        meeting_templates = [
            # --- MONDAY (Day 0) ---
            {
                "proj_key": "AXM",
                "title": "Họp Giao Ban Nhân Sự Tuần & Đánh Giá Phễu Tuyển Dụng AI",
                "description": "- 1. Rà soát số lượng hồ sơ ứng viên Kỹ sư AI & Backend tuần qua\n- 2. Đánh giá kết quả bài kiểm tra tự động trên cổng Axiom Assessment\n- 3. Thống nhất danh sách ứng viên vào vòng phỏng vấn chuyên sâu",
                "day_idx": 0,
                "hour": 9,
                "minute": 0,
                "status": models.MeetingStatusEnum.COMPLETED,
                "type": "OFFICIAL",
                "transcripts": [
                    (0, "00:00:10", "00:00:28", "Chào cả nhóm, tuần này bộ phận Nhân sự cần chốt danh sách 8 ứng viên xuất sắc nhất cho vị trí Kỹ sư NLP và Hạ tầng WebRTC."),
                    (1, "00:00:30", "00:00:52", "Em đã cập nhật tiêu chuẩn đánh giá năng lực ứng viên AI trên hệ thống, điểm trung bình bài test kỹ thuật đạt 84/100 điểm."),
                    (2, "00:00:55", "00:01:18", "Chương trình Onboarding số hóa 30-60-90 ngày cũng đã sẵn sàng để đón đợt nhân sự mới vào đầu tháng 12."),
                ],
                "summary": "Bộ phận Nhân sự thống nhất quy trình chấm điểm tự động ứng viên AI và hoàn tất tài liệu Onboarding số hóa cho đợt tuyển dụng Quý 4.",
                "key_points": "• Hoàn thành bộ đề đánh giá kỹ sư AI/LLM trên cổng Assessment\n• Phê duyệt lộ trình hội nhập Digital Onboarding 30-60-90 ngày\n• Chốt lịch phỏng vấn trực tuyến cùng Trưởng bộ phận R&D",
                "decisions": [
                    ("Áp dụng bắt buộc bài kiểm tra Axiom AI Assessment trước vòng phỏng vấn trực tiếp cho mọi vị trí kỹ sư.", "Chuẩn hóa cổng đánh giá năng lực ứng viên AI"),
                ],
            },
            {
                "proj_key": "ENG",
                "title": "Planning Sprint Kỹ Thuật Lõi & Kiến Trúc Multi-Tenant DX-OS",
                "description": "- 1. Phân rã nhiệm vụ Sprint 2 cho đội Backend FastAPI và Frontend Next.js\n- 2. Kiểm tra độ ổn định cụm máy chủ truyền thông LiveKit WebRTC\n- 3. Rà soát tiêu chuẩn chống biến dạng giao diện (Anti-CLS)",
                "day_idx": 0,
                "hour": 14,
                "minute": 0,
                "status": models.MeetingStatusEnum.COMPLETED,
                "type": "OFFICIAL",
                "transcripts": [
                    (0, "00:00:12", "00:00:35", "Trong Sprint này mục tiêu số một của đội Kỹ thuật là hoàn thiện luồng thông báo thời gian thực SSE và gia cố kho lưu trữ tệp đính kèm 25MB."),
                    (1, "00:00:38", "00:01:02", "Em đã thiết kế xong NotificationBroadcaster và API xuất dữ liệu Analytics đa tổ chức định dạng NDJSON."),
                    (3, "00:01:05", "00:01:28", "Toàn bộ 4 cột trên bảng Mini Jira Kanban và Lịch 7 ngày đã được khóa cứng kích thước đảm bảo điểm CLS bằng 0."),
                ],
                "summary": "Đội Kỹ thuật thống nhất kiến trúc phát sóng thông báo SSE thời gian thực, chuẩn hóa Analytics API đa tổ chức và cam kết giao diện Zero-CLS.",
                "key_points": "• Triển khai SSE NotificationBroadcaster độ trễ dưới 500ms\n• Mở lại router Analytics đa tổ chức cho Owner/Admin\n• Khóa kích thước cố định toàn bộ Dropdown và bảng Kanban 4 cột",
                "decisions": [
                    ("Bắt buộc kiểm tra 4 lớp bảo mật (Extension, MIME-type, Magic Bytes, Path Traversal) cho mọi tệp đính kèm tải lên.", "Gia cố bảo mật kho lưu trữ tệp đính kèm 25MB"),
                ],
            },
            # --- TUESDAY (Day 1) ---
            {
                "proj_key": "AIE",
                "title": "Hội Thảo Kỹ Thuật AI: Tối Ưu Hóa Faster-Whisper & Hybrid Vector Search",
                "description": "- 1. Đánh giá sai số nhận dạng giọng nói tiếng Việt (WER) trên Faster-Whisper Large-v3\n- 2. Thử nghiệm thuật toán Hybrid Search kết hợp BM25 và Vector Cosine Similarity\n- 3. Tối ưu thời gian suy luận Ollama cho trích xuất Action Items",
                "day_idx": 1,
                "hour": 9,
                "minute": 30,
                "status": models.MeetingStatusEnum.COMPLETED,
                "type": "OFFICIAL",
                "transcripts": [
                    (0, "00:00:15", "00:00:40", "Hôm nay chúng ta đánh giá kết quả tích hợp tìm kiếm ngữ nghĩa Hybrid Search trong Kho Tri thức doanh nghiệp."),
                    (4, "00:00:42", "00:01:08", "Khi kết hợp cụm khái niệm ngữ nghĩa song ngữ Việt-Anh với вектор Cosine Similarity 256 chiều, người dùng tìm bằng từ đồng nghĩa vẫn ra chính xác đoạn biên bản cuộc họp."),
                    (1, "00:01:10", "00:01:35", "Mô hình trích xuất nhiệm vụ Ollama cũng đã giảm thời gian phản hồi xuống dưới 3.5 giây nhờ tối ưu prompt và bộ lọc câu xã giao."),
                ],
                "summary": "Bộ phận AI R&D nghiệm thu thuật toán Hybrid Semantic Search kết hợp BM25 và Vector Cosine Similarity cùng cải tiến tốc độ trích xuất nhiệm vụ LLM.",
                "key_points": "• Hybrid Search hỗ trợ tìm kiếm ngữ nghĩa qua từ đồng nghĩa Việt-Anh\n• Tốc độ dịch máy CTranslate2 INT8 đạt trung bình 135ms\n• Giảm 50% độ trễ trích xuất Action Items sau cuộc họp",
                "decisions": [
                    ("Đưa thuật toán Hybrid FTS + Vector Cosine Similarity vào vận hành chính thức cho API /api/v1/knowledge/search.", "Triển khai Hybrid Semantic Search cho Kho Tri thức"),
                ],
            },
            {
                "proj_key": "PROD",
                "title": "Review Thiết Kế Giao Diện Sovereign UI & Lộ Trình Gantt Đa Phòng Ban",
                "description": "- 1. Nghiệm thu giao diện biểu đồ Lộ trình Gantt và Lịch Kế hoạch phòng ban\n- 2. Kiểm tra trải nghiệm đính kèm tệp nghiệm thu trong Mini Jira Workspace\n- 3. Đánh giá độ tương phản màu sắc Dark Mode chuẩn WCAG 2.1",
                "day_idx": 1,
                "hour": 15,
                "minute": 0,
                "status": models.MeetingStatusEnum.COMPLETED,
                "type": "OFFICIAL",
                "transcripts": [
                    (0, "00:00:10", "00:00:32", "Biểu đồ Lộ trình Gantt và Lịch công tác phòng ban cần thể hiện rõ mã màu riêng của từng bộ phận từ Kỹ thuật, Sản phẩm đến Tài chính."),
                    (2, "00:00:35", "00:00:58", "Em đã hoàn thiện hệ thống mã màu nhận diện 5 bộ phận và tích hợp thanh tiến độ phần trăm trực tiếp trên từng thẻ nhiệm vụ."),
                    (1, "00:01:00", "00:01:22", "Luồng liên kết bằng chứng hội thoại từ thẻ công việc Jira về đúng câu nói trong biên bản họp cũng đã được đặc tả chi tiết."),
                ],
                "summary": "Bộ phận Sản phẩm & Thiết kế phê duyệt thiết kế Lộ trình Gantt đa phòng ban, hệ thống nhận diện màu sắc và luồng Evidence Link.",
                "key_points": "• Hoàn thiện biểu đồ Lộ trình Gantt 14/21/30/60 ngày\n• Chuẩn hóa hệ thống Design Tokens cho chế độ Sáng/Tối\n• Liên kết hai chiều giữa Biên bản cuộc họp và thẻ nhiệm vụ Mini Jira",
                "decisions": [
                    ("Áp dụng quy chuẩn khóa cứng kích thước (Fixed Width) cho toàn bộ thanh chọn bộ lọc và nút chuyển chế độ xem.", "Ban hành quy chuẩn thiết kế Zero-CLS toàn hệ thống"),
                ],
            },
            # --- WEDNESDAY (Day 2) ---
            {
                "proj_key": "FIN",
                "title": "Họp Kiểm Toán Chi Phí Cloud FinOps & Chiến Lược Tăng Trưởng Doanh Thu Quý Tới",
                "description": "- 1. Báo cáo kết quả tối ưu chi phí cụm máy chủ AI và băng thông WebRTC\n- 2. Hoạch định chiến lược tăng trưởng doanh thu, lợi nhuận và ngân sách tài chính năm 2027\n- 3. Rà soát tuân thủ bảo mật dữ liệu theo tiêu chuẩn ISO 27001 & SOC2",
                "day_idx": 2,
                "hour": 10,
                "minute": 0,
                "status": models.MeetingStatusEnum.COMPLETED,
                "type": "OFFICIAL",
                "transcripts": [
                    (0, "00:00:12", "00:00:36", "Kế hoạch tăng trưởng lợi nhuận và doanh số tài chính kèm ngân sách năm sau rất khả quan nhờ tối ưu hóa 32% chi phí vận hành đám mây."),
                    (2, "00:00:38", "00:01:02", "Việc chuyển các tác vụ suy luận AI nền sang chế độ lượng tử hóa INT8 giúp tiết kiệm 4,800 USD mỗi tháng cho ngân sách R&D."),
                    (3, "00:01:05", "00:01:28", "Báo cáo kiểm toán nội bộ xác nhận nhật ký an ninh SOC và cơ chế phân quyền đa tổ chức đạt chuẩn ISO 27001."),
                ],
                "summary": "Bộ phận Tài chính & Vận hành ghi nhận mức tiết kiệm 32% chi phí hạ tầng Cloud FinOps và thông qua khung ngân sách tăng trưởng doanh thu Quý 1/2027.",
                "key_points": "• Tiết kiệm 4,800 USD/tháng nhờ tối ưu FinOps cụm máy chủ AI\n• Đạt 100% tiêu chuẩn kiểm toán nhật ký an ninh SOC\n• Phê duyệt khung ngân sách đãi ngộ và đầu tư R&D năm 2027",
                "decisions": [
                    ("Tái đầu tư 50% khoản ngân sách tiết kiệm được từ Cloud FinOps vào việc mở rộng cụm máy chủ GPU phục vụ khách hàng Enterprise.", "Phê duyệt kế hoạch tái đầu tư ngân sách Cloud FinOps"),
                ],
            },
            # --- THURSDAY (Day 3) ---
            {
                "proj_key": "ENG",
                "title": "Rà Soát Bảo Mật DevSecOps & Kiểm Thử Tải Cụm WebRTC LiveKit",
                "description": "- 1. Đánh giá kết quả kiểm thử bảo mật kho lưu trữ tệp đính kèm\n- 2. Kiểm tra thông lượng đồng bộ phụ đề thời gian thực ở ngưỡng 50 người/phòng\n- 3. Chuẩn bị kịch bản sao lưu dữ liệu mã hóa tự động",
                "day_idx": 3,
                "hour": 10,
                "minute": 30,
                "status": models.MeetingStatusEnum.COMPLETED,
                "type": "OFFICIAL",
                "transcripts": [
                    (4, "00:00:10", "00:00:34", "Em đã chạy toàn bộ kịch bản kiểm thử xâm nhập trên API tải tệp đính kèm, hệ thống chặn chính xác 100% tệp thực thi giả mạo chữ ký MZ và ELF."),
                    (2, "00:00:36", "00:00:58", "Cụm LiveKit SFU duy trì độ trễ âm thanh dưới 45ms ngay cả khi mô phỏng 50 luồng kết nối đồng thời."),
                ],
                "summary": "Đội DevSecOps và Hạ tầng xác nhận hệ thống lưu trữ đính kèm và cụm truyền thông LiveKit vượt qua toàn bộ bài kiểm thử bảo mật và chịu tải.",
                "key_points": "• Chặn 100% tệp thực thi độc hại qua kiểm tra Magic Bytes\n• Độ trễ truyền thông WebRTC ổn định dưới 45ms\n• Sẵn sàng dịch vụ dọn dẹp tệp mồ côi tự động",
                "decisions": [],
            },
            {
                "proj_key": "AXM",
                "title": "Hội Đồng Đánh Giá Hồ Sơ Ứng Viên Cấp Cao & Phê Duyệt Đãi Ngộ C&B",
                "description": "- 1. Xem xét hồ sơ ứng viên trên giao diện Candidate Split Dossier\n- 2. Đối chiếu kết quả chấm điểm Radar Scorecard từ hệ thống AI\n- 3. Chốt mức đề nghị lương thưởng (Offer Letter) cho 4 kỹ sư trúng tuyển",
                "day_idx": 3,
                "hour": 15,
                "minute": 30,
                "status": models.MeetingStatusEnum.COMPLETED,
                "type": "OFFICIAL",
                "transcripts": [
                    (0, "00:00:14", "00:00:38", "Giao diện Candidate Split Dossier giúp hội đồng đối chiếu trực tiếp CV và biểu đồ Radar năng lực AI rất nhanh chóng."),
                    (2, "00:00:40", "00:01:05", "Phương án đãi ngộ C&B cho 4 ứng viên Kỹ sư AI và DevSecOps đều nằm trong khung ngân sách đã được Bộ phận Tài chính thẩm định."),
                ],
                "summary": "Hội đồng Tuyển dụng phê duyệt thư mời nhận việc cho 4 ứng viên kỹ sư cấp cao dựa trên kết quả đánh giá AI Scorecard.",
                "key_points": "• Phê duyệt tuyển dụng 2 Kỹ sư AI và 2 Kỹ sư Hệ thống\n• Hoàn tất thẩm định gói đãi ngộ C&B Quý 4\n• Kích hoạt quy trình gửi thư mời Onboarding tự động",
                "decisions": [],
            },
            # --- FRIDAY (Day 4) ---
            {
                "proj_key": "AIE",
                "title": "Nghiệm Thu Mô Hình Bóc Tách Thực Thể (NER) & RAG Feedback Learning",
                "description": "- 1. Kiểm tra độ chính xác nhận diện tên người nhận việc và hạn chót (Deadline)\n- 2. Đánh giá hiệu quả tự học từ lịch sử chỉnh sửa task của Trưởng phòng\n- 3. Lập kế hoạch huấn luyện mô hình phân tách giọng nói đa người dùng",
                "day_idx": 4,
                "hour": 9,
                "minute": 0,
                "status": models.MeetingStatusEnum.COMPLETED,
                "type": "OFFICIAL",
                "transcripts": [
                    (1, "00:00:15", "00:00:40", "Hệ thống NER đã tự động ánh xạ tên nhân sự được nhắc trong cuộc họp sang đúng tài khoản trên bảng Mini Jira với độ chính xác 96%."),
                    (5, "00:00:42", "00:01:08", "Cơ chế RAG Feedback Learning giúp giảm 40% lỗi trích xuất lặp nhờ học trực tiếp từ các thao tác hiệu chỉnh trước đó."),
                ],
                "summary": "Đội AI R&D nghiệm thu tính năng tự động gán người phụ trách từ giọng nói và cơ chế học tăng cường RAG Feedback Learning.",
                "key_points": "• Độ chính xác gán tự động Assignee đạt 96%\n• Giảm 40% lỗi trích xuất lặp nhờ RAG Feedback Learning\n• Chuẩn bị tập dữ liệu huấn luyện Speaker Diarization v2",
                "decisions": [],
            },
            {
                "proj_key": "PROD",
                "title": "Sprint Review Sản Phẩm: Nghiệm Thu Luồng Đồng Bộ Họp Sang Mini Jira",
                "description": "- 1. Demo toàn trình từ lúc kết thúc cuộc họp đến khi nhiệm vụ xuất hiện trên Kanban\n- 2. Kiểm tra thông báo Toast thời gian thực trên thanh Header\n- 3. Thu thập phản hồi UX từ đại diện 5 phòng ban",
                "day_idx": 4,
                "hour": 14,
                "minute": 30,
                "status": models.MeetingStatusEnum.COMPLETED,
                "type": "OFFICIAL",
                "transcripts": [
                    (0, "00:00:12", "00:00:35", "Luồng đồng bộ Action Items từ biên bản họp sang không gian Mini Jira đã vận hành hoàn toàn tự động và gửi thông báo SSE tức thời."),
                    (3, "00:00:38", "00:01:00", "Khảo sát người dùng nội bộ cho thấy 95% nhân viên hài lòng với tốc độ tra cứu biên bản và giao diện Kanban 4 cột mới."),
                ],
                "summary": "Bộ phận Sản phẩm nghiệm thu luồng đồng bộ tự động Biên bản họp -> Mini Jira Kanban -> Thông báo SSE thời gian thực.",
                "key_points": "• Đồng bộ 1-click từ Action Items cuộc họp sang Jira Issues\n• Thông báo SSE hiển thị tức thời kèm liên kết trực tiếp tới thẻ việc\n• Điểm hài lòng người dùng nội bộ đạt 95%",
                "decisions": [],
            },
            # --- SATURDAY / TODAY (Day 5) ---
            {
                "proj_key": "ENG",
                "title": "Phiên Họp Trực Chiến Vận Hành Hệ Thống & Kiểm Định Bản Phát Hành DX-OS",
                "description": "- 1. Giám sát trực tiếp các chỉ số sức khỏe container Docker và PostgreSQL\n- 2. Kiểm tra luồng kết xuất Analytics NDJSON và tìm kiếm Kho Tri thức\n- 3. Rà soát danh sách công việc tồn đọng trước khi bước sang tuần mới",
                "day_idx": 5,
                "hour": 9,
                "minute": 0,
                "status": models.MeetingStatusEnum.IN_PROGRESS,
                "type": "OFFICIAL",
                "transcripts": [
                    (0, "00:00:08", "00:00:25", "Toàn bộ 6 dịch vụ Docker gồm Frontend, Backend, LiveKit, Agent, PostgreSQL và Redis đều đang vận hành ở trạng thái Healthy."),
                    (4, "00:00:28", "00:00:48", "Bộ kiểm thử tự động 19 kịch bản cốt lõi đã vượt qua 100%, sẵn sàng phục vụ hoạt động của cả 5 bộ phận."),
                ],
                "summary": "",
                "key_points": "",
                "decisions": [],
            },
            {
                "proj_key": "AXM",
                "title": "Họp Điều Phối Lịch Đào Tạo Nội Bộ & Hội Nhập Nhân Sự Mới Cuối Tuần",
                "description": "- 1. Chốt danh sách nhân sự tham gia buổi hướng dẫn sử dụng Axiom DX-OS\n- 2. Kiểm tra tài khoản và phân quyền phòng ban cho các thành viên mới\n- 3. Phân công Mentor đồng hành trong 2 tuần đầu tiên",
                "day_idx": 5,
                "hour": 14,
                "minute": 0,
                "status": models.MeetingStatusEnum.SCHEDULED,
                "type": "OFFICIAL",
                "transcripts": [],
                "summary": "",
                "key_points": "",
                "decisions": [],
            },
            {
                "proj_key": "AIE",
                "title": "Đồng Bộ Nhanh Kết Quả Huấn Luyện Mô Hình Cuối Tuần (AI Lab Sync)",
                "description": "- 1. Kiểm tra tiến độ job đánh giá benchmark mô hình ngôn ngữ tiếng Việt\n- 2. Rà soát độ chính xác của bộ nhúng vector ngữ nghĩa 256 chiều\n- 3. Chuẩn bị báo cáo kỹ thuật cho phiên họp đầu tuần",
                "day_idx": 5,
                "hour": 16,
                "minute": 0,
                "status": models.MeetingStatusEnum.SCHEDULED,
                "type": "OFFICIAL",
                "transcripts": [],
                "summary": "",
                "key_points": "",
                "decisions": [],
            },
            # --- SUNDAY (Day 6) ---
            {
                "proj_key": "FIN",
                "title": "Rà Soát Báo Cáo Tổng Hợp Ngân Sách & Chỉ Số Vận Hành Trước Tuần Mới",
                "description": "- 1. Kiểm tra lần cuối bảng tổng hợp chi phí vận hành tháng 11 của 5 bộ phận\n- 2. Chuẩn bị số liệu phân tích FinOps trình Hội nghị giao ban đầu tuần\n- 3. Đối chiếu danh mục hợp đồng hạ tầng cần ký kết trong tháng 12",
                "day_idx": 6,
                "hour": 10,
                "minute": 0,
                "status": models.MeetingStatusEnum.SCHEDULED,
                "type": "OFFICIAL",
                "transcripts": [],
                "summary": "",
                "key_points": "",
                "decisions": [],
            },
            # --- NEXT WEEK: MONDAY TO FRIDAY (Days 7..11) ---
            {
                "proj_key": "AXM",
                "title": "Giao Ban Đầu Tuần Bộ Phận Nhân Sự: Kế Hoạch Tuyển Dụng & Đánh Giá Tháng 12",
                "description": "- 1. Triển khai kế hoạch đánh giá hiệu suất cuối năm cho toàn bộ 29 nhân sự\n- 2. Tổng kết chiến dịch tuyển dụng Kỹ sư AI Quý 4\n- 3. Phê duyệt lịch nghỉ lễ và kế hoạch trực vận hành cuối năm",
                "day_idx": 7,
                "hour": 9,
                "minute": 0,
                "status": models.MeetingStatusEnum.SCHEDULED,
                "type": "OFFICIAL",
                "transcripts": [],
                "summary": "",
                "key_points": "",
                "decisions": [],
            },
            {
                "proj_key": "AIE",
                "title": "Họp Triển Khai Kiến Trúc Speaker Diarization v2 & Tóm Tắt Phân Tầng",
                "description": "- 1. Thiết kế pipeline phân tách giọng nói đa người dùng theo thời gian thực\n- 2. Tích hợp thuật toán tóm tắt Map-Reduce theo từng chủ đề Agenda\n- 3. Phân công nhiệm vụ nghiên cứu trên bảng Mini Jira AIE",
                "day_idx": 7,
                "hour": 14,
                "minute": 0,
                "status": models.MeetingStatusEnum.SCHEDULED,
                "type": "OFFICIAL",
                "transcripts": [],
                "summary": "",
                "key_points": "",
                "decisions": [],
            },
            {
                "proj_key": "ENG",
                "title": "Họp Kiến Trúc Hạ Tầng: Mở Rộng Cụm Kubernetes & Sao Lưu Tự Động E2EE",
                "description": "- 1. Thiết kế cấu hình Auto-scaling cho cụm backend FastAPI và LiveKit Worker\n- 2. Kiểm thử quy trình sao lưu mã hóa PostgreSQL định kỳ mỗi 6 giờ\n- 3. Rà soát chỉ số SLA và độ trễ API toàn hệ thống",
                "day_idx": 8,
                "hour": 9,
                "minute": 30,
                "status": models.MeetingStatusEnum.SCHEDULED,
                "type": "OFFICIAL",
                "transcripts": [],
                "summary": "",
                "key_points": "",
                "decisions": [],
            },
            {
                "proj_key": "PROD",
                "title": "Workshop Thiết Kế Sản Phẩm: Trải Nghiệm Phát Lại Âm Thanh Bằng Chứng (Audio Evidence)",
                "description": "- 1. Trình bày prototype trình phát âm thanh 15 giây gắn liền với từng Action Item\n- 2. Thống nhất chuẩn dữ liệu timestamp với đội Kỹ thuật Backend\n- 3. Cập nhật backlog cho PROD Sprint 3",
                "day_idx": 9,
                "hour": 10,
                "minute": 0,
                "status": models.MeetingStatusEnum.SCHEDULED,
                "type": "OFFICIAL",
                "transcripts": [],
                "summary": "",
                "key_points": "",
                "decisions": [],
            },
            {
                "proj_key": "FIN",
                "title": "Họp Hội Đồng Tài Chính & Pháp Chế: Thẩm Định Hợp Đồng Enterprise B2B",
                "description": "- 1. Thẩm định khung giá bản quyền On-Premise cho khối khách hàng Ngân hàng\n- 2. Rà soát các điều khoản cam kết bảo mật dữ liệu và SLA kỹ thuật\n- 3. Phê duyệt kế hoạch ngân sách Quý 1/2027",
                "day_idx": 10,
                "hour": 14,
                "minute": 0,
                "status": models.MeetingStatusEnum.SCHEDULED,
                "type": "OFFICIAL",
                "transcripts": [],
                "summary": "",
                "key_points": "",
                "decisions": [],
            },
            {
                "proj_key": None,  # Executive Board Meeting across all departments
                "title": "Hội Nghị Ban Điều Hành Cấp Cao: Tổng Kết Chiến Lược & Lộ Trình Axiom DX-OS Q4",
                "description": "- 1. Báo cáo tổng hợp tiến độ nghiệm thu công việc của cả 5 bộ phận chức năng\n- 2. Đánh giá hiệu quả ứng dụng AI trong tự động hóa biên bản và điều phối Mini Jira\n- 3. Phê duyệt chiến lược mở rộng thị trường và ngân sách đầu tư năm 2027",
                "day_idx": 11,
                "hour": 9,
                "minute": 0,
                "status": models.MeetingStatusEnum.SCHEDULED,
                "type": "EXECUTIVE",
                "transcripts": [],
                "summary": "",
                "key_points": "",
                "decisions": [],
            },
        ]

        total_meetings_seeded = 0
        total_segments_seeded = 0
        total_chunks_seeded = 0

        for m_tpl in meeting_templates:
            p_key = m_tpl["proj_key"]
            sched_dt = _week_dt(m_tpl["day_idx"], m_tpl["hour"], m_tpl["minute"])

            if p_key:
                d_bundle = dept_map[p_key]
                dept_id = d_bundle["dept"].id
                host_user = d_bundle["manager"]
                participant_users = d_bundle["members"]
            else:
                dept_id = None
                host_user = owner
                participant_users = [b["manager"] for b in dept_map.values()]

            meeting = (
                db.query(models.Meeting)
                .filter(
                    models.Meeting.organization_id == org.id,
                    models.Meeting.title == m_tpl["title"],
                )
                .first()
            )
            is_completed = m_tpl["status"] == models.MeetingStatusEnum.COMPLETED
            is_in_progress = m_tpl["status"] == models.MeetingStatusEnum.IN_PROGRESS

            if not meeting:
                meeting = models.Meeting(
                    organization_id=org.id,
                    department_id=dept_id,
                    created_by_id=host_user.id,
                    title=m_tpl["title"],
                    description=m_tpl["description"],
                    scheduled_at=sched_dt,
                    started_at=sched_dt if (is_completed or is_in_progress) else None,
                    ended_at=(sched_dt + timedelta(hours=1, minutes=15)) if is_completed else None,
                    status=m_tpl["status"],
                    approval_status="APPROVED",
                    meeting_type=m_tpl["type"],
                    created_at=sched_dt - timedelta(days=1),
                )
                db.add(meeting)
                db.flush()
            else:
                meeting.department_id = dept_id
                meeting.created_by_id = host_user.id
                meeting.description = m_tpl["description"]
                meeting.scheduled_at = sched_dt
                meeting.started_at = sched_dt if (is_completed or is_in_progress) else None
                meeting.ended_at = (sched_dt + timedelta(hours=1, minutes=15)) if is_completed else None
                meeting.status = m_tpl["status"]
                meeting.meeting_type = m_tpl["type"]
                db.flush()
            total_meetings_seeded += 1

            # Upsert MeetingMembers (Host + Participants)
            all_attendees = [(host_user, models.MeetingMemberRoleEnum.HOST)] + [
                (u, models.MeetingMemberRoleEnum.PARTICIPANT) for u in participant_users
            ]
            for att_user, att_role in all_attendees:
                mm = (
                    db.query(models.MeetingMember)
                    .filter(
                        models.MeetingMember.meeting_id == meeting.id,
                        models.MeetingMember.user_id == att_user.id,
                    )
                    .first()
                )
                mm_status = (
                    models.MeetingMemberStatusEnum.JOINED
                    if (is_completed or is_in_progress)
                    else models.MeetingMemberStatusEnum.ACCEPTED
                )
                if not mm:
                    db.add(
                        models.MeetingMember(
                            meeting_id=meeting.id,
                            user_id=att_user.id,
                            role=att_role,
                            status=mm_status,
                            joined_at=sched_dt if (is_completed or is_in_progress) else None,
                        )
                    )
                else:
                    mm.role = att_role
                    mm.status = mm_status

            # Upsert Agenda Topics
            existing_topics = db.query(models.Topic).filter(models.Topic.meeting_id == meeting.id).all()
            if not existing_topics:
                lines = [
                    l.lstrip("- ").strip()
                    for l in m_tpl["description"].split("\n")
                    if l.strip()
                ]
                for t_idx, t_line in enumerate(lines):
                    t_status = (
                        models.TopicStatusEnum.COMPLETED
                        if is_completed
                        else (
                            models.TopicStatusEnum.IN_PROGRESS
                            if (is_in_progress and t_idx == 0)
                            else models.TopicStatusEnum.PENDING
                        )
                    )
                    db.add(
                        models.Topic(
                            meeting_id=meeting.id,
                            title=t_line,
                            status=t_status,
                            order_index=t_idx,
                        )
                    )
                db.flush()
                existing_topics = db.query(models.Topic).filter(models.Topic.meeting_id == meeting.id).all()

            # Upsert TranscriptSegments & KnowledgeChunks for meetings with transcripts
            existing_segs = (
                db.query(models.TranscriptSegment)
                .filter(models.TranscriptSegment.meeting_id == meeting.id)
                .count()
            )
            speaker_pool = [host_user, *participant_users]
            first_seg_id = None
            if existing_segs == 0 and m_tpl["transcripts"]:
                for seq_idx, (spk_idx, st_time, end_time, content) in enumerate(
                    m_tpl["transcripts"], start=1
                ):
                    spk = speaker_pool[spk_idx % len(speaker_pool)]
                    topic_id = existing_topics[0].id if existing_topics else None
                    seg = models.TranscriptSegment(
                        meeting_id=meeting.id,
                        topic_id=topic_id,
                        speaker_id=spk.id,
                        content=content,
                        start_time=st_time,
                        end_time=end_time,
                        sequence=seq_idx,
                        confidence="0.98",
                        created_at=sched_dt + timedelta(minutes=seq_idx * 5),
                    )
                    db.add(seg)
                    db.flush()
                    if first_seg_id is None:
                        first_seg_id = seg.id
                    total_segments_seeded += 1

                    # Create corresponding KnowledgeChunk with precomputed semantic vector embedding
                    vec = embedding_service.embed_text(content)
                    chunk = models.KnowledgeChunk(
                        meeting_id=meeting.id,
                        source_type=models.TranscriptSourceTypeEnum.TRANSCRIPT,
                        source_id=seg.id,
                        content=content,
                        chunk_index=seq_idx,
                        metadata_json=json.dumps(
                            {
                                "speaker_name": spk.full_name,
                                "start_time": st_time,
                                "end_time": end_time,
                                "meeting_title": meeting.title,
                                "embedding": vec,
                            }
                        ),
                        created_at=sched_dt + timedelta(minutes=seq_idx * 5),
                    )
                    db.add(chunk)
                    total_chunks_seeded += 1

            # Upsert MeetingSummary & MeetingDecisions & FollowUpTasks for completed meetings
            if is_completed and m_tpl["summary"]:
                ms = (
                    db.query(models.MeetingSummary)
                    .filter(models.MeetingSummary.meeting_id == meeting.id)
                    .first()
                )
                if not ms:
                    db.add(
                        models.MeetingSummary(
                            meeting_id=meeting.id,
                            summary=m_tpl["summary"],
                            key_points=m_tpl["key_points"],
                            decisions="\n".join(d[0] for d in m_tpl["decisions"]),
                        )
                    )
                else:
                    ms.summary = m_tpl["summary"]
                    ms.key_points = m_tpl["key_points"]

                existing_decs = (
                    db.query(models.MeetingDecision)
                    .filter(models.MeetingDecision.meeting_id == meeting.id)
                    .count()
                )
                if existing_decs == 0:
                    for dec_desc, dec_key_msg in m_tpl["decisions"]:
                        db.add(
                            models.MeetingDecision(
                                meeting_id=meeting.id,
                                topic_id=existing_topics[0].id if existing_topics else None,
                                transcript_segment_id=first_seg_id,
                                proposer_id=host_user.id,
                                description=dec_desc,
                                key_message=dec_key_msg,
                                evidence_sentence=m_tpl["transcripts"][0][3] if m_tpl["transcripts"] else dec_desc,
                                status=models.MeetingDecisionStatusEnum.AGREED,
                            )
                        )

                # Link FollowUpTasks for this meeting to the department's Jira issues
                if p_key:
                    existing_ft = (
                        db.query(models.FollowUpTask)
                        .filter(models.FollowUpTask.meeting_id == meeting.id)
                        .count()
                    )
                    if existing_ft == 0:
                        dept_issues = (
                            db.query(models.Issue)
                            .filter(
                                models.Issue.department_id == dept_id,
                                models.Issue.parent_id.is_(None),
                            )
                            .limit(3)
                            .all()
                        )
                        for d_iss in dept_issues:
                            d_iss.meeting_id = meeting.id
                            if first_seg_id and not d_iss.transcript_segment_id:
                                d_iss.transcript_segment_id = first_seg_id
                            db.add(
                                models.FollowUpTask(
                                    meeting_id=meeting.id,
                                    topic_id=existing_topics[0].id if existing_topics else None,
                                    transcript_segment_id=first_seg_id,
                                    assignee_id=d_iss.assignee_id,
                                    title=d_iss.summary,
                                    description=d_iss.description,
                                    evidence_quote=m_tpl["transcripts"][0][3] if m_tpl["transcripts"] else d_iss.summary,
                                    deadline=d_iss.due_date,
                                    status=(
                                        models.FollowUpTaskStatusEnum.COMPLETED
                                        if d_iss.status == models.IssueStatusEnum.DONE
                                        else models.FollowUpTaskStatusEnum.CONFIRMED
                                    ),
                                    source=models.FollowUpTaskSourceEnum.AI_FULL,
                                    issue_id=d_iss.id,
                                )
                            )

        # Also update existing earlier meetings so they belong to the current week and have full metadata
        legacy_meetings = (
            db.query(models.Meeting)
            .filter(models.Meeting.organization_id == org.id)
            .all()
        )
        for lm in legacy_meetings:
            if not lm.scheduled_at:
                lm.scheduled_at = _week_dt(4, 10, 0)

        # ------------------------------------------------------------------
        # 6. Physical Knowledge Documents for Knowledge Base
        # ------------------------------------------------------------------
        kb_dir = os.path.join("storage/knowledge", org.id)
        os.makedirs(kb_dir, exist_ok=True)
        kb_docs_defs = [
            (
                "Chinh_Sach_Quan_Tri_Hoi_Nghi_Axiom_DX_OS_2026.md",
                "# QUY CHUẨN QUẢN TRỊ HỘI NGHỊ & ĐIỀU PHỐI CÔNG VIỆC AXIOM DX-OS\n\n"
                "1. **Agenda Gate:** Mọi cuộc họp chính thức bắt buộc đính kèm chương trình nghị sự tối thiểu 3 đầu mục.\n"
                "2. **Bóc tách Action Items tự động:** Các nhiệm vụ phát sinh trong cuộc họp được AI trích xuất và đồng bộ sang bảng Mini Jira của từng phòng ban trong vòng 60 giây sau khi kết thúc họp.\n"
                "3. **Bảo mật đa tổ chức:** Toàn bộ biên bản, tệp đính kèm và chỉ số hiệu suất được cô lập nghiêm ngặt theo `organization_id` và `department_id`.\n",
            ),
            (
                "Bao_Cao_Kien_Truc_AI_Faster_Whisper_Hybrid_Search.md",
                "# KIẾN TRÚC TRÍ TUỆ NHÂN TẠO & TÌM KIẾM NGỮ NGHĨA HYBRID SEARCH\n\n"
                "- **Speech-to-Text:** Sử dụng Faster-Whisper Large-v3 lượng tử hóa INT8 kết hợp bộ lọc Silero VAD.\n"
                "- **Dịch máy thời gian thực:** CTranslate2 hỗ trợ dịch song ngữ Việt - Anh độ trễ < 180ms.\n"
                "- **Kho Tri thức Ngữ nghĩa:** Kết hợp điểm từ khóa BM25/FTS và khoảng cách Vector Cosine Similarity 256 chiều.\n",
            ),
            (
                "Ke_Hoach_Ngan_Sach_FinOps_Va_Tang_Truong_Doanh_Thu_2027.md",
                "# KẾ HOẠCH TÀI CHÍNH FINOPS & CHIẾN LƯỢC TĂNG TRƯỞNG DOANH THU 2027\n\n"
                "- Tối ưu hóa 32% chi phí hạ tầng đám mây (tiết kiệm 4,800 USD/tháng).\n"
                "- Mục tiêu tăng trưởng doanh thu mảng Enterprise B2B đạt 180% trong Quý 1/2027.\n"
                "- Đảm bảo 100% tuân thủ tiêu chuẩn an toàn thông tin ISO/IEC 27001 và SOC2 Type II.\n",
            ),
        ]
        first_meeting = db.query(models.Meeting).filter(models.Meeting.organization_id == org.id).first()
        for doc_filename, doc_text in kb_docs_defs:
            existing_kdoc = (
                db.query(models.KnowledgeDocument)
                .filter(
                    models.KnowledgeDocument.organization_id == org.id,
                    models.KnowledgeDocument.filename == doc_filename,
                )
                .first()
            )
            doc_path = os.path.join(kb_dir, doc_filename)
            doc_bytes = doc_text.encode("utf-8")
            with open(doc_path, "wb") as f:
                f.write(doc_bytes)
            if not existing_kdoc:
                db.add(
                    models.KnowledgeDocument(
                        organization_id=org.id,
                        meeting_id=first_meeting.id if first_meeting else None,
                        uploaded_by_id=owner.id,
                        filename=doc_filename,
                        file_path=doc_path,
                        file_size=len(doc_bytes),
                        vector_status="READY",
                    )
                )

        # ------------------------------------------------------------------
        # 7. Real Audit Trail Records & Notifications
        # ------------------------------------------------------------------
        existing_audits = (
            db.query(models.AuditLog)
            .filter(models.AuditLog.organization_id == org.id)
            .count()
        )
        if existing_audits < 8:
            audit_samples = [
                (owner.id, "POLICY_ENFORCE", "policy:agenda_gate", "Kích hoạt chính sách bắt buộc Agenda Gate cho toàn bộ 5 phòng ban"),
                (dept_map["ENG"]["manager"].id, "CREATE_PROJECT", "jira:ENG", "Khởi tạo không gian Mini Jira Axiom Core Platform & Cloud Infrastructure"),
                (dept_map["AIE"]["manager"].id, "MODEL_DEPLOY", "ai:hybrid-search-v2", "Triển khai mô hình Hybrid FTS + Vector Cosine Similarity lên Production"),
                (dept_map["AXM"]["manager"].id, "UPDATE_MEMBER_ROLE", "dept:HR", "Bổ nhiệm và phân công 5 chuyên viên Nhân sự & Tuyển dụng"),
                (dept_map["PROD"]["manager"].id, "CREATE_MEETING", "meeting:prod-sprint", "Tạo lịch họp Review Thiết kế Sovereign UI & Lộ trình Gantt"),
                (dept_map["FIN"]["manager"].id, "EXPORT_ANALYTICS", "analytics:ndjson", "Kết xuất báo cáo kiểm toán đa tổ chức định dạng NDJSON"),
            ]
            for a_uid, a_act, a_res, a_det in audit_samples:
                db.add(
                    models.AuditLog(
                        organization_id=org.id,
                        user_id=a_uid,
                        action=a_act,
                        resource=a_res,
                        details=a_det,
                        ip_address="192.168.1.108",
                    )
                )

        db.commit()

        summary = {
            "organization": org.name,
            "organization_id": org.id,
            "total_departments": db.query(models.Department).filter(models.Department.organization_id == org.id).count(),
            "total_org_members": db.query(models.OrganizationMember).filter(models.OrganizationMember.organization_id == org.id).count(),
            "total_dept_members": (
                db.query(models.DepartmentMember)
                .join(models.Department, models.Department.id == models.DepartmentMember.department_id)
                .filter(models.Department.organization_id == org.id)
                .count()
            ),
            "total_jira_projects": db.query(models.JiraProject).filter(models.JiraProject.organization_id == org.id).count(),
            "total_sprints": (
                db.query(models.Sprint)
                .join(models.JiraProject, models.JiraProject.id == models.Sprint.project_id)
                .filter(models.JiraProject.organization_id == org.id)
                .count()
            ),
            "total_parent_issues": (
                db.query(models.Issue)
                .join(models.JiraProject, models.JiraProject.id == models.Issue.project_id)
                .filter(models.JiraProject.organization_id == org.id, models.Issue.parent_id.is_(None))
                .count()
            ),
            "total_subtasks": (
                db.query(models.Issue)
                .join(models.JiraProject, models.JiraProject.id == models.Issue.project_id)
                .filter(models.JiraProject.organization_id == org.id, models.Issue.parent_id.is_not(None))
                .count()
            ),
            "total_meetings": db.query(models.Meeting).filter(models.Meeting.organization_id == org.id).count(),
            "total_transcript_segments": (
                db.query(models.TranscriptSegment)
                .join(models.Meeting, models.Meeting.id == models.TranscriptSegment.meeting_id)
                .filter(models.Meeting.organization_id == org.id)
                .count()
            ),
            "total_knowledge_chunks": (
                db.query(models.KnowledgeChunk)
                .join(models.Meeting, models.Meeting.id == models.KnowledgeChunk.meeting_id)
                .filter(models.Meeting.organization_id == org.id)
                .count()
            ),
        }
        return summary
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


if __name__ == "__main__":
    result = seed_enterprise_dataset()
    print("=== AXIOM ENTERPRISE REAL DATASET SEEDED SUCCESSFULLY ===")
    print(json.dumps(result, indent=2, ensure_ascii=False))
