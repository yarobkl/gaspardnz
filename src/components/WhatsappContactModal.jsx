import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { GOLD, CREAM } from "../constants.js";
import { LangCtx } from "../context.jsx";
import { useFocusTrap } from "../hooks/useFocusTrap.js";
import { useEscapeKey } from "../hooks/useEscapeKey.js";
import { normalizeContactName, normalizeContactPhone, submitWhatsappContact } from "../services/whatsappContact.js";
import Portal from "./ui/Portal.jsx";
import { CONTACT_PROJECTS, buildContactMessage } from "../data/contactProjects.js";
import { contactCountries } from "../utils/contactCountries.js";
import { getWhatsappUrl } from "../utils/whatsappUtil.js";
import { Capacitor } from "@capacitor/core";
import "./WhatsappContactModal.css";

const COPY = {
  FR: {
    title: "Envoyer une demande", firstName: "Votre prénom", email: "Votre adresse e-mail", phone: "Votre téléphone",
    country: "Pays / indicatif", project: "Votre projet", chooseProject: "Choisissez votre projet", details: "Précisez votre projet",
    invalidProject: "Choisissez un projet et précisez votre demande si vous sélectionnez « Autre ».",
    phoneHint: "Saisissez votre numéro local. L’indicatif du pays sélectionné sera ajouté automatiquement.",
    intro: "Laissez vos coordonnées pour que Gaspard puisse vous recontacter, puis poursuivez sur WhatsApp.",
    nativeIntro: "Présentez votre projet et laissez vos coordonnées. Gaspard vous recontactera au sujet de votre demande.",
    notice: "En continuant, vous transmettez vos coordonnées et votre projet à GaspardNZ pour être recontacté au sujet de votre projet.",
    privacy: "Confidentialité", continue: "Envoyer ma demande", saving: "Envoi…", successTitle: "Merci pour votre message", success: "Votre demande a bien été reçue. Nous reviendrons vers vous dans les meilleurs délais.", close: "Fermer",
    error: "Vos coordonnées n’ont pas pu être enregistrées. Réessayez : votre saisie est conservée.",
    invalidPhone: "Saisissez un numéro valide, avec l’indicatif du pays hors France.", invalidName: "Saisissez votre prénom (80 caractères maximum).",
    openError: "Vos coordonnées sont enregistrées. Ouvrez WhatsApp avec le lien ci-dessous.", whatsapp: "Ouvrir WhatsApp",
  },
  EN: {
    title: "Send a request", firstName: "First name", email: "Email address", phone: "Phone number",
    country: "Country / calling code", project: "Your project", chooseProject: "Choose your project", details: "Describe your project",
    invalidProject: "Choose a project and describe your request if you select Other.",
    phoneHint: "Enter your local number. The selected country’s calling code will be added automatically.",
    intro: "Leave your contact details so Gaspard can get back to you, then continue on WhatsApp.",
    nativeIntro: "Tell us about your project and leave your contact details. Gaspard will get back to you about your request.",
    notice: "By continuing, you share your contact details and project with GaspardNZ to be contacted about your project.",
    privacy: "Privacy", continue: "Send my request", saving: "Sending…", successTitle: "Thank you for your message", success: "Your request has been received. We will get back to you as soon as possible.", close: "Close",
    error: "We could not save your contact details. Please try again; your entries have been kept.",
    invalidPhone: "Enter a valid number, including the country code outside France.", invalidName: "Enter your first name (up to 80 characters).",
    openError: "Your details were saved. Open WhatsApp using the link below.", whatsapp: "Open WhatsApp",
  },
  ES: {
    title: "Enviar una solicitud", firstName: "Nombre", email: "Correo electrónico", phone: "Teléfono",
    country: "País / prefijo", project: "Su proyecto", chooseProject: "Elija su proyecto", details: "Describa su proyecto",
    invalidProject: "Elija un proyecto y describa su solicitud si selecciona Otro.",
    phoneHint: "Introduzca su número local. Se añadirá automáticamente el prefijo del país seleccionado.",
    intro: "Deja tus datos para que Gaspard pueda contactarte y continúa por WhatsApp.",
    nativeIntro: "Cuéntanos tu proyecto y deja tus datos. Gaspard se pondrá en contacto contigo.",
    notice: "Al continuar, facilitas tus datos de contacto y tu proyecto a GaspardNZ para que te contacte sobre tu proyecto.",
    privacy: "Privacidad", continue: "Enviar solicitud", saving: "Enviando…", successTitle: "Gracias por su mensaje", success: "Hemos recibido su solicitud. Nos pondremos en contacto con usted lo antes posible.", close: "Cerrar",
    error: "No hemos podido guardar tus datos. Inténtalo de nuevo; se conserva lo que has escrito.",
    invalidPhone: "Introduce un número válido con el prefijo del país fuera de Francia.", invalidName: "Introduce tu nombre (máximo 80 caracteres).",
    openError: "Tus datos se han guardado. Abre WhatsApp con el siguiente enlace.", whatsapp: "Abrir WhatsApp",
  },
  ZH: {
    title: "提交咨询", firstName: "您的名字", email: "您的电子邮箱", phone: "您的电话号码",
    country: "国家 / 区号", project: "您的项目", chooseProject: "请选择项目", details: "请说明您的项目",
    invalidProject: "请选择项目；选择其他时请说明您的需求。",
    phoneHint: "请输入本地号码，系统将自动添加所选国家的区号。",
    intro: "留下联系方式，方便 Gaspard 联系您，然后通过 WhatsApp 继续交流。",
    nativeIntro: "请说明您的需求并留下联系方式，Gaspard 会就您的咨询与您联系。",
    notice: "继续即表示您将联系方式和项目提供给 GaspardNZ，以便就您的项目与您联系。",
    privacy: "隐私政策", continue: "提交咨询", saving: "正在发送…", successTitle: "感谢您的留言", success: "我们已收到您的请求，会尽快与您联系。", close: "关闭",
    error: "无法保存您的联系方式。请重试，已保留您填写的内容。",
    invalidPhone: "请输入有效号码；法国以外的号码请加国家区号。", invalidName: "请输入名字（最多80个字符）。",
    openError: "您的联系方式已保存。请通过以下链接打开 WhatsApp。", whatsapp: "打开 WhatsApp",
  },
};

