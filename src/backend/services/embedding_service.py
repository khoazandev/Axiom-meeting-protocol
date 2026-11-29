"""
Embedding Service — Wraps Ollama nomic-embed-text for vector embeddings
with deterministic local semantic concept + n-gram fallback for fast hybrid search.

Used by:
1. RAG feedback learning pipeline (task extraction corrections)
2. Knowledge Base Hybrid Search (FTS + Vector Cosine Similarity)
"""

import hashlib
import logging
import math
import re
from typing import Optional

import requests

from src.backend.core.config import get_settings

logger = logging.getLogger("axiom.embedding")

# Domain synonym & concept clusters (Vietnamese + English) mapped to shared latent dimensions
SEMANTIC_CONCEPT_CLUSTERS: list[set[str]] = [
    # 0. Finance / Revenue / Business Strategy
    {
        "doanh thu",
        "lợi nhuận",
        "tăng trưởng",
        "doanh số",
        "tài chính",
        "ngân sách",
        "kinh doanh",
        "chiến lược",
        "kế hoạch",
        "mục tiêu",
        "quý",
        "năm",
        "kpi",
        "chi phí",
        "đầu tư",
        "thị trường",
        "cổ tức",
        "revenue",
        "profit",
        "growth",
        "sales",
        "financial",
        "finance",
        "strategy",
        "strategic",
        "quarter",
        "quarterly",
        "budget",
        "forecast",
        "target",
        "roi",
        "margin",
    },
    # 1. Engineering / Infrastructure / Audio / Realtime Systems
    {
        "hạ tầng",
        "âm thanh",
        "webrtc",
        "livekit",
        "kỹ thuật",
        "hệ thống",
        "máy chủ",
        "server",
        "backend",
        "frontend",
        "api",
        "whisper",
        "stt",
        "độ trễ",
        "latency",
        "docker",
        "database",
        "kiến trúc",
        "architecture",
        "microservice",
        "triển khai",
        "deploy",
        "audio",
        "streaming",
        "bandwidth",
    },
    # 2. HR / Recruitment / Talent Management
    {
        "tuyển dụng",
        "ứng viên",
        "phỏng vấn",
        "nhân sự",
        "cv",
        "hồ sơ",
        "onboarding",
        "đánh giá",
        "lương",
        "thưởng",
        "đào tạo",
        "candidate",
        "interview",
        "hiring",
        "recruitment",
        "talent",
        "resume",
    },
    # 3. Security / Governance / Compliance
    {
        "bảo mật",
        "an toàn",
        "phân quyền",
        "rbac",
        "audit",
        "chính sách",
        "rủi ro",
        "xác thực",
        "mã hóa",
        "security",
        "policy",
        "compliance",
        "authentication",
        "permission",
        "vulnerability",
        "encryption",
    },
    # 4. Task / Project Management / Agile Execution
    {
        "nhiệm vụ",
        "công việc",
        "tiến độ",
        "deadline",
        "sprint",
        "kanban",
        "jira",
        "bàn giao",
        "backlog",
        "milestone",
        "task",
        "issue",
        "project",
        "roadmap",
        "action item",
        "follow up",
    },
    # 5. Product / UX / Interface Design
    {
        "giao diện",
        "trải nghiệm",
        "người dùng",
        "thiết kế",
        "tính năng",
        "sản phẩm",
        "ui",
        "ux",
        "design",
        "prototype",
        "figma",
        "feature",
        "product",
        "usability",
    },
]

STOPWORDS: set[str] = {
    "và",
    "của",
    "các",
    "những",
    "trong",
    "cho",
    "với",
    "được",
    "là",
    "có",
    "đã",
    "sẽ",
    "đang",
    "về",
    "từ",
    "theo",
    "này",
    "đó",
    "khi",
    "để",
    "the",
    "and",
    "for",
    "with",
    "this",
    "that",
    "from",
    "are",
    "was",
    "were",
    "have",
    "has",
    "had",
    "into",
    "onto",
}


