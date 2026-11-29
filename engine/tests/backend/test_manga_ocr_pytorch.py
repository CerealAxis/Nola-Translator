from nola_translator_engine.backend.manga_ocr_pytorch import post_process_manga_text


def test_manga_ocr_post_process_matches_upstream_normalization():
    assert post_process_manga_text(" A B …・・.. １２ ") == "ＡＢ．．．．．．．１２"


def test_manga_ocr_post_process_keeps_japanese_text():
    assert post_process_manga_text(" これは テストです ") == "これはテストです"