const inputStyle = { width: "100%", boxSizing: "border-box", background: "none", border: "1px solid rgba(184,151,62,.4)", padding: ".85rem 1rem", fontFamily: "'Montserrat',sans-serif", fontSize: 16, color: CREAM, borderRadius: 0 };
const labelStyle = { display: "grid", gap: 8, fontSize: 12, letterSpacing: ".08em" };
const primaryStyle = { display: "block", boxSizing: "border-box", width: "100%", border: `1px solid ${GOLD}`, padding: "1rem", minHeight: 50, background: GOLD, color: "#1c1208", textAlign: "center", textDecoration: "none", fontFamily: "'Montserrat',sans-serif", fontSize: 12, fontWeight: 700, cursor: "pointer" };

export default function WhatsappContactModal({ isOpen, onClose, whatsappNumber, initialProjectType = "", initialProjectDetails = "", native = false }) {
  const { lang } = useContext(LangCtx);
  const copy = COPY[lang] || COPY.FR;
  const [firstName, setFirstName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [country, setCountry] = useState("FR");
  const [projectType, setProjectType] = useState(initialProjectType);
  const [projectDetails, setProjectDetails] = useState(initialProjectDetails);
  useEffect(() => {
    if (!isOpen) return;
    setProjectType(initialProjectType || "");
    setProjectDetails(initialProjectDetails || "");
    setSubmitted(false);
    setError("");
  }, [isOpen, initialProjectType, initialProjectDetails]);
  const [fallbackUrl, setFallbackUrl] = useState("");
  const countries = useMemo(() => contactCountries(lang), [lang]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const busy = useRef(false);
  const errorRef = useRef(null);
  useEffect(()=>{if(native&&error)errorRef.current?.scrollIntoView({block:"nearest",behavior:"auto"});},[error,native]);
  const focusTrapRef = useFocusTrap(isOpen);
  const backdropRef = useRef(null);
  const scrollBodyRef = useRef(null);
  useEffect(() => {
    if (!native || !isOpen) return;
    const viewport = window.visualViewport;
    let frame=0;
    let largestHeight=viewport?.height || window.innerHeight;
    const revealFocusedField=()=>{
      cancelAnimationFrame(frame);
      frame=requestAnimationFrame(()=>{
        const body=scrollBodyRef.current,field=document.activeElement;
        if(!body||!body.contains(field)||!field?.matches("input,textarea,select"))return;
        const bounds=body.getBoundingClientRect(),r=field.getBoundingClientRect();
        if(r.bottom>bounds.bottom-12) body.scrollTop+=r.bottom-bounds.bottom+12;
        else if(r.top<bounds.top+12) body.scrollTop-=bounds.top+12-r.top;
      });
    };
    const update = () => {
      const el = backdropRef.current;
      if (!el) return;
      const height=viewport?.height || window.innerHeight;
      largestHeight=Math.max(largestHeight,height);
      el.style.setProperty("--gnz-contact-vh", `${height}px`);
      el.style.setProperty("--gnz-contact-safe-bottom",largestHeight-height>120?"0px":"env(safe-area-inset-bottom, 0px)");
      el.style.setProperty("--gnz-contact-top", `${viewport?.offsetTop || 0}px`);
      revealFocusedField();
    };
    update();
    viewport?.addEventListener("resize", update);
    viewport?.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    backdropRef.current?.addEventListener("focusin",revealFocusedField);
    const backdrop=backdropRef.current;
    return () => { cancelAnimationFrame(frame);backdrop?.removeEventListener("focusin",revealFocusedField);viewport?.removeEventListener("resize", update); viewport?.removeEventListener("scroll", update); window.removeEventListener("resize", update); };
  }, [isOpen, native]);
  const close = () => { if (!busy.current) { setFallbackUrl(""); onClose(); } };
  useEscapeKey(isOpen, close);

  const submit = async (event) => {
    event.preventDefault();
    if (busy.current) return;
    if (!normalizeContactName(firstName) || normalizeContactName(firstName).length > 80) { setError(copy.invalidName); return; }
    if (native && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setError("Saisissez une adresse e-mail valide."); return; }
    if (!normalizeContactPhone(phone, country)) { setError(copy.invalidPhone); return; }
    if (!projectType || (projectType === "other" && !projectDetails.trim())) { setError(copy.invalidProject); return; }
    busy.current = true;
    setSaving(true);
    setError("");
    setFallbackUrl("");
    try {
      await submitWhatsappContact({ firstName, email: native ? email : "", phone, country, projectType, projectDetails, lang });
      if (native) { setSubmitted(true); return; }
      const message = buildContactMessage({ firstName: normalizeContactName(firstName), projectType, projectDetails: normalizeContactName(projectDetails), lang, source: Capacitor.getPlatform() === "ios" ? "app" : "site" });
      const url = getWhatsappUrl(whatsappNumber, message);
      try {
        if (!url || !window.open(url, "_self")) {
          setFallbackUrl(url);
          setError(copy.openError);
        }
      } catch {
        setFallbackUrl(url);
        setError(copy.openError);
      }
    } catch {
      setError(copy.error);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };

  if (!isOpen) return null;
  return (
    <Portal>
      <div ref={backdropRef} className={`gnz-contact-backdrop${native ? " gnz-contact-native-backdrop" : ""}`} onClick={close} style={{ position: "fixed", inset: 0, zIndex: 750, background: "rgba(0,0,0,.92)", display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "3.5rem 1rem 1rem", overflowY: "auto" }}>
        <div className={`gnz-contact-dialog${native ? " gnz-contact-native" : ""}`} ref={focusTrapRef} role="dialog" aria-modal="true" aria-labelledby="whatsapp-contact-title" aria-busy={saving} onClick={e => e.stopPropagation()} style={{ width: "100%", maxWidth: 480, background: "#0a0602", color: CREAM, borderTop: `2px solid ${GOLD}`, padding: "1.8rem", boxSizing: "border-box", fontFamily: "'Montserrat',sans-serif" }}>
          <div className="gnz-contact-header" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
            <div>
              <h2 id="whatsapp-contact-title" style={{ fontFamily: "'Bebas Neue',sans-serif", fontSize: 28, fontWeight: 400, margin: ".5rem 0 1.5rem" }}>{copy.title}</h2>
            </div>
            <button type="button" aria-label={copy.close} disabled={saving} onClick={close} style={{ color: CREAM, background: "none", border: 0, fontSize: 24, minWidth: 44, minHeight: 44, cursor: "pointer" }}>×</button>
          </div>
            {submitted ? <div role="status" style={{ display: "grid", gap: "1rem", padding: "1rem 0 1.5rem" }}><h3 style={{ fontFamily: "'Bebas Neue',sans-serif", fontSize: 28, fontWeight: 400, margin: 0 }}>{copy.successTitle}</h3><p style={{ fontSize: 14, lineHeight: 1.7, margin: 0 }}>{copy.success}</p><button type="button" onClick={onClose} style={primaryStyle}>{copy.close}</button></div> : <form className="gnz-contact-form" onSubmit={submit} style={{ display: "grid", gap: "1.2rem" }}><div ref={scrollBodyRef} className="gnz-contact-form-body">
              <p style={{ fontSize: 13, lineHeight: 1.7, margin: 0 }}>{native ? copy.nativeIntro : copy.intro}</p>
              <label style={labelStyle} htmlFor="whatsapp-first-name">{copy.firstName}
                <input id="whatsapp-first-name" name="given-name" autoComplete="given-name" required maxLength={80} value={firstName} onChange={e => setFirstName(e.target.value)} disabled={saving} style={inputStyle} />
              </label>
              {native && <label style={labelStyle} htmlFor="whatsapp-email">{copy.email}
                <input id="whatsapp-email" name="email" type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} disabled={saving} style={inputStyle} />
              </label>}
              <div style={{ display: "grid", gap: 8 }}>
                <label htmlFor="whatsapp-phone" style={{ fontSize: 12, letterSpacing: ".08em" }}>{copy.phone}</label>
                <div style={{ display: "flex", width: "100%" }}>
                  <select id="whatsapp-country" name="country" aria-label={copy.country} autoComplete="country" required value={country} onChange={e => setCountry(e.target.value)} disabled={saving} style={{ ...inputStyle, width: "45%", maxWidth: 165, flex: "0 0 45%", background: "#0a0602", padding: ".85rem .4rem", fontSize: 13, cursor: "pointer" }}>
                    {countries.map(item => <option key={item.code} value={item.code}>{item.name} ({item.callingCode})</option>)}
                  </select>
                  <input id="whatsapp-phone" name="tel-national" type="tel" inputMode="tel" autoComplete="tel-national" required maxLength={30} value={phone} onChange={e => setPhone(e.target.value)} disabled={saving} aria-describedby="whatsapp-phone-hint" style={{ ...inputStyle, minWidth: 0, flex: 1, borderLeft: 0 }} />
                </div>
              </div>
              <p id="whatsapp-phone-hint" style={{ fontSize: 11, lineHeight: 1.6, margin: "-.6rem 0 0", color: "rgba(245,240,232,.75)" }}>{copy.phoneHint}</p>
              <label style={labelStyle} htmlFor="whatsapp-project">{copy.project}
                <select id="whatsapp-project" name="project" required value={projectType} onChange={e => {setProjectType(e.target.value);setProjectDetails(initialProjectDetails||"");}} disabled={saving} style={{ ...inputStyle, background: "#0a0602" }}>
                  <option value="" disabled>{copy.chooseProject}</option>
                  {CONTACT_PROJECTS.map(project => <option key={project.id} value={project.id}>{project[lang] || project.FR}</option>)}
                </select>
              </label>
              {(projectType === "other" || projectDetails.trim()) && <label style={labelStyle} htmlFor="whatsapp-project-details">{copy.details}
                <textarea id="whatsapp-project-details" name="project-details" required={projectType === "other"} maxLength={300} rows={3} value={projectDetails} onChange={e => setProjectDetails(e.target.value)} disabled={saving} style={{ ...inputStyle, resize: "vertical" }} />
              </label>}
              <p style={{ fontSize: 11, lineHeight: 1.7, margin: 0, color: "rgba(245,240,232,.75)" }}>{copy.notice} <a href="/confidentialite.html" target="_blank" rel="noopener noreferrer" style={{ color: GOLD }}>{copy.privacy}</a></p>
              {error && <p ref={errorRef} role="alert" style={{ margin: 0, color: "#ffb7ab", fontSize: 13, lineHeight: 1.6 }}>{error}</p>}
              {fallbackUrl && <a href={fallbackUrl} style={primaryStyle}>{copy.whatsapp}</a>}
              </div><div className="gnz-contact-form-footer"><button type="submit" disabled={saving} style={{ ...primaryStyle, opacity: saving ? .65 : 1 }}>{saving ? copy.saving : copy.continue}</button></div>
            </form>}
        </div>
      </div>
    </Portal>
  );
}
