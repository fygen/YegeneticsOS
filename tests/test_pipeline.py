from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import build_pipeline as bp
import translate_content as tc


def test_chronological_sort_newest_first() -> None:
    items = [
        {"id": "old", "start_date": "2019-08", "end_date": "2019-08"},
        {"id": "present-item", "start_date": "2026-01", "end_date": "present"},
        {"id": "mid", "start_date": "2023-09", "end_date": "2025-01"},
    ]
    ordered = sorted(items, key=bp.item_sort_key, reverse=True)
    assert [i["id"] for i in ordered] == ["present-item", "mid", "old"]


def test_youtube_extraction() -> None:
    md = """
    Check this FPGA demo: [Watch it on YouTube](https://www.youtube.com/watch?v=OYWDSDwgbp8)
    And a short link: https://youtu.be/dQw4w9WgXcQ
    """
    videos = bp.extract_youtube_videos(md)
    ids = [v["id"] for v in videos]
    assert "OYWDSDwgbp8" in ids
    assert "dQw4w9WgXcQ" in ids


def test_4_face_smart_split_and_explicit_markers() -> None:
    meta = {
        "summary": "Short summary",
        "tags": ["FPGA", "Verilog"],
        "links": [{"label": "Demo", "url": "https://www.youtube.com/watch?v=OYWDSDwgbp8"}],
    }
    videos = [{"id": "OYWDSDwgbp8", "title": "Demo", "url": "https://www.youtube.com/watch?v=OYWDSDwgbp8"}]
    faces = bp.split_faces("- Bullet 1\n- Bullet 2", meta, videos, ["media/items/x/a.png"], "en")
    assert faces["front"] == "Short summary"
    assert "- Bullet 1" in faces["right"]
    assert "OYWDSDwgbp8" in faces["left"]
    assert "![Visual](media/items/x/a.png)" in faces["left"] or "media/items/x/a.png" in faces["left"]
    assert "`FPGA`" in faces["back"]

    explicit_md = """
Intro ignored when markers set
<!-- face:front -->Front custom
<!-- face:right -->Right custom
<!-- face:left -->Left custom
<!-- face:back -->Back custom
"""
    explicit = bp.split_faces(explicit_md, meta, [], [], "en")
    assert explicit == {
        "front": "Front custom",
        "right": "Right custom",
        "left": "Left custom",
        "back": "Back custom",
    }


def test_web_visible_filtering_and_ats_profiles() -> None:
    content = bp.build_web_content(bp.load_yaml(bp.ASSETS_DIR / "profile.yaml"), ["en", "tr"])
    en_ids = [i["id"] for i in content["locales"]["en"]["items"]]
    assert "vertibird-fpga-2021" in en_ids
    assert "alpler-software-2026" in en_ids
    # Ensure ATS private keys are stripped from web JSON
    for item in content["locales"]["en"]["items"]:
        assert "ats" not in item


def test_glossary_protection_roundtrip() -> None:
    glossary = tc.load_glossary()
    text = (
        "Built with React, SvelteKit, and `Docker` using .NET Core.\n"
        "See [Demo](./demo.png) and ```python\nprint('KUKA')\n```."
    )
    protected, mapping = tc.protect_text(text, glossary)
    assert "React" not in protected
    assert "SvelteKit" not in protected
    assert "`Docker`" not in protected
    assert ".NET Core" not in protected
    assert "./demo.png" not in protected
    restored = tc.restore_text(protected, mapping)
    assert restored == text
