import AdminMobileCards, { focusAdminRecord, useAdminCompact } from "./AdminMobileCards.jsx";
import BookingMailStatus from "./BookingMailStatus.jsx";
import { recordOriginLabel } from "../../../shared/request-origin.js";
import { useEffect, useMemo, useState } from "react";
import { addLeadNote, listLeads, updateLead } from "../../services/adminData.js";
import { hasPermission } from "../../services/adminAuth.js";
import { requestTypeLabel } from "../../utils/requestTypes.js";
import { analyzeLeadWithGemini } from "../../services/adminGemini.js";
import "../../styles/admin-v2.css";

const STATUS = [
  ["new", "Nouveau"], ["contacted", "Contacté"], ["qualified", "Qualifié"], ["appointment", "RDV"], ["client", "Client"], ["lost", "Perdu"], ["archived", "Archivé"],
];
const fmtDate = (value) => value ? new Date(value).toLocaleString("fr-FR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";
const fmtDateInput = (value) => value ? new Date(value).toISOString().slice(0, 16) : "";
const statusLabel = (value) => STATUS.find(([key]) => key === value)?.[1] || value || "Nouveau";
const identityFields = (lead) => [lead?.full_name, lead?.phone, lead?.email].filter((value) => String(value || "").trim()).length;
const normalizeTags = (value) => String(value || "").split(",").map((tag) => tag.trim().toLowerCase()).filter(Boolean).filter((tag, index, all) => all.indexOf(tag) === index);

// Détail d'une candidature « Devenir partenaire » (enregistré dans metadata).
const APPLICATION_FIELDS = [["trade", "Métier"], ["company", "Entreprise"], ["city", "Ville"], ["portfolio", "Instagram / site"]];
const ApplicationDetails = ({ metadata }) => (
  <div className="gnz-field" style={{ display: "grid", gap: 6 }}>
    <span>Candidature partenaire</span>
    {APPLICATION_FIELDS.map(([key, label]) => (
      <div key={key} style={{ fontSize: 14 }}><strong>{label} :</strong> {metadata?.[key] || "—"}</div>
    ))}
  </div>
);

const AdminCRM = ({ user }) => {
  // Écriture sur `leads` et `crm_notes` réservée à admin+ par RLS
  // (rbac_restrictive_policies) : en dessous, la fiche reste consultable.
  const compact = useAdminCompact();
  const canEdit = hasPermission("admin", user?.role || user?.permission);
  const [leads, setLeads] = useState([]);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("active");
  const [selected, setSelected] = useState(null);
  const [note, setNote] = useState("");
  const [noteSaving, setNoteSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [geminiLoading, setGeminiLoading] = useState(false);
  const [geminiAnalysis, setGeminiAnalysis] = useState("");

  const load = async () => {
    setLoading(true);
    try { setLeads(await listLeads({ status, search, limit: 200 })); setError(""); }
    catch (e) { setError(e?.message || "Impossible de charger le CRM."); }
    finally { setLoading(false); }
  };
  useEffect(() => { const t = setTimeout(load, 180); return () => clearTimeout(t); }, [status, search]);

  const stats = useMemo(() => ({ ...Object.fromEntries(STATUS.map(([key]) => [key, leads.filter((l) => l.status === key).length])), marketing: leads.filter((l) => l.marketing_consent).length }), [leads]);

  const patch = async (id, values) => {
    try {
      const updated = await updateLead(id, values);
      setLeads((rows) => rows.map((row) => row.id === id ? { ...row, ...updated } : row).filter((row) => status === "all" || (status === "active" ? row.status !== "archived" : row.status === status)));
      if (selected?.id === id) setSelected((current) => ({ ...current, ...updated }));
      setToast("Modification enregistrée en temps réel.");
      setTimeout(() => setToast(""), 2200);
    } catch (e) { setError(e?.message || "Modification impossible."); }
  };

  // Verrou pendant l'envoi : un double-clic créait deux fois la même note.
  const addNote = async () => {
    if (!selected || !note.trim() || noteSaving) return;
    setNoteSaving(true);
    try { await addLeadNote(selected.id, note.trim()); setNote(""); setToast("Note ajoutée au dossier."); setTimeout(() => setToast(""), 2200); }
    catch (e) { setError(e?.message || "Impossible d'ajouter la note."); }
    finally { setNoteSaving(false); }
  };

  const selectLead = (lead) => { setSelected(lead); setGeminiAnalysis(""); setError(""); };

  const analyzeWithGemini = async () => {
    if (!selected || geminiLoading) return;
    setGeminiLoading(true); setGeminiAnalysis("");
    try { const result = await analyzeLeadWithGemini(selected); setGeminiAnalysis(result.analysis); }
    catch (e) { setError(e?.message || "Analyse Gemini impossible."); }
    finally { setGeminiLoading(false); }
  };

  const exportCsv = () => {
    const esc = (v) => `"${String(v ?? "").replaceAll('"', '""')}"`;
    const rows = [["Nom","Email","Téléphone","Besoin","Source","Canal","Statut","Emailing autorisé","Tags","Dernier contact","Prochaine relance","Valeur estimée","Créé le"], ...leads.map((l) => [l.full_name,l.email,l.phone,l.request_type,l.source,l.channel,l.status,l.marketing_consent ? "Oui" : "Non",(l.tags || []).join(", "),l.last_contacted_at,l.next_follow_up_at,l.estimated_value,l.created_at])];
    const blob = new Blob(["\uFEFF" + rows.map((r) => r.map(esc).join(";")).join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = `gaspardnz-crm-${new Date().toISOString().slice(0,10)}.csv`; a.click(); URL.revokeObjectURL(url);
  };

  const closeMobile = () => {
    const id = selected?.id;
    setSelected(null);
    requestAnimationFrame(() => focusAdminRecord(id));
  };

  return (
    <div>
      <div className="gnz-page-heading"><div><h1>CRM</h1><p>Chaque demande réelle du site devient un prospect exploitable ici.</p></div><div className="gnz-page-actions"><button className="gnz-secondary-button" onClick={exportCsv}>Exporter CSV</button><button className="gnz-secondary-button" onClick={load}>Actualiser</button></div></div>
      {error && <div className="gnz-alert gnz-alert-error">{error}</div>}

      <div className="gnz-kpi-grid" style={{ marginBottom: 12 }}>
        <article className="gnz-kpi-card"><span className="gnz-kpi-label">Prospects affichés</span><div className="gnz-kpi-value">{leads.length}</div><div className="gnz-kpi-sub">Données réelles selon le filtre</div></article>
        <article className="gnz-kpi-card"><span className="gnz-kpi-label">Nouveaux</span><div className="gnz-kpi-value">{stats.new || 0}</div><div className="gnz-kpi-sub">À traiter</div></article>
        <article className="gnz-kpi-card"><span className="gnz-kpi-label">RDV</span><div className="gnz-kpi-value">{stats.appointment || 0}</div><div className="gnz-kpi-sub">Prospects au stade rendez-vous</div></article>
        <article className="gnz-kpi-card"><span className="gnz-kpi-label">Clients</span><div className="gnz-kpi-value">{stats.client || 0}</div><div className="gnz-kpi-sub">Prospects transformés</div></article>
        <article className="gnz-kpi-card"><span className="gnz-kpi-label">Emailing autorisé</span><div className="gnz-kpi-value">{stats.marketing || 0}</div><div className="gnz-kpi-sub">Contacts opt-in dans la vue</div></article>
      </div>

      <div className="gnz-toolbar"><input className="gnz-input" placeholder="Rechercher nom, email, téléphone…" value={search} onChange={(e) => setSearch(e.target.value)} /><select className="gnz-select" value={status} onChange={(e) => setStatus(e.target.value)}><option value="active">Hors archives</option><option value="all">Tous les statuts</option>{STATUS.map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></div>

      <div className="gnz-split">
        {compact ? (!selected && <AdminMobileCards label="Liste du CRM" loading={loading} empty={error ? "Données indisponibles pour le moment." : "Aucun prospect ne correspond à ce filtre."} entries={leads.map((lead) => ({ id:lead.id, title:lead.full_name || "Identité à compléter", caption:requestTypeLabel(lead.request_type, lead.metadata), status:statusLabel(lead.status), statusClass:lead.status, fields:[["Source",recordOriginLabel(lead) || lead.source || lead.channel || "Non précisée"],["Téléphone",lead.phone],["E-mail",lead.email],["Créé",fmtDate(lead.created_at)]], onOpen:() => { selectLead(lead); requestAnimationFrame(() => document.getElementById("gnz-mobile-crm-editor-title")?.focus()); } }))} />) : <article className="gnz-card">
          <div className="gnz-table-wrap gnz-table-wrap--capped"><table className="gnz-table"><thead><tr><th>Prospect</th><th>Besoin</th><th>Source</th><th>Statut</th><th>Valeur</th><th>Créé</th></tr></thead><tbody>
            {loading ? <tr><td colSpan="6"><div className="gnz-empty-state">Chargement…</div></td></tr> : leads.length ? leads.map((lead) => <tr key={lead.id} onClick={() => selectLead(lead)} style={{ cursor: "pointer" }}><td><strong>{lead.full_name || "Identité à compléter"}</strong><span className="gnz-table-sub">{lead.email || lead.phone || "Coordonnée manquante"}</span></td><td>{requestTypeLabel(lead.request_type, lead.metadata)}</td><td>{recordOriginLabel(lead) || lead.source || lead.channel || "Non précisée"}</td><td><span className={`gnz-status ${lead.status}`}>{statusLabel(lead.status)}</span></td><td>{lead.estimated_value ? `${Number(lead.estimated_value).toLocaleString("fr-FR")} €` : "—"}</td><td>{fmtDate(lead.created_at)}</td></tr>) : <tr><td colSpan="6"><div className="gnz-empty-state">Aucun prospect ne correspond à ce filtre.</div></td></tr>}
          </tbody></table></div>
        </article>}

        {(!compact || selected) && <aside className="gnz-card gnz-editor gnz-mobile-editor">
          {compact && <button type="button" className="gnz-secondary-button gnz-editor-back" onClick={closeMobile}>‹ Retour au CRM</button>}
          <header className="gnz-card-header"><div className="gnz-card-title"><strong id="gnz-mobile-crm-editor-title" tabIndex={compact ? -1 : undefined}>{selected ? selected.full_name || "Prospect" : "Fiche prospect"}</strong><span>{selected ? `Créé ${fmtDate(selected.created_at)}` : "Sélectionnez une ligne du CRM"}</span></div></header>
          <div className="gnz-card-body">{selected ? <fieldset disabled={!canEdit} className="gnz-readonly-fieldset"><div className="gnz-editor-grid">
            {!canEdit && <div className="gnz-muted" style={{ fontSize: 11 }}>Lecture seule : seuls les administrateurs peuvent modifier un prospect.</div>}
            <div className="gnz-identity-card" style={{ display: "grid", gap: 6, padding: 12, border: "1px solid rgba(255,255,255,.08)", borderRadius: 10, background: "rgba(255,255,255,.02)" }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "center" }}><strong>Identité client</strong><span className={`gnz-status ${identityFields(selected) === 3 ? "success" : "warning"}`}>{identityFields(selected)}/3 informations</span></div>
              <span className="gnz-table-sub">{identityFields(selected) === 3 ? "Nom, téléphone et email renseignés" : "Compléter les coordonnées pour fiabiliser le suivi"}</span>
            </div>
            <label className="gnz-field">Statut<select className="gnz-select" value={selected.status} onChange={(e) => patch(selected.id, { status: e.target.value })}>{STATUS.map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></label>
            <label className="gnz-field">Nom<input className="gnz-input" value={selected.full_name || ""} onChange={(e) => setSelected({ ...selected, full_name: e.target.value })} onBlur={() => patch(selected.id, { full_name: selected.full_name || null })} /></label>
            <label className="gnz-field">Email<input className="gnz-input" type="email" value={selected.email || ""} onChange={(e) => setSelected({ ...selected, email: e.target.value })} onBlur={() => patch(selected.id, { email: selected.email || null })} /></label>
            <label className="gnz-field">Téléphone<input className="gnz-input" value={selected.phone || ""} onChange={(e) => setSelected({ ...selected, phone: e.target.value })} onBlur={() => patch(selected.id, { phone: selected.phone || null })} /></label>
            <div className="gnz-field"><span>Origine de la demande</span><strong>{recordOriginLabel(selected) || selected.source || selected.channel || "Non précisée"}</strong><span className="gnz-table-sub">{selected.campaign ? `Campagne : ${selected.campaign}` : "Aucune campagne attribuée"}</span></div>
            <div className="gnz-field"><span>Besoin identifié</span><strong>{requestTypeLabel(selected.request_type, selected.metadata)}</strong></div>
            <div className="gnz-field" style={{ display: "grid", gap: 8, padding: 14, borderRadius: 12, background: "linear-gradient(135deg, rgba(214,175,77,.12), rgba(255,255,255,.025))", border: "1px solid rgba(214,175,77,.3)" }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "center" }}><strong>Assistant GaspardNZ</strong><span className="gnz-table-sub">Intelligence commerciale intégrée</span></div>
              <span className="gnz-table-sub">L’assistant lit cette fiche pour vous aider à qualifier le prospect et décider de la prochaine action.</span>
              <button type="button" className="gnz-primary-button" onClick={analyzeWithGemini} disabled={geminiLoading}>{geminiLoading ? "Lecture du dossier…" : "Analyser le dossier"}</button>
              {geminiAnalysis && <div aria-live="polite" className="gnz-field" style={{ whiteSpace: "pre-wrap", padding: 12, borderRadius: 10, background: "rgba(0,0,0,.15)", border: "1px solid rgba(255,255,255,.12)" }}><span className="gnz-table-sub">Analyse proposée — validation humaine requise</span>{geminiAnalysis}</div>}
            </div>
            <div className="gnz-field" style={{ display: "grid", gap: 8 }}>
              <span>Qualification marketing</span>
              <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input className="gnz-checkbox" type="checkbox" checked={Boolean(selected.marketing_consent)} onChange={(e) => patch(selected.id, { marketing_consent: e.target.checked, marketing_consent_at: e.target.checked ? new Date().toISOString() : null })} /> Autorise les communications commerciales</label>
              <span className="gnz-table-sub">{selected.marketing_consent ? `Consentement enregistré ${fmtDate(selected.marketing_consent_at)}` : "Aucun consentement enregistré"}</span>
            </div>
            <label className="gnz-field">Tags de segmentation<input className="gnz-input" value={(selected.tags || []).join(", ")} placeholder="mariage, premium, relance" onChange={(e) => setSelected({ ...selected, tags: normalizeTags(e.target.value) })} onBlur={() => patch(selected.id, { tags: normalizeTags((selected.tags || []).join(",")) })} /><span className="gnz-table-sub">Séparez les tags par des virgules.</span></label>
            <div className="gnz-field" style={{ display: "grid", gap: 8 }}><span>Suivi commercial</span><div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}><label className="gnz-field">Dernier contact<input className="gnz-input" type="datetime-local" value={fmtDateInput(selected.last_contacted_at)} onChange={(e) => setSelected({ ...selected, last_contacted_at: e.target.value ? new Date(e.target.value).toISOString() : null })} onBlur={() => patch(selected.id, { last_contacted_at: selected.last_contacted_at || null })} /></label><label className="gnz-field">Prochaine relance<input className="gnz-input" type="datetime-local" value={fmtDateInput(selected.next_follow_up_at)} onChange={(e) => setSelected({ ...selected, next_follow_up_at: e.target.value ? new Date(e.target.value).toISOString() : null })} onBlur={() => patch(selected.id, { next_follow_up_at: selected.next_follow_up_at || null })} /></label></div><button type="button" className="gnz-secondary-button" onClick={() => patch(selected.id, { status: "contacted", last_contacted_at: new Date().toISOString() })}>Marquer contacté aujourd’hui</button></div>
            <label className="gnz-field">Valeur estimée (€)<input className="gnz-input" type="number" min="0" value={selected.estimated_value ?? ""} onChange={(e) => setSelected({ ...selected, estimated_value: e.target.value })} onBlur={() => patch(selected.id, { estimated_value: selected.estimated_value === "" ? null : Number(selected.estimated_value) })} /></label>
            {selected.request_type === "partner_application" && <ApplicationDetails metadata={selected.metadata} />}
            {canEdit && ["whatsapp_contact","partner_contact","partner_application"].includes(selected.request_type) &&
              <BookingMailStatus key={selected.id} leadId={selected.id} />}
            <label className="gnz-field">Message<textarea className="gnz-textarea" value={selected.message || ""} onChange={(e) => setSelected({ ...selected, message: e.target.value })} onBlur={() => patch(selected.id, { message: selected.message || null })} /></label>
            <label className="gnz-field">Ajouter une note<textarea className="gnz-textarea" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Compte rendu d'appel, demande particulière…" /></label>
            <button className="gnz-primary-button" onClick={addNote} disabled={!note.trim() || noteSaving}>{noteSaving ? "Ajout…" : "Ajouter la note"}</button>
          </div></fieldset> : <div className="gnz-empty-state">Cliquez sur un prospect pour modifier son dossier.</div>}</div>
        </aside>}
      </div>
      {toast && <div className="gnz-toast">{toast}</div>}
    </div>
  );
};

export default AdminCRM;
