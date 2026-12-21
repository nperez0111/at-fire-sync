# Night Flight video

For the 31-second **Your browser, unlocked** launch film, run
`bash media/render.sh --launch` with the prerequisites below. This writes
`media/at-fire-sync-launch.mp4` and a silent master, leaving the intro intact.
`media/launch.cjs` contains the scene timing, copy and animated sample records.
Preview with `bash media/render.sh --launch media/preview.png 2 5 11 15 17 20 25 30`.

## Original intro

From the repository root, run `bash media/render.sh` with Node.js 26, npm
and FFmpeg with libx264 and AAC support. Set `FFMPEG` to the executable
path if it isn't on your PATH. The script installs its drawing dependencies
in a temporary directory and removes them on exit.

The full render overwrites the silent and scored 1080×1920 masters in `media/`
and the 720×1280 web copy at `public/intro.mp4`. Only the web copy is tracked.

To preview the scenes without encoding video or replacing the web copy:

```sh
bash media/render.sh media/preview.png 1 5 9 13 16 20 24
```

`orbit.cjs` draws each frame from the site's SVGs and Allo font.
`audio/orbit.mjs` synthesizes the score. The arguments to `audio/mix.sh`
in `render.sh` set the duration and transition cues in seconds.
