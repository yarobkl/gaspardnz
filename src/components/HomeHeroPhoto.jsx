import { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { HOME_PHOTO_FALLBACK, pickHomePhoto } from "../utils/homePhotoSchedule.js";

// Never remove the last usable image before the next image has decoded.
export default function HomeHeroPhoto({ schedule, alt, onArtworkReady }) {
  const reduced = useReducedMotion();
  const [now, setNow] = useState(Date.now);
  const candidate = pickHomePhoto(schedule, now);
  const [shown, setShown] = useState(HOME_PHOTO_FALLBACK);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const refresh = () => setNow(Date.now());
    const retryImage = () => { refresh(); setRetry(v => v + 1); };
    const timer = setInterval(refresh, 60_000);
    window.addEventListener("online", retryImage);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => { clearInterval(timer); window.removeEventListener("online", retryImage); document.removeEventListener("visibilitychange", refresh); window.removeEventListener("focus", refresh); };
  }, []);
  useEffect(() => {
    if (candidate === HOME_PHOTO_FALLBACK) { setShown(candidate); return; }
    if (candidate === shown) return;
    let active = true;
    const image = new Image();
    image.onload = async () => {
      try { await image.decode?.(); } catch { return; }
      if (active) setShown(candidate);
    };
    image.onerror = () => {}; // Current locally rendered photo stays visible.
    image.src = candidate;
    return () => { active = false; image.onload = null; image.onerror = null; };
  }, [candidate, retry]);
  return <>
    <img src={HOME_PHOTO_FALLBACK} alt={alt} loading="eager" onLoad={()=>onArtworkReady?.()} onError={()=>onArtworkReady?.()} />
    <AnimatePresence initial={false}>
      {shown !== HOME_PHOTO_FALLBACK && <motion.img className="gnz-native-hero-rotating" key={shown} src={shown} alt="" aria-hidden="true" loading="eager"
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        transition={{ duration: reduced ? 0 : .65 }} onError={() => setShown(previous => previous === shown ? HOME_PHOTO_FALLBACK : previous)} />}
    </AnimatePresence>
  </>;
}
