import { useContext, useMemo, useState, useRef } from "react";
import { motion, useInView } from "framer-motion";
import { GOLD, CREAM } from "../../constants.js";
import { LangCtx, useTr } from "../../context.jsx";
import { PARTNERS_DATA } from "../../data/partners.js";
import { usePublicCollection } from "../../hooks/usePublicCollection.js";
import PartnersContactModal from "../PartnersContactModal.jsx";
import PartnerApplicationModal from "../PartnerApplicationModal.jsx";

const SHOW_PARTNER_DISCOUNT_BADGE = false;

// Monogramme pour une catégorie "à venir" (pas encore de vrai partenaire) :
// un sigle plutôt qu'un "?", moins anxiogène et lisible d'un coup d'œil.
// Un mot déjà écrit en sigle (ex. "DJ") est repris tel quel plutôt que
// réduit à sa première lettre.
const categoryInitials = (label = "") => {
  const words = label.split(/[\s/&]+/).filter((w) => /[A-Za-zÀ-ÿ]/.test(w));
  if (!words.length) return "—";
  // Une parenthèse autour d'un sigle déjà écrit (ex. "(MC)") ne doit pas
  // l'empêcher d'être reconnu comme tel — seules les lettres comptent ici.
  const bareWords = words.map((w) => w.replace(/[^A-Za-zÀ-ÿ]/g, ""));
  const acronymIndex = bareWords.findIndex((w) => w.length > 0 && w.length <= 3 && w === w.toUpperCase());
  if (acronymIndex !== -1) return bareWords[acronymIndex];
  return words.slice(0, 2).map((w) => w[0]).join("").toUpperCase();
};

const mapRemotePartner = (partner) => ({
  id: partner.slug || partner.id,
  name: partner.name,
  category: partner.category,
  description: partner.description,
  logo: partner.logo_url,
  website: partner.website_url,
  email: partner.email,
  phone: partner.phone,
  address: partner.address,
  commission: partner.commission_percent,
  clientDiscount: partner.client_discount_percent,
  featured: partner.featured,
  placeholder: Boolean(partner.metadata?.placeholder),
  status: partner.status,
  ...(partner.metadata?.translations || {}),
});

const COMPACT_COPY = {
  FR: { all: "Voir tous nos partenaires", trust: "Un réseau sélectionné pour accompagner vos événements." },
  EN: { all: "View all partners", trust: "A selected network to support your events." },
  ES: { all: "Ver todos los socios", trust: "Una red seleccionada para acompañar tus eventos." },
  ZH: { all: "查看全部合作伙伴", trust: "精选合作网络，为你的重要活动提供支持。" },
};

// Une catégorie encore sans partenaire devient un appel aux professionnels
// de ce métier, avec son propre formulaire de candidature.
const RECRUIT_COPY = {
  FR: { title: "Nous recherchons un partenaire", desc: "Vous exercez ce métier ? Rejoignez le réseau de GaspardNZ.", btn: "Devenir partenaire" },
  EN: { title: "We are looking for a partner", desc: "Is this your profession? Join the GaspardNZ network.", btn: "Become a partner" },
  ES: { title: "Buscamos un socio", desc: "¿Te dedicas a esto? Únete a la red de GaspardNZ.", btn: "Ser socio" },
  ZH: { title: "我们正在寻找合作伙伴", desc: "您从事这一行业吗？欢迎加入 GaspardNZ 合作网络。", btn: "成为合作伙伴" },
};

