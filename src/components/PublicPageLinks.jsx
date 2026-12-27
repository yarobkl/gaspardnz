const LINKS = [
  ["/", "Accueil"],
  ["/services", "Services"],
  ["/styliste-mariage-homme-paris", "Styliste mariage"],
  ["/conseil-image-homme-paris", "Conseil en image"],
  ["/galerie", "Galerie"],
  ["/lookbook", "Lookbook"],
  ["/videos", "Vidéos"],
  ["/style-du-mois", "Style du mois"],
  ["/actualites", "Actualités"],
  ["/partenaires", "Partenaires"],
  ["/a-propos", "À propos"],
  ["/contact", "Contact"],
];

export default function PublicPageLinks() {
  const path = typeof window === "undefined" ? "/" : window.location.pathname.replace(/\/$/, "") || "/";
  return (
    <nav aria-label="Pages GaspardNZ" style={{ maxWidth: 1050, margin: "0 auto 1.6rem", display: "flex", flexWrap: "wrap", justifyContent: "center", gap: ".4rem 1.4rem" }}>
      {LINKS.map(([href, label]) => (
        <a key={href} href={href} aria-current={path === href ? "page" : undefined} style={{ color: "rgba(245,240,232,.72)", textDecoration: path === href ? "underline" : "none", fontFamily: "'Montserrat', sans-serif", fontSize: 11, letterSpacing: ".12em", textTransform: "uppercase", minHeight: 44, display: "inline-flex", alignItems: "center" }}>{label}</a>
      ))}
    </nav>
  );
}
