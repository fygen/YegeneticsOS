# CVauto — TRON 3D/2D Interactive CV & Unified RenderCV Pipeline

Static SvelteKit application featuring:
- **3D TRON Grid** (`Three.js` `WebGLRenderer` + `CSS3DRenderer`) with pitch-black neon-lit environment, zigzag newest-to-oldest monoliths, ground circuit lines with date labels, 4-sided live HTML walls, inline playable YouTube videos, desktop (`WASD`/Arrows/`Space`/`E`/Hybrid Mouse) & mobile (virtual joystick + touch look) controls.
- **2D TRON Circuit Timeline** for fast scanning and devices without WebGL, with animated spatial morph transitions between 3D ↔ 2D.
- **Single-Source `assets/` + RenderCV Compiler** compiling Markdown + hidden ATS YAML frontmatter into both web JSON/media and 6 ATS-ready Harvard-theme PDFs (`allexperience`, `web_ai`, `deeptech` × `EN / TR`).
- **Glossary-Protected Translator (`glossary.yaml`)** keeping technical names (`React`, `SvelteKit`, `KUKA`, `Docker`, etc.) intact.

## Commands

> Note: Requires Node.js v22+ / v24 (installed at `~/.nvm/versions/node/v24.14.0/bin`) and `uv`.

```bash
# 1. Build web JSON/media + compile all 6 RenderCV ATS PDFs
uv run python scripts/build_pipeline.py

# 2. Run pipeline unit tests
uv run pytest -v

# 3. Typecheck and build static site into build/
PATH="$HOME/.nvm/versions/node/v24.14.0/bin:$PATH" npm run check
PATH="$HOME/.nvm/versions/node/v24.14.0/bin:$PATH" npm run build

# 4. Preview static production build locally
PATH="$HOME/.nvm/versions/node/v24.14.0/bin:$PATH" npm run preview

# 5. Translate missing language files while preserving glossary.yaml terms
GEMINI_API_KEY=... uv run python scripts/translate_content.py --source en --target tr
# Or export protected prompts without an API key:
uv run python scripts/translate_content.py --source en --target de --export-prompt
```

## Connecting `assets/` as a Separate GitHub Submodule

`CVauto/assets/` is initialized as its own Git repository. To push it to a separate GitHub repo and wire it as a submodule of `CVauto`:

```bash
cd assets
git remote add origin git@github.com:<USER>/cv-assets.git
git push -u origin main
cd ..
git init
git submodule add git@github.com:<USER>/cv-assets.git assets
```
