#!/usr/bin/env python3
"""Glossary-protected translation helper for assets/items/*.

Protects technical terms from assets/glossary.yaml, inline code, fenced code
blocks, and Markdown link/image URLs so domain terms (e.g. React, SvelteKit,
KUKA, Docker) are never mistranslated.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import urllib.request
from pathlib import Path
from typing import Any

import frontmatter
import yaml

ROOT_DIR = Path(__file__).resolve().parent.parent
ASSETS_DIR = ROOT_DIR / "assets"
ITEMS_DIR = ASSETS_DIR / "items"
GLOSSARY_PATH = ASSETS_DIR / "glossary.yaml"

FENCED_CODE_RE = re.compile(r"```[\s\S]*?```", re.MULTILINE)
INLINE_CODE_RE = re.compile(r"`[^`\n]+`")
MD_URL_RE = re.compile(r"\]\(([^)\s]+(?:\s+\"[^\"]*\")?)\)")


def load_glossary(path: Path = GLOSSARY_PATH) -> list[str]:
    if not path.exists():
        return []
    with path.open("r", encoding="utf-8") as f:
        data = yaml.safe_load(f) or {}
    terms = [str(t) for t in (data.get("do_not_translate") or []) if str(t).strip()]
    # Sort longest first so multi-word terms like "Open edX Frontend Plugin Framework" match before "React"
    return sorted(set(terms), key=len, reverse=True)


def protect_text(text: str, glossary: list[str]) -> tuple[str, dict[str, str]]:
    """Replace code blocks, inline code, URLs, and glossary terms with __KEEP_N__ tokens."""
    mapping: dict[str, str] = {}
    counter = 0

    def stash(original: str) -> str:
        nonlocal counter
        token = f"__KEEP_{counter:04d}__"
        counter += 1
        mapping[token] = original
        return token

    out = FENCED_CODE_RE.sub(lambda m: stash(m.group(0)), text)
    out = INLINE_CODE_RE.sub(lambda m: stash(m.group(0)), out)
    out = MD_URL_RE.sub(lambda m: f"]({stash(m.group(1))})", out)

    for term in glossary:
        escaped = re.escape(term)
        # Match whole token when flanked by word chars; handle symbols like C# or .NET Core cleanly
        prefix = r"(?<![A-Za-z0-9_])" if re.match(r"^[A-Za-z0-9]", term) else ""
        suffix = r"(?![A-Za-z0-9_])" if re.search(r"[A-Za-z0-9]$", term) else ""
        pattern = re.compile(f"{prefix}{escaped}{suffix}")
        out = pattern.sub(lambda m: stash(m.group(0)), out)

    return out, mapping


def restore_text(text: str, mapping: dict[str, str]) -> str:
    """Restore __KEEP_N__ placeholders back to original protected segments."""
    restored = text
    # Restore in reverse creation order in case of nested references
    for token in sorted(mapping.keys(), reverse=True):
        restored = restored.replace(token, mapping[token])
    return restored


def translate_with_gemini(protected_text: str, source_lang: str, target_lang: str, api_key: str) -> str:
    url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key={api_key}"
    prompt = (
        f"Translate the following CV/technical text from {source_lang} to {target_lang}. "
        "CRITICAL RULES:\n"
        "1. Preserve ALL __KEEP_XXXX__ placeholders EXACTLY as written without modifying spaces, underscores, or numbers.\n"
        "2. Preserve Markdown formatting (# headings, lists, bold, links).\n"
        "3. Use natural, idiomatic professional CV tone.\n\n"
        f"{protected_text}"
    )
    payload = json.dumps({"contents": [{"parts": [{"text": prompt}]}]}).encode("utf-8")
    req = urllib.request.Request(url, data=payload, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=45) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    return data["candidates"][0]["content"]["parts"][0]["text"].strip()


def process_item(
    item_dir: Path,
    source_lang: str,
    target_lang: str,
    glossary: list[str],
    force: bool,
    export_prompt: bool,
) -> str:
    src_file = item_dir / f"index.{source_lang}.md"
    dst_file = item_dir / f"index.{target_lang}.md"

    if not src_file.exists():
        return "skip_missing_source"
    if dst_file.exists() and not force:
        return "skip_exists"

    post = frontmatter.load(str(src_file))
    meta = dict(post.metadata)
    body = post.content or ""

    protected_body, body_map = protect_text(body, glossary)
    protected_title, title_map = protect_text(str(meta.get("title", "")), glossary)
    protected_summary, summary_map = protect_text(str(meta.get("summary", "")), glossary)

    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if api_key and not export_prompt:
        tr_title = restore_text(translate_with_gemini(protected_title, source_lang, target_lang, api_key), title_map)
        tr_summary = restore_text(translate_with_gemini(protected_summary, source_lang, target_lang, api_key), summary_map)
        tr_body = restore_text(translate_with_gemini(protected_body, source_lang, target_lang, api_key), body_map)

        meta["title"] = tr_title
        meta["summary"] = tr_summary
        out_post = frontmatter.Post(tr_body, **meta)
        dst_file.write_text(frontmatter.dumps(out_post), encoding="utf-8")
        return "translated_api"

    if export_prompt:
        print(f"=== {item_dir.name} ({source_lang} -> {target_lang}) ===")
        print(f"TITLE: {protected_title}")
        print(f"SUMMARY: {protected_summary}")
        print("BODY:\n" + protected_body)
        print(f"PROTECTED TOKENS: {len(body_map) + len(title_map) + len(summary_map)}\n")
        return "exported_prompt"

    return "needs_api_key"


def main() -> int:
    parser = argparse.ArgumentParser(description="Glossary-protected CV content translator")
    parser.add_argument("--source", default="en", help="Source language code (default: en)")
    parser.add_argument("--target", default="tr", help="Target language code (default: tr)")
    parser.add_argument("--force", action="store_true", help="Overwrite existing target files")
    parser.add_argument("--export-prompt", action="store_true", help="Print protected text ready for manual translation")
    args = parser.parse_args()

    glossary = load_glossary()
    counts: dict[str, int] = {}
    for item_dir in sorted(ITEMS_DIR.iterdir()):
        if not item_dir.is_dir():
            continue
        status = process_item(item_dir, args.source, args.target, glossary, args.force, args.export_prompt)
        counts[status] = counts.get(status, 0) + 1

    print(f"[translate] Summary: {counts}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
