import { useContext } from "react";
import { LangCtx } from "../context.jsx";
import { usePublicCollection } from "../hooks/usePublicCollection.js";
import "./EditorialLooks.css";

const SLUG = "nouveau-catalogue-gaspardnz-l-allure-autrement";
const KNOWN_PHOTOS = [
  { file: "ensemble-carreaux-bleu.webp", width: 750, height: 1337 },
  { file: "duo-bleu-gris.webp", width: 750, height: 745 },
  { file: "duo-marine-sable.webp", width: 750, height: 741 },
  { file: "beige-carreaux-camel.webp", width: 1345, height: 1681 },
];
const safePhoto = s => typeof s === "string" && /^https:\/\//i.test(s);
const COPY = {
  FR: { label: "Les nouveaux looks · GaspardNZ Paris", title: "L’allure, autrement.", text: "Des lignes structurées, des boutons dorés et des contrastes maîtrisés. Quatre regards sur le style GaspardNZ.", photos: ["Bleu à carreaux", "Bleu & gris", "Marine & sable", "Beige & camel"], alt: ["Deux poses en ensemble bleu à carreaux avec chemise bleu clair et boutons dorés", "Deux ensembles bleu intense et gris clair à boutons dorés", "Deux ensembles bleu marine et sable à boutons dorés", "Veste beige à carreaux avec empiècements camel, pantalon écru et cravate brune"], cta: "Découvrir les looks" },
  EN: { label: "New looks · GaspardNZ Paris", title: "A different kind of elegance.", text: "Structured lines, gold-tone buttons and considered contrasts. Four views of the GaspardNZ style.", photos: ["Blue checks", "Blue & grey", "Navy & sand", "Beige & camel"], alt: ["Two poses in a checked blue outfit with a light blue shirt and gold-tone buttons", "Deep blue and light grey outfits with gold-tone buttons", "Navy and sand outfits with gold-tone buttons", "Beige checked jacket with camel accents, cream trousers and brown tie"], cta: "Explore the looks" },
  ES: { label: "Nuevos looks · GaspardNZ París", title: "Otra forma de vestir.", text: "Líneas estructuradas, botones dorados y contrastes cuidados. Cuatro perspectivas del estilo GaspardNZ.", photos: ["Azul a cuadros", "Azul y gris", "Marino y arena", "Beis y camel"], alt: ["Dos poses con un conjunto azul a cuadros, camisa celeste y botones dorados", "Conjuntos azul intenso y gris claro con botones dorados", "Conjuntos azul marino y arena con botones dorados", "Chaqueta beis a cuadros con detalles camel, pantalón crudo y corbata marrón"], cta: "Descubrir los looks" },
  ZH: { label: "全新造型 · GaspardNZ 巴黎", title: "别具一格的优雅。", text: "利落的线条、金色纽扣与精心搭配的对比色。探索 GaspardNZ 的四个风格视角。", photos: ["蓝色格纹", "蓝色与灰色", "海军蓝与沙色", "米色与驼色"], alt: ["蓝色格纹套装搭配浅蓝衬衫和金色纽扣的两个造型", "深蓝与浅灰套装，搭配金色纽扣", "海军蓝与沙色套装，搭配金色纽扣", "米色格纹外套配驼色细节、米白长裤和棕色领带"], cta: "探索造型" },
};

export default function EditorialLooks({ onExplore }) {
  const { lang } = useContext(LangCtx);
  const copy = COPY[lang] || COPY.FR;
  const { rows } = usePublicCollection("news_posts", {
    fallback: [],
    filters:[{type:"eq",column:"locale",value:"FR"},{type:"eq",column:"slug",value:SLUG}],
    orderBy:"published_at", ascending:false,
  });
  const item = rows?.[0];
  const photos = (Array.isArray(item?.gallery) && item.gallery.length ? item.gallery : item?.cover_url ? [item.cover_url] : []).filter(safePhoto);
  if (!photos.length) return null;
  const knownPhotos = photos.length === 4 && photos.every((url,i)=> url.endsWith(KNOWN_PHOTOS[i].file));
  const editorialText = knownPhotos ? copy.text : item.excerpt || item.title;

  return (
    <section className="gnz-editorial" id="gnz-editorial-looks" aria-labelledby="gnz-editorial-title">
      <div className="gnz-editorial__inner">
        <div className="gnz-editorial__intro">
          <p className="gnz-editorial__eyebrow">{copy.label}</p>
          <h2 id="gnz-editorial-title">{copy.title}</h2>
          <p className="gnz-editorial__text">{editorialText}</p>
        </div>
        <div className="gnz-editorial__grid">
          {photos.map((src,i) => {
            const knownIndex=KNOWN_PHOTOS.findIndex(photo=>src.endsWith(photo.file));
            const photo=KNOWN_PHOTOS[knownIndex];
            const caption=photo?copy.photos[knownIndex]:`${item.title} · ${i+1}`;
            return (
            <figure className={i === 0 ? "gnz-editorial__figure gnz-editorial__lead" : "gnz-editorial__figure"} key={src}>
              <img src={src} width={photo?.width} height={photo?.height} loading="lazy" decoding="async" alt={photo?copy.alt[knownIndex]:caption} />
              <figcaption><span className="gnz-editorial__index">{String(i + 1).padStart(2, "0")}</span>{caption}</figcaption>
            </figure>
          );})}
        </div>
        <div className="gnz-editorial__action"><button type="button" onClick={onExplore}>{copy.cta}<span aria-hidden="true"> ↗</span></button></div>
      </div>
    </section>
  );
}
