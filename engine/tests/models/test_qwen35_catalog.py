import re

from nola_translator_engine.models.qwen35_catalog import QWEN35_NAMES, QWEN35_SPECS


EXPECTED_IDS = {
    "qwen35-0.8b-q4-k-m", "qwen35-0.8b-q8-0",
    "qwen35-2b-q4-k-m", "qwen35-2b-q8-0",
    "qwen35-4b-q4-k-m", "qwen35-4b-q8-0",
    "qwen35-9b-q4-k-m", "qwen35-9b-q8-0",
    "qwen35-27b-q4-k-m", "qwen35-27b-q5-k-m",
}


def test_qwen35_catalog_pins_complete_production_matrix():
    assert {spec.model_id for spec in QWEN35_SPECS} == EXPECTED_IDS
    assert set(QWEN35_NAMES) == EXPECTED_IDS
    for spec in QWEN35_SPECS:
        assert re.fullmatch(r"[0-9a-f]{40}", spec.revision)
        assert spec.files
        assert all(entry.size > 0 for entry in spec.files)
        assert all(
            entry.sha256 and re.fullmatch(r"[0-9a-f]{64}", entry.sha256)
            for entry in spec.files
        )
