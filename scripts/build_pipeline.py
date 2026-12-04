#!/usr/bin/env python3
"""Unified build pipeline: parses assets/ Markdown + YAML frontmatter into
SvelteKit static JSON/media and compiles ATS-friendly RenderCV PDFs.
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

import frontmatter
import yaml

ROOT_DIR = Path(__file__).resolve().parent.parent
ASSETS_DIR = ROOT_DIR / "assets"
ITEMS_DIR = ASSETS_DIR / "items"
STATIC_DIR = ROOT_DIR / "static"
STATIC_MEDIA_DIR = STATIC_DIR / "media"
STATIC_CV_DIR = STATIC_DIR / "cv"
GENERATED_DIR = ROOT_DIR / "src" / "lib" / "generated"
RENDERCV_WORK_DIR = ROOT_DIR / ".rendercv_build"

IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".svg", ".gif"}
YOUTUBE_PATTERNS = [
    re.compile(r"https?://(?:www\.|m\.)?youtube\.com/watch\?[^\s)\"'>]*v=([A-Za-z0-9_-]{11})"),
    re.compile(r"https?://youtu\.be/([A-Za-z0-9_-]{11})"),
    re.compile(r"https?://(?:www\.)?youtube\.com/shorts/([A-Za-z0-9_-]{11})"),
    re.compile(r"https?://(?:www\.)?youtube\.com/embed/([A-Za-z0-9_-]{11})"),
]
FACE_MARKER_RE = re.compile(r"<!--\s*face\s*:\s*(front|right|left|back)\s*-->", re.IGNORECASE)
MD_IMAGE_RE = re.compile(r"!\[([^\]]*)\]\(\./([^)\s]+)(?:\s+\"([^\"]*)\")?\)")
MD_LINK_RE = re.compile(r"\[([^\]]+)\]\((https?://[^)\s]+)(?:\s+\"([^\"]*)\")?\)")


def parse_ym(value: str | None) -> tuple[int, int]:
    """Parse 'present' or 'YYYY-MM' (or 'YYYY') into a sortable (year, month) tuple."""
    if not value:
        return (0, 0)
    raw = str(value).strip().lower()
    if raw == "present":
        return (9999, 12)
    if " - " in raw:
        raw = raw.split(" - ")[-1].strip()
    m = re.match(r"^(\d{4})(?:-(\d{1,2}))?", raw)
    if not m:
        return (0, 0)
    year = int(m.group(1))
    month = int(m.group(2)) if m.group(2) else 1
    return (year, month)


def item_sort_key(meta: dict[str, Any]) -> tuple[tuple[int, int], tuple[int, int], str]:
    """Sort newest -> oldest by end_date (or date), then start_date, then id."""
    end_ym = parse_ym(meta.get("end_date") or meta.get("date"))
    start_ym = parse_ym(meta.get("start_date") or meta.get("date"))
    return (end_ym, start_ym, str(meta.get("id", "")))


def format_date_label(meta: dict[str, Any], lang: str) -> str:
    """Create a readable date label for 3D ground tags and 2D timeline nodes."""
    present_word = "GÜNÜMÜZ" if lang == "tr" else "PRESENT"
    date_single = meta.get("date")
    start_date = str(meta.get("start_date") or "").strip()
    end_date = str(meta.get("end_date") or "").strip()

    if date_single and not start_date:
        return str(date_single).strip()
    if start_date and (not end_date or start_date == end_date):
        return start_date
    if start_date and end_date:
        end_disp = present_word if end_date.lower() == "present" else end_date
        return f"{start_date} — {end_disp}"
    return str(date_single or "")


def extract_youtube_videos(
    markdown_body: str,
    frontmatter_videos: list[dict[str, Any]] | None = None,
) -> list[dict[str, str]]:
    """Extract unique YouTube videos from frontmatter and Markdown content."""
    videos: list[dict[str, str]] = []
    seen: set[str] = set()

    def add_video(vid_id: str, title: str, url: str) -> None:
        if vid_id and vid_id not in seen:
            seen.add(vid_id)
            videos.append(
                {
                    "id": vid_id,
                    "title": title or "YouTube Video",
                    "url": url or f"https://www.youtube.com/watch?v={vid_id}",
                }
            )

    for entry in frontmatter_videos or []:
        url = str(entry.get("url", ""))
        vid_id = str(entry.get("id", ""))
        if not vid_id and url:
            vid_id = find_youtube_id(url) or ""
        if vid_id:
            add_video(vid_id, str(entry.get("title", "Video")), url)

    for match in MD_LINK_RE.finditer(markdown_body):
        label, url = match.group(1), match.group(2)
        vid_id = find_youtube_id(url)
        if vid_id:
            add_video(vid_id, label, url)

    for pattern in YOUTUBE_PATTERNS:
        for match in pattern.finditer(markdown_body):
            vid_id = match.group(1)
            add_video(vid_id, "YouTube Video", match.group(0))

    return videos


def find_youtube_id(url: str) -> str | None:
    """Return 11-char YouTube video ID if URL matches any supported format."""
    for pattern in YOUTUBE_PATTERNS:
        m = pattern.search(url)
        if m:
            return m.group(1)
    return None


def rewrite_relative_media(markdown_body: str, slug: str) -> tuple[str, list[str]]:
    """Rewrite ./image.png links inside Markdown to media/items/<slug>/image.png
    and collect referenced image paths for gallery display.
    """
    images: list[str] = []

    def _replace(match: re.Match[str]) -> str:
        alt = match.group(1)
        rel = match.group(2).lstrip("./")
        title = match.group(3)
        target = f"media/items/{slug}/{rel}"
        if target not in images:
            images.append(target)
        if title:
            return f'![{alt}]({target} "{title}")'
        return f"![{alt}]({target})"

    rewritten = MD_IMAGE_RE.sub(_replace, markdown_body)
    return rewritten, images


def split_faces(
    markdown_body: str,
    meta: dict[str, Any],
    videos: list[dict[str, str]],
    images: list[str],
    lang: str,
) -> dict[str, str]:
    """Build 4 smart lateral face markdown payloads (front, right, left, back).

    Supports explicit `<!-- face:right -->` markers; otherwise distributes content
    intelligently across the 4 lateral walls of the 3D Neon Grid prism.
    """
    markers = list(FACE_MARKER_RE.finditer(markdown_body))
    if markers:
        explicit: dict[str, str] = {"front": "", "right": "", "left": "", "back": ""}
        for idx, m in enumerate(markers):
            face_name = m.group(1).lower()
            start = m.end()
            end = markers[idx + 1].start() if idx + 1 < len(markers) else len(markdown_body)
            explicit[face_name] = markdown_body[start:end].strip()
        if not explicit["right"]:
            explicit["right"] = markdown_body[: markers[0].start()].strip()
        return explicit

    # Automatic 4-smart-face distribution
    summary = str(meta.get("summary", "")).strip()
    tags = [str(t) for t in (meta.get("tags") or [])]
    links = meta.get("links") or []

    # Left face: Media showcase (YouTube + images) or key bullet summary
    left_parts: list[str] = []
    if videos:
        heading = "### Canlı Video" if lang == "tr" else "### Live Video"
        left_parts.append(heading)
        for v in videos:
            left_parts.append(f"[{v['title']}]({v['url']})")
    if images:
        img_heading = "### Görsel Galeri" if lang == "tr" else "### Visual Gallery"
        left_parts.append(img_heading)
        for img in images:
            left_parts.append(f"![{meta.get('title', 'Visual')}]({img})")
    if not left_parts:
        left_parts.append(markdown_body.strip())

    # Back face: Tech stack + links + highlights
    back_parts: list[str] = []
    if tags:
        stack_heading = "### Teknoloji Yığını" if lang == "tr" else "### Tech Stack"
        back_parts.append(stack_heading)
        back_parts.append(" · ".join(f"`{t}`" for t in tags))
    if links:
        link_heading = "### Bağlantılar" if lang == "tr" else "### Links"
        back_parts.append(link_heading)
        for lnk in links:
            lbl = lnk.get("label", "Link")
            url = lnk.get("url", "")
            if url:
                back_parts.append(f"- [{lbl}]({url})")
    bullets = [line.strip() for line in markdown_body.splitlines() if line.strip().startswith("- ")]
    if bullets:
        hl_heading = "### Öne Çıkanlar" if lang == "tr" else "### Key Highlights"
        back_parts.append(hl_heading)
        back_parts.extend(bullets[:5])

    return {
        "front": summary,
        "right": markdown_body.strip(),
        "left": "\n\n".join(left_parts).strip(),
        "back": "\n\n".join(back_parts).strip() or summary,
    }


def load_yaml(path: Path) -> dict[str, Any]:
    with path.open("r", encoding="utf-8") as f:
        return yaml.safe_load(f) or {}


def parse_item_dir(item_dir: Path, lang: str, fallback_lang: str = "en") -> dict[str, Any] | None:
    """Load an item in requested language with fallback to fallback_lang."""
    target = item_dir / f"index.{lang}.md"
    if not target.exists():
        target = item_dir / f"index.{fallback_lang}.md"
    if not target.exists():
        return None

    post = frontmatter.load(str(target))
    meta: dict[str, Any] = dict(post.metadata)
    slug = item_dir.name
    body_raw = post.content or ""

    rewritten_body, body_images = rewrite_relative_media(body_raw, slug)
    cover = meta.get("cover")
    cover_path = ""
    if cover:
        cover_rel = str(cover).lstrip("./")
        cover_path = f"media/items/{slug}/{cover_rel}"

    all_images: list[str] = []
    if cover_path:
        all_images.append(cover_path)
    for img in body_images:
        if img not in all_images:
            all_images.append(img)

    videos = extract_youtube_videos(rewritten_body, meta.get("videos"))
    faces = split_faces(rewritten_body, meta, videos, all_images, lang)

    web_cfg = meta.get("web") or {}
    web_visible = bool(web_cfg.get("visible", True))

    return {
        "slug": slug,
        "id": str(meta.get("id") or slug),
        "type": str(meta.get("type") or "project"),
        "start_date": str(meta.get("start_date") or ""),
        "end_date": str(meta.get("end_date") or ""),
        "date": str(meta.get("date") or ""),
        "dateLabel": format_date_label(meta, lang),
        "location": str(meta.get("location") or ""),
        "title": str(meta.get("title") or slug),
        "organization": str(meta.get("organization") or ""),
        "summary": str(meta.get("summary") or ""),
        "tags": [str(t) for t in (meta.get("tags") or [])],
        "cover": cover_path,
        "images": all_images,
        "videos": videos,
        "links": meta.get("links") or [],
        "accentColor": str(web_cfg.get("accent_color") or ""),
        "webVisible": web_visible,
        "markdown": rewritten_body,
        "faces": faces,
        "ats": meta.get("ats") or {"enabled": False},
        "_sort": item_sort_key(meta),
    }


def copy_all_media() -> None:
    """Sync assets/media/ and item images to static/media/ cleanly."""
    if STATIC_MEDIA_DIR.exists():
        shutil.rmtree(STATIC_MEDIA_DIR)
    STATIC_MEDIA_DIR.mkdir(parents=True, exist_ok=True)

    src_media = ASSETS_DIR / "media"
    if src_media.exists():
        for path in src_media.rglob("*"):
            if path.is_file():
                rel = path.relative_to(src_media)
                dest = STATIC_MEDIA_DIR / rel
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(path, dest)

    if ITEMS_DIR.exists():
        for item_dir in sorted(ITEMS_DIR.iterdir()):
            if not item_dir.is_dir():
                continue
            for file_path in item_dir.iterdir():
                if file_path.is_file() and file_path.suffix.lower() in IMAGE_EXTS:
                    dest = STATIC_MEDIA_DIR / "items" / item_dir.name / file_path.name
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(file_path, dest)


def build_web_content(profile: dict[str, Any], languages: list[str]) -> dict[str, Any]:
    """Assemble src/lib/generated/content.json payload across languages."""
    locales_out: dict[str, Any] = {}
    for lang in languages:
        p_loc = (profile.get("locales") or {}).get(lang) or (profile.get("locales") or {}).get("en", {})
        parsed_items: list[dict[str, Any]] = []
        if ITEMS_DIR.exists():
            for item_dir in ITEMS_DIR.iterdir():
                if not item_dir.is_dir():
                    continue
                item = parse_item_dir(item_dir, lang)
                if item and item["webVisible"]:
                    parsed_items.append(item)

        parsed_items.sort(key=lambda x: x["_sort"], reverse=True)
        for item in parsed_items:
            item.pop("_sort", None)
            item.pop("ats", None)

        locales_out[lang] = {
            "profile": {
                "name": profile.get("name", ""),
                "email": profile.get("email", ""),
                "phone": profile.get("phone", ""),
                "website": profile.get("website", ""),
                "photo": profile.get("photo", ""),
                "logo": profile.get("logo", ""),
                "social_networks": profile.get("social_networks", []),
                "headline": p_loc.get("headline", ""),
                "location": p_loc.get("location", ""),
                "summary": p_loc.get("summary", ""),
                "about_markdown": p_loc.get("about_markdown", ""),
                "skills": p_loc.get("skills", []),
                "certificates": p_loc.get("certificates", []),
            },
            "items": parsed_items,
        }

    return {"languages": languages, "locales": locales_out}


def build_rendercv_yaml(
    profile: dict[str, Any],
    cv_profiles: dict[str, Any],
    profile_id: str,
    lang: str,
) -> dict[str, Any]:
    """Assemble a RenderCV v2.8 compatible YAML dict from profile + assets/items."""
    prof_cfg = cv_profiles["profiles"][profile_id]
    prof_loc = prof_cfg["locales"][lang]
    p_loc = (profile.get("locales") or {}).get(lang, {})

    raw_items: list[dict[str, Any]] = []
    if ITEMS_DIR.exists():
        for item_dir in ITEMS_DIR.iterdir():
            if item_dir.is_dir():
                parsed = parse_item_dir(item_dir, lang)
                if parsed:
                    raw_items.append(parsed)

    raw_items.sort(key=lambda x: x["_sort"], reverse=True)

    experiences: list[dict[str, Any]] = []
    projects: list[dict[str, Any]] = []
    education: list[dict[str, Any]] = []

    for item in raw_items:
        ats = item.get("ats") or {}
        if not ats.get("enabled"):
            continue
        allowed_profiles = ats.get("profiles") or []
        if profile_id not in allowed_profiles:
            continue

        override = (ats.get("profile_overrides") or {}).get(profile_id) or {}
        highlights = override.get("highlights", ats.get("highlights", []))
        item_type = item["type"]

        if item_type == "experience":
            entry: dict[str, Any] = {
                "company": override.get("company") or ats.get("company") or item["organization"],
                "position": override.get("position") or ats.get("position") or item["title"],
                "location": ats.get("location") or item["location"],
            }
            if ats.get("date") or item["date"]:
                entry["date"] = ats.get("date") or item["date"]
            else:
                entry["start_date"] = item["start_date"]
                entry["end_date"] = item["end_date"] or "present"
            if highlights:
                entry["highlights"] = highlights
            experiences.append(entry)

        elif item_type == "project":
            entry = {
                "name": override.get("name") or ats.get("name") or item["title"],
            }
            if ats.get("date") or item["date"]:
                entry["date"] = ats.get("date") or item["date"]
            else:
                entry["start_date"] = item["start_date"]
                entry["end_date"] = item["end_date"] or "present"
            if highlights:
                entry["highlights"] = highlights
            projects.append(entry)

        elif item_type == "education":
            entry = {
                "institution": override.get("institution") or ats.get("institution") or item["organization"],
                "area": override.get("area") or ats.get("area") or item["title"],
                "degree": ats.get("degree") or "Cert.",
                "location": ats.get("location") or item["location"],
            }
            if ats.get("date") or item["date"]:
                entry["date"] = ats.get("date") or item["date"]
            else:
                entry["start_date"] = item["start_date"]
                entry["end_date"] = item["end_date"] or "present"
            if highlights:
                entry["highlights"] = highlights
            education.append(entry)

    sections: dict[str, Any] = {
        "summary": [prof_loc["summary"]],
    }
    if experiences:
        sections["experience"] = experiences
    if projects:
        sections["projects"] = projects
    if education:
        sections["education"] = education
    if prof_loc.get("skills"):
        sections["skills"] = prof_loc["skills"]
    if prof_cfg.get("include_certificates") and p_loc.get("certificates"):
        sections["certificates"] = [
            {"name": c["name"], "summary": c["summary"]}
            for c in p_loc["certificates"]
        ]

    social_networks = [
        {"network": s["network"], "username": s["username"]}
        for s in (profile.get("social_networks") or [])
        if s.get("network") in {"LinkedIn", "GitHub", "GitLab", "ORCID", "Google Scholar", "ResearchGate", "StackOverflow", "X"}
    ]

    return {
        "cv": {
            "name": profile["name"],
            "headline": prof_loc["headline"],
            "location": prof_loc["location"],
            "email": profile["email"],
            "photo": "./blacksuit.png",
            "phone": profile["phone"],
            "website": profile["website"],
            "social_networks": social_networks,
            "sections": sections,
        },
        "design": cv_profiles.get("design", {"theme": "harvard", "header": {"photo_width": "3.5cm"}}),
        "locale": {
            "language": prof_loc.get("rendercv_language", "english" if lang == "en" else "turkish"),
        },
        "settings": {
            "current_date": "today",
        },
    }


def compile_rendercv_pdfs(profile: dict[str, Any], cv_profiles: dict[str, Any], languages: list[str]) -> list[dict[str, Any]]:
    """Generate RenderCV YAMLs and compile each into static/cv/<profile>_<lang>.pdf."""
    RENDERCV_WORK_DIR.mkdir(parents=True, exist_ok=True)
    STATIC_CV_DIR.mkdir(parents=True, exist_ok=True)

    photo_src = ASSETS_DIR / str(profile.get("photo", "media/blacksuit.png"))
    if photo_src.exists():
        shutil.copy2(photo_src, RENDERCV_WORK_DIR / "blacksuit.png")

    manifest: list[dict[str, Any]] = []

    for profile_id, prof_cfg in (cv_profiles.get("profiles") or {}).items():
        for lang in languages:
            if lang not in (prof_cfg.get("locales") or {}):
                continue
            yaml_data = build_rendercv_yaml(profile, cv_profiles, profile_id, lang)
            yaml_path = RENDERCV_WORK_DIR / f"{profile_id}_{lang}.yaml"
            with yaml_path.open("w", encoding="utf-8") as f:
                yaml.safe_dump(yaml_data, f, allow_unicode=True, sort_keys=False)

            pdf_rel_out = f"out/{profile_id}_{lang}.pdf"
            out_dir = RENDERCV_WORK_DIR / "out" / f"{profile_id}_{lang}"
            out_dir.mkdir(parents=True, exist_ok=True)

            cmd = [
                sys.executable,
                "-m",
                "rendercv",
                "render",
                str(yaml_path),
                "--output-folder",
                str(out_dir),
                "--pdf-path",
                pdf_rel_out,
                "--dont-generate-png",
                "--dont-generate-html",
                "--dont-generate-markdown",
                "--quiet",
            ]
            subprocess.run(cmd, check=True, cwd=str(RENDERCV_WORK_DIR))

            produced_pdf = RENDERCV_WORK_DIR / pdf_rel_out
            if not produced_pdf.exists():
                raise FileNotFoundError(f"Expected RenderCV PDF not found at {produced_pdf}")

            final_filename = f"{profile_id}_{lang}.pdf"
            final_dest = STATIC_CV_DIR / final_filename
            shutil.copy2(produced_pdf, final_dest)

            manifest.append(
                {
                    "id": profile_id,
                    "lang": lang,
                    "label": prof_cfg["locales"][lang]["label"],
                    "filename": final_filename,
                    "url": f"cv/{final_filename}",
                    "sizeBytes": final_dest.stat().st_size,
                }
            )
            print(f"[rendercv] Compiled {final_filename} ({final_dest.stat().st_size} bytes)")

    return manifest


def main() -> int:
    parser = argparse.ArgumentParser(description="Build CVauto web content and RenderCV PDFs")
    parser.add_argument("--skip-pdf", action="store_true", help="Skip RenderCV PDF compilation for fast UI builds")
    args = parser.parse_args()

    profile = load_yaml(ASSETS_DIR / "profile.yaml")
    cv_profiles = load_yaml(ASSETS_DIR / "cv-profiles.yaml")
    languages = sorted(list((profile.get("locales") or {"en": {}}).keys()))

    print(f"[pipeline] Languages: {languages}")
    copy_all_media()

    GENERATED_DIR.mkdir(parents=True, exist_ok=True)
    web_content = build_web_content(profile, languages)
    content_path = GENERATED_DIR / "content.json"
    with content_path.open("w", encoding="utf-8") as f:
        json.dump(web_content, f, ensure_ascii=False, indent=2)
    print(f"[pipeline] Wrote {content_path} ({len(web_content['locales']['en']['items'])} web items)")

    pdfs_path = GENERATED_DIR / "pdfs.json"
    if not args.skip_pdf:
        manifest = compile_rendercv_pdfs(profile, cv_profiles, languages)
        with pdfs_path.open("w", encoding="utf-8") as f:
            json.dump(manifest, f, ensure_ascii=False, indent=2)
        print(f"[pipeline] Wrote {pdfs_path} ({len(manifest)} PDFs)")
    elif not pdfs_path.exists():
        with pdfs_path.open("w", encoding="utf-8") as f:
            json.dump([], f)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