class EmbeddingService:
    """Generate embeddings via Ollama's /api/embed endpoint with deterministic local semantic fallback."""

    MODEL = "nomic-embed-text"
    LOCAL_DIM = 256
    CONCEPT_DIMS = 48  # First 48 dimensions reserved for semantic concept clusters (8 dims per cluster)

    def embed(self, text: str) -> Optional[list[float]]:
        """
        Return embedding vector for the given text via Ollama.

        Returns:
            list[float] (768-dim) or None if embedding fails.
        """
        settings = get_settings()
        base_url = (getattr(settings, "ollama_base_url", None) or "http://localhost:11434").rstrip("/")

        try:
            resp = requests.post(
                f"{base_url}/api/embed",
                json={"model": self.MODEL, "input": text},
                timeout=(1.0, 5.0),
            )
            resp.raise_for_status()
            embeddings = resp.json().get("embeddings", [])
            if embeddings:
                return embeddings[0]
            logger.warning("Ollama returned empty embeddings for text: %s...", text[:80])
            return None
        except Exception as e:
            logger.warning("Embedding failed: %s", e)
            return None

    def _local_semantic_embedding(self, text: str, dim: int = LOCAL_DIM) -> list[float]:
        """
        Compute a deterministic, L2-normalized semantic vector in <1ms.

        Combines:
        1. Bilingual domain concept cluster activations (dimensions 0..47)
        2. Multi-probe hashed word unigrams and bigrams (dimensions 48..dim-1)
        3. Sub-word character 4-grams for morphological similarity
        """
        if not text or not text.strip():
            return [0.0] * dim

        vec = [0.0] * dim
        words = re.findall(r"\w+", text.lower())
        if not words:
            return vec

        norm_text = " ".join(words)
        padded_text = f" {norm_text} "

        concept_space = min(self.CONCEPT_DIMS, dim // 2)
        lexical_offset = concept_space
        lexical_space = max(1, dim - lexical_offset)

        # 1. Domain semantic concept cluster activations
        dims_per_cluster = max(1, concept_space // max(1, len(SEMANTIC_CONCEPT_CLUSTERS)))
        for c_idx, cluster_terms in enumerate(SEMANTIC_CONCEPT_CLUSTERS):
            hits = sum(1 for term in cluster_terms if f" {term} " in padded_text)
            if hits > 0:
                base_idx = (c_idx * dims_per_cluster) % concept_space
                activation = 4.5 * (1.0 + 0.35 * math.log1p(hits))
                for offset in range(dims_per_cluster):
                    decay = 1.0 - (0.08 * offset)
                    vec[(base_idx + offset) % concept_space] += activation * max(0.4, decay)

        # 2. Content word unigrams (multi-probe hashing across 4 buckets to prevent collision spikes)
        content_tokens = [w for w in words if len(w) > 1 and w not in STOPWORDS]
        if not content_tokens:
            content_tokens = [w for w in words if len(w) > 1]

        for tok in content_tokens:
            digest = hashlib.md5(tok.encode("utf-8")).digest()
            for probe in range(4):
                bucket_val = int.from_bytes(digest[probe * 4 : (probe + 1) * 4], "little")
                idx = lexical_offset + (bucket_val % lexical_space)
                vec[idx] += 0.5

            # 3. Character 4-grams for longer words (morphological stem matching)
            if len(tok) >= 5:
                for i in range(len(tok) - 3):
                    ngram = tok[i : i + 4]
                    ng_hash = int.from_bytes(hashlib.md5(ngram.encode("utf-8")).digest()[:4], "little")
                    idx = lexical_offset + (ng_hash % lexical_space)
                    vec[idx] += 0.12

        # 4. Content word bigrams
        for i in range(len(content_tokens) - 1):
            bigram = f"{content_tokens[i]}_{content_tokens[i + 1]}"
            bg_digest = hashlib.md5(bigram.encode("utf-8")).digest()
            for probe in range(2):
                bucket_val = int.from_bytes(bg_digest[probe * 4 : (probe + 1) * 4], "little")
                idx = lexical_offset + (bucket_val % lexical_space)
                vec[idx] += 0.45

        # L2 normalize
        norm = math.sqrt(sum(v * v for v in vec))
        if norm > 0:
            vec = [v / norm for v in vec]
        return vec

    def embed_text(self, text: str, dim: int = LOCAL_DIM) -> list[float]:
        """Return a fast deterministic semantic embedding vector with consistent dimensionality."""
        return self._local_semantic_embedding(text, dim=dim)

    def embed_with_fallback(self, text: str, dim: int = LOCAL_DIM) -> list[float]:
        """Try remote Ollama embedding first; fall back to local semantic embedding if offline."""
        remote_vec = self.embed(text)
        if remote_vec:
            return remote_vec
        return self._local_semantic_embedding(text, dim=dim)

    def compute_semantic_similarity(
        self,
        query: str,
        candidate: str,
        candidate_embedding: Optional[list[float]] = None,
    ) -> float:
        """Compute semantic cosine similarity between query and candidate text/embedding."""
        query_vec = self.embed_text(query)
        if candidate_embedding and len(candidate_embedding) == len(query_vec):
            cand_vec = candidate_embedding
        else:
            cand_vec = self.embed_text(candidate)
        return self.cosine_similarity(query_vec, cand_vec)

    @staticmethod
    def cosine_similarity(a: list[float], b: list[float]) -> float:
        """Compute cosine similarity between two vectors."""
        if not a or not b or len(a) != len(b):
            return 0.0
        dot = sum(x * y for x, y in zip(a, b))
        norm_a = math.sqrt(sum(x * x for x in a))
        norm_b = math.sqrt(sum(x * x for x in b))
        if norm_a == 0 or norm_b == 0:
            return 0.0
        return dot / (norm_a * norm_b)


# Global singleton
embedding_service = EmbeddingService()
