Drop clips here. Nothing else to change: the site picks them up automatically.

  hero.mp4          Plays behind the hero headline (muted, loop, inline). Replaces the photo slideshow.
  film.mp4          "And then, the lights" section. Scroll-scrubbed: scrolling plays it forwards/backwards.
  walkthrough.mp4   Optional. Shown on phones/GPUs too weak for the live 3D walk, scrubbed by scroll.

Encoding (ffmpeg). For the two scrubbed clips, use an all-keyframe encode so scrubbing is smooth:
  hero:     ffmpeg -i in.mov -vf scale=1920:-2 -c:v libx264 -preset veryfast -crf 24 -an -movflags +faststart hero.mp4
  scrubbed: ffmpeg -i in.mov -vf scale=1600:-2 -c:v libx264 -preset veryfast -crf 26 -g 1 -an -movflags +faststart film.mp4
Keep each under about 10 MB. Venue-only footage looks best (lawn at golden hour, lights coming on).
