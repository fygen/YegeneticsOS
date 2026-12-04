# Yegenetics 3D / CVauto — Interactive 3D/2D CV & Unified RenderCV Pipeline

Static SvelteKit application featuring:
- **Yegenetics 3D Space** (Pure `Three.js` WebGL engine with 4-face CanvasTextures, 1-draw-call procedural GLSL floor grid, dynamic resolution scaling, 3D Raycaster clicking & FPS Crosshair, desktop `WASD`/Arrows/`Shift` Sprint/`Space`/`E` toggle + mobile landscape & damped touch controls).
- **2D Neon Circuit Timeline** for fast scanning and devices without WebGL, with animated spatial morph transitions between 3D ↔ 2D.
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

# 4. Preview static production build locally (append ?debug=1 on mobile for live telemetry/console)
PATH="$HOME/.nvm/versions/node/v24.14.0/bin:$PATH" npm run preview -- --host

# 5. Translate missing language files while preserving glossary.yaml terms
GEMINI_API_KEY=... uv run python scripts/translate_content.py --source en --target tr
```
