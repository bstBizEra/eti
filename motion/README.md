# Sign-in motion loop

Remotion source for `public/login-motion.webm` and `public/login-motion.mp4`, the 12 s loop
that plays behind the eTravel welcome card (`WelcomeMotion` in `src/App.tsx`). It is a
separate project with its own dependencies; the app does not import it.

```
cd motion
npm ci
npx remotion studio                       # preview
npx remotion render LoginLoop ../public/login-motion.webm --codec=vp9 --crf=34 --muted
npx remotion render LoginLoop ../public/login-motion.mp4 --codec=h264 --crf=28 --muted
```

`public/login-background.webp` is a copy of the app's still background; update both together.
Remotion is free for teams of up to three people; larger organisations need a company licence
(https://www.remotion.dev/docs/license).