const PartnersSection = ({ refEl, compact = false, onShowAll, publishedOnly = false }) => {
  const t = useTr();
  const { lang } = useContext(LangCtx);
  const ref = refEl || useRef(null);
  const inView = useInView(ref, { once: true, margin: "-6% 0px" });
  const [selectedPartner, setSelectedPartner] = useState(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [applicationTrade, setApplicationTrade] = useState(null);
  const recruitCopy = RECRUIT_COPY[lang] || RECRUIT_COPY.FR;
  const { rows, source } = usePublicCollection("partners", { fallback: publishedOnly ? [] : PARTNERS_DATA });
  const partners = useMemo(() => source === "supabase" ? rows.map(mapRemotePartner) : rows, [rows, source]);
  const compactCopy = COMPACT_COPY[lang] || COMPACT_COPY.FR;

  const displayPartners = useMemo(() => {
    if (!compact) return partners;
    const real = partners.filter((partner) => !partner.placeholder && partner.status !== "inactive");
    const sourceList = real.length ? real : partners;
    return [...sourceList]
      .sort((a, b) => Number(Boolean(b.featured)) - Number(Boolean(a.featured)))
      .slice(0, 4);
  }, [compact, partners]);

  const handleContactClick = (partner) => {
    setSelectedPartner(partner);
    setModalOpen(true);
  };

  const getPartnerText = (partner, key, fallback) => {
    if (lang === "EN" && partner[`${key}En`]) return partner[`${key}En`];
    if (lang === "ES" && partner[`${key}Es`]) return partner[`${key}Es`];
    if (lang === "ZH" && partner[`${key}Zh`]) return partner[`${key}Zh`];
    return partner[key] || fallback;
  };

  return (
    <>
      <section ref={ref} style={{ background: "#0a0602", padding: compact ? "3.2rem 0 3.6rem" : "5rem 0 6rem", color: CREAM }}>
        <div style={{ maxWidth: "1200px", margin: "0 auto", padding: "0 1.4rem" }}>
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={inView ? { opacity: 1, y: 0 } : { opacity: 0, y: 20 }}
            transition={{ duration: 0.7 }}
            style={{ marginBottom: compact ? "1.8rem" : "3.5rem" }}>
            <p style={{ fontFamily: "'Montserrat', sans-serif", fontSize: "10px", letterSpacing: "0.42em", color: GOLD, textTransform: "uppercase", margin: "0 0 0.8rem 0" }}>
              {t("partners_surtitle") || "Partenaires"}
            </p>
            <h2 style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "clamp(40px, 13vw, 72px)", color: CREAM, margin: "0 0 1.2rem 0", letterSpacing: "0.04em" }}>
              {t("partners_title") || "Nos Partenaires"}
            </h2>
            <p style={{ fontFamily: "'Cormorant Garamond', serif", fontSize: "clamp(16px, 4vw, 20px)", fontStyle: "italic", color: "rgba(245,240,232,0.8)", margin: 0, letterSpacing: "0.02em" }}>
              {compact ? compactCopy.trust : (t("partners_subtitle") || "Les meilleurs professionnels pour votre événement")}
            </p>
          </motion.div>

          <div style={{ display: "grid", gridTemplateColumns: compact ? "repeat(2,minmax(0,1fr))" : "repeat(auto-fit, minmax(280px, 1fr))", gap: compact ? ".75rem" : "2rem", marginBottom: "1rem" }}>
            {displayPartners.map((partner, idx) => (
              <motion.div
                key={partner.id}
                initial={{ opacity: 0, y: 30 }}
                animate={inView ? { opacity: 1, y: 0 } : { opacity: 0, y: 30 }}
                transition={{ duration: 0.6, delay: idx * 0.05 }}
                whileHover={{ y: compact ? 0 : -5 }}
                style={{ background: "rgba(184,151,62,0.03)", border: `1px solid ${GOLD}33`, borderRadius: "8px", padding: compact ? ".9rem" : "1.8rem", position: "relative", overflow: "hidden" }}>
                {SHOW_PARTNER_DISCOUNT_BADGE && !partner.placeholder && partner.clientDiscount && (
                  <div style={{ position: "absolute", top: "1rem", right: "1rem", background: GOLD, color: "#0a0602", padding: "0.6rem 1.2rem", borderRadius: "20px", fontFamily: "'Montserrat', sans-serif", fontSize: "13px", fontWeight: "600", letterSpacing: "0.05em" }}>
                    -{partner.clientDiscount}%
                  </div>
                )}

                {partner.logo && !partner.placeholder ? (
                  <div style={{ height: compact ? "62px" : "120px", display: "flex", alignItems: "center", justifyContent: "center", marginBottom: compact ? ".8rem" : "1.5rem", borderBottom: `1px solid ${GOLD}22` }}>
                    <img src={partner.logo} alt={partner.name} loading="lazy" decoding="async" style={{ maxHeight: "100%", maxWidth: "100%", objectFit: "contain" }} />
                  </div>
                ) : (
                  <div style={{ height: compact ? "58px" : "100px", display: "flex", alignItems: "center", justifyContent: "center", marginBottom: compact ? ".8rem" : "1.5rem", background: "rgba(184,151,62,0.1)", borderRadius: "4px", color: GOLD, fontFamily: "'Montserrat', sans-serif", fontSize: compact ? "18px" : "24px", letterSpacing: partner.placeholder ? "0.08em" : 0, opacity: partner.placeholder ? 0.6 : 1 }}>
                    {partner.placeholder ? categoryInitials(getPartnerText(partner, "category", "")) : "GNZ"}
                  </div>
                )}

                <p style={{ fontFamily: "'Montserrat', sans-serif", fontSize: compact ? "8px" : "10px", letterSpacing: "0.1em", color: GOLD, textTransform: "uppercase", margin: "0 0 0.5rem 0" }}>
                  {getPartnerText(partner, "category", "Catégorie")}
                </p>
                <h3 style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: compact ? "clamp(17px,5vw,22px)" : "clamp(20px, 5vw, 28px)", color: CREAM, margin: compact ? 0 : "0 0 0.8rem 0", letterSpacing: "0.04em" }}>
                  {partner.placeholder ? recruitCopy.title : getPartnerText(partner, "name", "Nom")}
                </h3>

                {!compact && (
                  <>
                    <p style={{ fontFamily: "'Cormorant Garamond', serif", fontSize: "14px", color: "rgba(245,240,232,0.75)", lineHeight: 1.6, margin: "0 0 1.5rem 0", minHeight: "50px" }}>
                      {partner.placeholder ? recruitCopy.desc : getPartnerText(partner, "description", "Description")}
                    </p>

                    {!partner.placeholder && partner.status !== "coming_soon" && partner.status !== "inactive" ? (
                      <motion.button
                        onClick={() => handleContactClick(partner)}
                        whileHover={{ background: `${GOLD}22` }}
                        whileTap={{ scale: 0.98 }}
                        style={{ width: "100%", padding: "0.8rem 1.2rem", background: `rgba(184,151,62,0.1)`, border: `1px solid ${GOLD}`, color: CREAM, fontFamily: "'Montserrat', sans-serif", fontSize: "11px", letterSpacing: "0.1em", textTransform: "uppercase", cursor: "pointer", borderRadius: "4px", transition: "all 0.3s ease" }}>
                        {t("partners_contact_btn") || "Prendre Contact"}
                      </motion.button>
                    ) : partner.placeholder ? (
                      <motion.button
                        type="button"
                        onClick={() => setApplicationTrade(getPartnerText(partner, "category", ""))}
                        whileHover={{ background: `${GOLD}22` }}
                        whileTap={{ scale: 0.98 }}
                        style={{ width: "100%", padding: "0.8rem 1.2rem", background: "rgba(184,151,62,0)", border: `1px dashed ${GOLD}`, color: GOLD, fontFamily: "'Montserrat', sans-serif", fontSize: "11px", letterSpacing: "0.1em", textTransform: "uppercase", cursor: "pointer", borderRadius: "4px" }}>
                        {recruitCopy.btn}
                      </motion.button>
                    ) : (
                      <button disabled style={{ width: "100%", padding: "0.8rem 1.2rem", background: "rgba(184,151,62,0.05)", border: `1px solid ${GOLD}33`, color: "rgba(245,240,232,0.7)", fontFamily: "'Montserrat', sans-serif", fontSize: "11px", letterSpacing: "0.1em", textTransform: "uppercase", textAlign: "center", borderRadius: "4px", cursor: "not-allowed" }}>
                        {t("partners_coming_soon") || "À venir"}
                      </button>
                    )}

                    {partner.website && !partner.placeholder && (
                      <a href={partner.website} target="_blank" rel="noopener noreferrer" style={{ display: "inline-block", marginTop: "1rem", fontFamily: "'Montserrat', sans-serif", fontSize: "10px", color: GOLD, textDecoration: "none", letterSpacing: "0.05em", borderBottom: `1px solid ${GOLD}` }}>
                        {t("partners_visit_site") || "Visiter le site →"}
                      </a>
                    )}
                  </>
                )}
              </motion.div>
            ))}
          </div>

          {compact ? (
            <button
              type="button"
              onClick={onShowAll}
              style={{ width: "100%", minHeight: 48, marginTop: ".9rem", border: `1px solid ${GOLD}66`, background: "rgba(184,151,62,.07)", color: GOLD, fontFamily: "'Montserrat',sans-serif", fontSize: 9, fontWeight: 600, letterSpacing: ".18em", textTransform: "uppercase", cursor: "pointer", touchAction: "manipulation" }}>
              {compactCopy.all}
            </button>
          ) : (
            <motion.div initial={{ opacity: 0 }} animate={inView ? { opacity: 1 } : { opacity: 0 }} transition={{ duration: 0.7, delay: 0.3 }} style={{ background: `rgba(184,151,62,0.08)`, border: `1px solid ${GOLD}33`, padding: "1.5rem 1.8rem", borderRadius: "8px", marginTop: "2.5rem" }}>
              <p style={{ fontFamily: "'Montserrat', sans-serif", fontSize: "12px", color: CREAM, margin: 0, letterSpacing: "0.05em", lineHeight: 1.6 }}>
                <span style={{ color: GOLD, fontWeight: "600" }}>{t("partners_info_title") || "Avantage Partenaires"} :</span>{" "}
                {t("partners_commission_info") || "Bénéficiez de 5% de réduction avec nos partenaires sélectionnés"}
              </p>
            </motion.div>
          )}
        </div>
      </section>

      {!compact && <PartnersContactModal isOpen={modalOpen} onClose={() => setModalOpen(false)} partner={selectedPartner || {}} />}
      {!compact && <PartnerApplicationModal isOpen={applicationTrade !== null} onClose={() => setApplicationTrade(null)} trade={applicationTrade || ""} />}
    </>
  );
};

export default PartnersSection;
