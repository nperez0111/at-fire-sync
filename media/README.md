# Night Flight video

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
