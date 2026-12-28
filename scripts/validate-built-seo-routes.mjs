import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { NONBRAND_GUIDES } from "../src/data/nonbrandGuides.js";
import { CALCOM_BOOKING_URL } from "../src/constants.js";
import { existsSync, readFileSync } from "node:fs";

const site = "https://gaspardnz.style";
const routes = {
  "/a-propos": "À propos de GaspardNZ | Styliste et Habilleur à Paris",
  "/services": "Services GaspardNZ | Habillage Mariage, Galas et Événements",
  "/styliste-mariage-homme-paris": "Styliste Mariage Homme Paris | GaspardNZ",
  "/conseil-image-homme-paris": "Conseil en Image Homme Paris | GaspardNZ",
  "/lookbook": "Lookbook GaspardNZ | Inspirations Style et Habillage Premium",
  "/contact": "Contact GaspardNZ | Rendez-vous Habillage Premium à Paris",
  "/galerie": "Galerie GaspardNZ | Looks, Costumes et Inspirations",
  "/videos": "Vidéos GaspardNZ | Style, Mariage et Événements",
  "/partenaires": "Partenaires GaspardNZ | Prestataires Mariage et Événement",
  "/style-du-mois": "Style du Mois GaspardNZ | Pièces et Inspirations Premium",
  "/actualites": "Actualités GaspardNZ | Style, Voyages et Événements",
};

for (const [route, title] of Object.entries(routes)) {
  const file = `dist${route}/index.html`;
  assert.equal(existsSync(file), true, `built SEO page missing: ${file}`);
  const html = readFileSync(file, "utf8");
  const canonical = `${site}${route}`;

  assert.equal(html.includes(`<title>${title}</title>`), true, `${route} has wrong title`);
  assert.equal(html.includes(`<link rel="canonical" href="${canonical}" />`), true, `${route} has wrong canonical`);
  assert.equal(html.includes(`property="og:url" content="${canonical}"`), true, `${route} has wrong og:url`);
  assert.equal(html.includes(`<link rel="alternate" hreflang="fr" href="${canonical}" />`), true, `${route} has wrong fr hreflang`);
  assert.equal(html.includes(`<link rel="alternate" hreflang="x-default" href="${canonical}" />`), true, `${route} has wrong x-default hreflang`);

  for (const lang of ["en", "es", "zh"]) {
    assert.equal(html.includes(`hreflang="${lang}"`), false, `${route} exposes non-indexable ${lang} hreflang`);
  }

  assert.equal(html.includes("<h1"), true, `${route} is missing static H1 content`);
  assert.equal(html.includes("<h2"), true, `${route} is missing supporting static content`);
  assert.equal(html.includes('href="/services"'), true, `${route} is missing internal links`);
  assert.equal(html.includes('href="/conseil-image-homme-paris"'), true, `${route} is missing image-consulting internal link`);
  assert.equal(html.includes(CALCOM_BOOKING_URL), true, `${route} is missing booking CTA`);

  if (route === "/styliste-mariage-homme-paris") {
    assert.equal(html.includes("Styliste mariage homme à Paris"), true, "marriage acquisition page is missing target H1");
    assert.equal(html.includes('"@type":"FAQPage"'), true, "marriage acquisition page is missing FAQ schema");
  }

  if (route === "/conseil-image-homme-paris") {
    assert.equal(html.includes("Conseil en image homme à Paris"), true, "image-consulting acquisition page is missing target H1");
    assert.equal(html.includes('"@type":"FAQPage"'), true, "image-consulting acquisition page is missing FAQ schema");
    assert.equal(html.includes('"@type":"Service"'), true, "image-consulting acquisition page is missing Service schema");
  }
}

console.log(`Built SEO route validation passed (${Object.keys(routes).length} routes)`);

const allPaths = ["/", ...Object.keys(routes)];
for (const path of allPaths) {
  const html = readFileSync(path === "/" ? "dist/index.html" : `dist${path}/index.html`, "utf8");
  const doc = new JSDOM(html).window.document;
  const fallback = doc.querySelector("noscript");
  assert.ok(fallback, `${path}: fallback must be a real HTML element, not a comment`);
  assert.ok(fallback.querySelector("h1"), `${path}: missing visible fallback heading`);
  for (const target of allPaths) assert.ok(fallback.querySelector(`a[href="${target}"]`), `${path}: missing static link to ${target}`);
  const guide = NONBRAND_GUIDES[path];
  if (guide) {
    assert.equal(fallback.querySelector("#guides-title")?.textContent, guide.heading);
    for (const [title, copy] of guide.items) {
      assert.ok(fallback.textContent.includes(title) && fallback.textContent.includes(copy), `${path}: guide content missing`);
    }
    assert.ok(fallback.querySelector(`a[href="${guide.link}"]`), `${path}: missing guide link`);
  }
}
for (const [path, content] of Object.entries({
  "/actualites": "Le journal de GaspardNZ",
  "/style-du-mois": "Choisir une silhouette selon la saison",
  "/partenaires": "Collaboration événementielle",
  "/videos": "Looks_demi-saison_ou_demi-_Dakar_arefgg.mp4",
})) {
  const html = readFileSync(`dist${path}/index.html`, "utf8");
  assert.ok(html.includes(content), `${path}: missing existing content`);
}
console.log("Internal static navigation (12×12) and secondary route content verified");

// An unpublish action must not be bypassed by static editorial details.
for (const path of ["/actualites", "/style-du-mois", "/partenaires"]) {
  const html = readFileSync(`dist${path}/index.html`, "utf8");
  assert.ok(!html.includes("Rencontre avec une légende") && !html.includes("Costume Terracotta"), `${path}: stale editorial data`);
}
