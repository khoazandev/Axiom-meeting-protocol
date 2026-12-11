"""CLI Entrypoint for Axiom Clean Reset & Staggered 8h/Day Enterprise Dataset Seeder."""

import json
from src.backend.services.enterprise_seeder import seed_enterprise_dataset

if __name__ == "__main__":
    result = seed_enterprise_dataset()
    print("=== AXIOM CLEAN STAGGERED 8H/DAY DATASET SEEDED SUCCESSFULLY ===")
    print(json.dumps(result, indent=2, ensure_ascii=False))
