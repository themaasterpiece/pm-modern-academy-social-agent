# Custom fonts (optional)

The school name on every post is drawn in **Cinzel Bold**, in red. It is a free font
(SIL Open Font License) bundled in the app image, chosen by the school on 14 Dec 2026.

This folder is mounted into the app at `/usr/local/share/fonts/custom`, so licensed
fonts copied here on the NAS (`/volume1/docker/pmma-social-agent/fonts/`) become
available to the renderer after `docker compose up -d --force-recreate api worker`.
Using a different font for the name also needs a one-line change to `NAME_FONT`
in `apps/api/src/creative/looks.ts`.
