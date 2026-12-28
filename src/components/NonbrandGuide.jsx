import { NONBRAND_GUIDES } from "../data/nonbrandGuides.js";
import { GOLD } from "../constants.js";

export default function NonbrandGuide({ route }) {
  const guide = NONBRAND_GUIDES[route];
  if (!guide) return null;
  return <section aria-labelledby="guides-title" style={{ maxWidth: 980, margin: "0 auto", padding: "2.5rem 1.25rem 4rem" }}>
    <h2 id="guides-title" style={{ fontFamily: "'Cormorant Garamond', serif", fontSize: "clamp(2rem,4vw,3.8rem)", fontWeight: 400 }}>{guide.heading}</h2>
    <div style={{ display: "grid", gap: 16 }}>
      {guide.items.map(([title, copy]) => <article key={title} style={{ borderLeft: "1px solid rgba(184,151,62,.45)", padding: "0 1.15rem" }}>
        <h3 style={{ fontFamily: "'Cormorant Garamond', serif", fontSize: "1.5rem", margin: "0 0 .45rem" }}>{title}</h3>
        <p style={{ fontFamily: "'Montserrat', sans-serif", fontSize: ".87rem", color: "rgba(245,240,232,.72)", lineHeight: 1.8, margin: 0 }}>{copy}</p>
      </article>)}
    </div>
    <p style={{ marginTop: 28 }}><a href={guide.link} style={{ color: GOLD, textDecoration: "underline", fontFamily: "'Montserrat', sans-serif", fontSize: ".9rem" }}>{guide.linkLabel}</a></p>
  </section>;
}
