# Custom fonts (optional)

The school name on every post is drawn in **Algerian** when that font is available,
otherwise in **Cinzel Decorative Black** (a free font with the same decorative capitals,
SIL Open Font License, bundled in the image).

Algerian is a commercial Monotype font. If the school owns a licence (it comes with
some Microsoft Office installs as `ALGER.TTF`), copy the file into this folder on the NAS:

    /volume1/docker/pmma-social-agent/fonts/ALGER.TTF

then restart the app: `docker compose up -d --force-recreate api worker`.
New posts will use it. Nothing else needs changing.
