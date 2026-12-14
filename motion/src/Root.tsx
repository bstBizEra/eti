import { Composition } from "remotion";
import { LoginLoop } from "./LoginLoop";

// Rendered once into ../public/login-motion.{webm,mp4}: see README.md.
export const RemotionRoot: React.FC = () => (
  <Composition
    id="LoginLoop"
    component={LoginLoop}
    durationInFrames={360}
    fps={30}
    width={1440}
    height={810}
  />
);
