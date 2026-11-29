"""
Attachment Storage Retention & Orphan Cleanup Service.

Scans the physical attachment storage directory (`storage/attachments`),
cross-references files with active `IssueAttachment` records in the database,
and removes untracked/orphaned files as well as empty subdirectories.
"""

import os
from typing import Any, Dict, List
from sqlalchemy.orm import Session

from src.backend.models import IssueAttachment

DEFAULT_ATTACHMENTS_STORAGE_DIR = "storage/attachments"


def _normalize_path(path: str) -> str:
    """Resolve real absolute path with normalized casing for cross-platform comparison."""
    return os.path.normcase(os.path.realpath(os.path.abspath(path)))


def cleanup_orphaned_attachments(
    db: Session,
    storage_dir: str = DEFAULT_ATTACHMENTS_STORAGE_DIR,
) -> Dict[str, Any]:
    """
    Remove physical files under `storage_dir` that are not linked to any
    `IssueAttachment` database record, and prune empty issue directories.
    """
    if not os.path.exists(storage_dir):
        return {
            "removed_files_count": 0,
            "freed_bytes": 0,
            "removed_files": [],
        }

    storage_root = _normalize_path(storage_dir)

    tracked_records = db.query(IssueAttachment.file_path).all()
    tracked_paths = {
        _normalize_path(row.file_path)
        for row in tracked_records
        if row.file_path
    }

    removed_files: List[str] = []
    freed_bytes = 0

    for dirpath, _dirnames, filenames in os.walk(storage_dir, topdown=False):
        for filename in filenames:
            full_path = os.path.join(dirpath, filename)
            norm_full_path = _normalize_path(full_path)

            # Safety guard: never touch files outside storage_root
            if not norm_full_path.startswith(storage_root + os.sep):
                continue

            if norm_full_path not in tracked_paths:
                try:
                    file_size = os.path.getsize(full_path)
                except OSError:
                    file_size = 0

                try:
                    os.remove(full_path)
                    freed_bytes += file_size
                    rel_path = os.path.relpath(full_path, storage_dir).replace("\\", "/")
                    removed_files.append(rel_path)
                except OSError:
                    pass

        # Remove empty subdirectories (excluding root storage_dir itself)
        norm_dir = _normalize_path(dirpath)
        if norm_dir != storage_root and norm_dir.startswith(storage_root + os.sep):
            try:
                if not os.listdir(dirpath):
                    os.rmdir(dirpath)
            except OSError:
                pass

    return {
        "removed_files_count": len(removed_files),
        "freed_bytes": freed_bytes,
        "removed_files": removed_files,
    }
