import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { getBookingById, listBookings, updateBooking, getIntegrationSettings } from "../../services/adminData.js";
import { classifyBooking, summarizeBookings } from "../../services/adminBookingFacts.js";
import { supabase } from "../../services/supabaseClient.js";
import { hasPermission } from "../../services/adminAuth.js";
import { bookingActivityItem, bookingIdFromSearch } from "./bookingActivity.js";
import { orderAdminBookings } from "./bookingOrder.js";
import AdminMobileCards, { focusAdminRecord, useAdminCompact } from "./AdminMobileCards.jsx";
import BookingMailStatus from "./BookingMailStatus.jsx";
import { fromDateTimeLocal, toDateTimeLocal } from "./dateTimeLocal.js";
import { recordOriginLabel } from "../../../shared/request-origin.js";
import "../../styles/admin-v2.css";

const STATUSES = [
  ["requested","Demandé"], ["confirmed","Confirmé"], ["completed","Terminé"], ["cancelled","Annulé"], ["no_show","Absent"],
];
const fmtDate = (value) => value ? new Date(value).toLocaleString("fr-FR", { weekday: "short", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "À planifier";

export default function AdminBookings({ user }) {
  // Écriture sur `bookings` réservée à admin+ par RLS (rbac_restrictive_policies) :
  // un compte en dessous voyait une fiche modifiable puis une erreur technique.
  const compact = useAdminCompact();
  const canEdit = hasPermission("admin", user?.role || user?.permission);
  const [rows, setRows] = useState([]);
  const [selected, setSelected] = useState(null);
  const [bookingLinkError, setBookingLinkError] = useState("");
  const detailTitle = useRef(null);
  const [view, setView] = useState("upcoming");
  const [filter, setFilter] = useState("all");
  const [updatedAt, setUpdatedAt] = useState(null);
  const inFlight = useRef(false);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [integration, setIntegration] = useState(null);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");

  const load = async ({ quiet = false } = {}) => {
    if (inFlight.current) return;
    inFlight.current = true;
    if (!quiet) setLoading(true);
    try {
      const [bookings, integrations] = await Promise.allSettled([listBookings(), quiet ? Promise.resolve(null) : getIntegrationSettings()]);
      if (bookings.status === "rejected") throw bookings.reason;
      setRows(bookings.value);
      // Reconcile the live server status without replacing a note or date being edited.
      setSelected((draft) => {
        if (!draft) return draft;
        const live = bookings.value.find((row) => row.id === draft.id);
        if (!live || (Date.parse(draft.updated_at) || 0) > (Date.parse(live.updated_at) || 0)) return draft;
        if (live.status === draft.status && live.updated_at === draft.updated_at) return draft;
        return { ...draft, status: live.status, updated_at: live.updated_at };
      });
      setUpdatedAt(new Date());
      if (integrations.status === "fulfilled" && integrations.value) {
        setIntegration(integrations.value.find((item) => item.provider === "calendly") || null);
      }
      setError(integrations.status === "rejected" ? "Statut de la connexion Calendly indisponible." : "");
    } catch (e) { setError(e?.message || "Impossible de charger les réservations."); }
    finally { inFlight.current = false; if (!quiet) setLoading(false); }
  };
  useEffect(() => {
    load();
    const refresh = () => { if (!document.hidden) load({ quiet: true }); };
    const timer = setInterval(refresh, 30000);
    let debounce;
    const subscription = supabase?.channel?.("gnz-admin-bookings-live")
      ?.on("postgres_changes", { event: "*", schema: "public", table: "bookings" }, () => {
        clearTimeout(debounce);
        debounce = setTimeout(refresh, 250);
      }).subscribe();
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(timer);
      clearTimeout(debounce);
      window.removeEventListener("focus", refresh);
      if (subscription) supabase.removeChannel(subscription);
    };
  }, []);
  const bookingId = bookingIdFromSearch(typeof window === "undefined" ? "" : window.location.search);
  useEffect(() => {
    if (!bookingId) return undefined;
    let active = true;
    getBookingById(bookingId)
      .then((record) => {
        if (!active) return;
        if (record && classifyBooking(record) !== "test") { const kind = classifyBooking(record); setView(kind === "booking" ? "all" : kind); setSelected(record); }
        else setBookingLinkError("Ce rendez-vous n’est plus disponible.");
      })
      .catch(() => { if (active) setBookingLinkError("Impossible d’ouvrir ce rendez-vous."); });
    return () => { active = false; };
  }, [bookingId]);
  useLayoutEffect(() => {
    if (selected?.id && (compact || selected.id === bookingId)) detailTitle.current?.focus();
  }, [compact, bookingId, selected?.id]);

  const visible = useMemo(() => {
    const kind = ["review", "trace"].includes(view) ? view : "booking";
    const choices = rows.filter((row) => classifyBooking(row) === kind && (filter === "all" || row.status === filter));
    return orderAdminBookings(choices, kind === "booking" ? view : "all");
  }, [rows, filter, view, updatedAt]);
  const counts = useMemo(() => summarizeBookings(rows), [rows, updatedAt]);
  const selectedId = selected?.id;
  const closeMobile = () => { setSelected(null); requestAnimationFrame(() => focusAdminRecord(selectedId)); };
  const selectedKind = selected ? classifyBooking(selected) : null;
  const chooseView = (value) => { setView(value); setFilter("all"); setSelected(null); };
  const displayCount = (value) => updatedAt ? value : "—";

  const patch = async (id, values) => {
    if (!canEdit || !selected || classifyBooking(selected) === "trace") return;
    if (values.status === "confirmed" && classifyBooking(selected) !== "booking") {
      setError("Ajoutez un créneau et vérifiez les coordonnées avant de confirmer.");
      return;
    }
    try {
      let updated;
      let confirmationWarning = "";
      if (values.status === "confirmed") {
        const { data } = await supabase.auth.getSession();
        const response = await fetch("/api/booking?route=confirm", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${data?.session?.access_token || ""}` }, body: JSON.stringify({ booking_id: id }) });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || "Confirmation impossible.");
        updated = payload.booking;
        if (!payload.already_confirmed && (payload.warning || payload.email_sent === false)) {
          confirmationWarning = payload.warning || "Rendez-vous confirmé, mais l’email client n’a pas été envoyé.";
        }
      } else {
        updated = await updateBooking(id, values);
      }
      setRows((list) => list.map((item) => item.id === id ? { ...item, ...updated } : item));
      if (selected?.id === id) setSelected((s) => ({ ...s, ...updated }));
      setToast(confirmationWarning || "Réservation mise à jour."); setTimeout(() => setToast(""), 2000);
    } catch (e) { setError(e?.message || "Modification impossible."); }
  };

  const syncCalendly = async () => {
    setSyncing(true); setError(""); setToast("");
    try {
      const { data } = await supabase.auth.getSession();
      const token = data?.session?.access_token;
      if (!token) throw new Error("Session administrateur expirée.");
      const response = await fetch("/api/calendly/sync", {
        method:"POST",
        headers:{ "Content-Type":"application/json", Authorization:`Bearer ${token}` },
        body:JSON.stringify({ days:180 }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Synchronisation Calendly impossible.");
      setToast(`${payload.events || 0} rendez-vous Calendly synchronisés.`);
      await load();
    } catch (e) { setError(e?.message || "Synchronisation Calendly impossible."); }
    finally { setSyncing(false); }
  };

  return <div>
    <div className="gnz-page-heading"><div><h1>Réservations</h1><p>Les demandes avec un créneau et un contact sont séparées des anciennes traces de navigation.</p></div><div className="gnz-page-actions"><button className="gnz-secondary-button" onClick={() => load()}>Actualiser</button><button className="gnz-primary-button" onClick={syncCalendly} disabled={syncing}>{syncing ? "Synchronisation…" : "Synchroniser Calendly"}</button></div></div>
    {(error || bookingLinkError) && <div className="gnz-alert gnz-alert-error" role="alert">{bookingLinkError || error}</div>}
    <div className={`gnz-alert ${integration?.status === "connected" ? "gnz-alert-success" : ""}`} style={{ marginBottom:12 }}><strong>Calendly : {integration?.status === "connected" ? "connecté" : integration?.status === "error" ? "erreur" : "autorisation requise"}</strong>{integration?.last_sync_at ? ` · Dernière synchro ${new Date(integration.last_sync_at).toLocaleString("fr-FR")}` : ""}{integration?.last_error ? <><br/>{integration.last_error}</> : null}</div>
    <p className="gnz-muted" role="status">{updatedAt ? `Actualisé à ${updatedAt.toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit", second: "2-digit" })} · vérification toutes les 30 s tant que cette page est ouverte.` : "Aucune actualisation confirmée."}</p>
    <section className="gnz-kpi-grid" style={{ marginBottom: 12 }}>
      <article className="gnz-kpi-card"><span className="gnz-kpi-label">À confirmer</span><div className="gnz-kpi-value">{displayCount(counts.pending)}</div><div className="gnz-kpi-sub">Demandes avec un créneau à venir</div></article>
      <article className="gnz-kpi-card"><span className="gnz-kpi-label">Confirmés</span><div className="gnz-kpi-value">{displayCount(counts.confirmed)}</div><div className="gnz-kpi-sub">Rendez-vous identifiables</div></article>
      <article className="gnz-kpi-card"><span className="gnz-kpi-label">À vérifier</span><div className="gnz-kpi-value">{displayCount(counts.review)}</div><div className="gnz-kpi-sub">Fiches incomplètes</div></article>
      <article className="gnz-kpi-card"><span className="gnz-kpi-label">Anciennes traces</span><div className="gnz-kpi-value">{displayCount(counts.trace)}</div><div className="gnz-kpi-sub">Hors rendez-vous et hors clients</div></article>
    </section>
    {updatedAt && counts.pendingPast > 0 && <p className="gnz-muted">{counts.pendingPast} demande{counts.pendingPast > 1 ? "s" : ""} avec créneau passé, non confirmée{counts.pendingPast > 1 ? "s" : ""} · à consulter dans Historique.</p>}
    <div className="gnz-toolbar"><select className="gnz-select" aria-label="Période des rendez-vous" value={view} onChange={(e) => chooseView(e.target.value)}><option value="upcoming">Rendez-vous à venir</option><option value="history">Historique</option><option value="all">Tous les rendez-vous</option><option value="review">Fiches à vérifier</option><option value="trace">Anciennes traces</option></select><select className="gnz-select" aria-label="Statut des rendez-vous" value={filter} onChange={(e) => setFilter(e.target.value)}><option value="all">Tous les statuts</option>{STATUSES.map(([k,l]) => <option key={k} value={k}>{l}</option>)}</select></div>
    <div className="gnz-split">
      {compact ? (!selected && <AdminMobileCards label="Liste des réservations" loading={loading} empty={error && !updatedAt ? "Données indisponibles pour le moment." : "Aucune ligne dans cette vue."} entries={visible.map((row) => {
        const info = bookingActivityItem(row);
        const kind = classifyBooking(row);
        const origin = recordOriginLabel(row) || row.source || row.provider || "Non précisée";
        return { id:row.id, title:kind === "trace" ? row.title || "Ancienne trace" : info.name, caption:kind === "trace" ? origin : fmtDate(row.starts_at), status:kind === "trace" ? "Trace" : kind === "review" ? "À vérifier" : STATUSES.find(([k]) => k === row.status)?.[1], statusClass:kind === "booking" ? row.status : "info", fields:[["Source", origin],["Téléphone", info.phone],["E-mail", info.email],["Créé", fmtDate(row.created_at)]], onOpen:() => setSelected(row) };
      })} />) : <article className="gnz-card"><div className="gnz-table-wrap gnz-table-wrap--capped"><table className="gnz-table"><thead><tr><th>Client</th><th>Rendez-vous</th><th>Source</th><th>Statut</th><th>Créé</th></tr></thead><tbody>{loading ? <tr><td colSpan="5"><div className="gnz-empty-state">Chargement…</div></td></tr> : visible.length ? visible.map((row) => <tr key={row.id} onClick={() => setSelected(row)} style={{ cursor: "pointer" }}><td><strong>{row.leads?.full_name || row.metadata?.invitee_name || row.title || "Demande"}</strong><span className="gnz-table-sub">{row.leads?.email || row.metadata?.invitee_email || row.leads?.phone || (view === "trace" ? "Aucune coordonnée enregistrée" : row.provider)}</span></td><td>{fmtDate(row.starts_at)}</td><td>{recordOriginLabel(row) || row.source || row.provider}</td><td><span className={`gnz-status ${row.status}`}>{view === "trace" ? "Trace de navigation" : view === "review" ? "À vérifier" : STATUSES.find(([k]) => k === row.status)?.[1] || row.status}</span></td><td>{fmtDate(row.created_at)}</td></tr>) : <tr><td colSpan="5"><div className="gnz-empty-state">{error && !updatedAt ? "Données indisponibles pour le moment." : "Aucune ligne dans cette vue."}</div></td></tr>}</tbody></table></div></article>}
      {(!compact || selected) && <aside className="gnz-card gnz-editor gnz-mobile-editor">
      {compact && <button type="button" className="gnz-secondary-button gnz-editor-back" onClick={closeMobile}>‹ Retour aux réservations</button>}
      <header className="gnz-card-header"><div className="gnz-card-title"><strong ref={detailTitle} tabIndex={-1}>{selected ? bookingActivityItem(selected).name : "Fiche réservation"}</strong><span>{selected?.provider ? `Source : ${recordOriginLabel(selected) || selected.source || selected.provider}` : "Sélectionnez une réservation"}</span></div></header><div className="gnz-card-body">{selected && <p className="gnz-muted">{[bookingActivityItem(selected).email, bookingActivityItem(selected).phone].filter(Boolean).join(" · ") || "Coordonnées non renseignées"}</p>}{selectedKind === "trace" && <p className="gnz-muted">Ancienne trace conservée. Le statut d’origine était « {STATUSES.find(([k]) => k === selected.status)?.[1] || selected.status} ».</p>}{canEdit && selectedKind === "booking" && selected?.provider === "gaspardnz" && <BookingMailStatus key={selected.id} bookingId={selected.id} />}{selected ? <fieldset disabled={!canEdit || selectedKind === "trace"} className="gnz-readonly-fieldset"><div className="gnz-editor-grid">
        {!canEdit && <div className="gnz-muted" style={{ fontSize: 11 }}>Lecture seule : seuls les administrateurs peuvent modifier une réservation.</div>}
        <label className="gnz-field">Statut<select className="gnz-select" value={selected.status} onChange={(e) => patch(selected.id, { status: e.target.value })}>{STATUSES.map(([k,l]) => <option key={k} value={k} disabled={k === "confirmed" && selectedKind !== "booking" && selected.status !== "confirmed"}>{l}</option>)}</select></label>
        <label className="gnz-field">Début<input className="gnz-input" type="datetime-local" value={toDateTimeLocal(selected.starts_at)} onChange={(e) => setSelected({ ...selected, starts_at: fromDateTimeLocal(e.target.value) })} onBlur={() => patch(selected.id, { starts_at: selected.starts_at })} /></label>
        <label className="gnz-field">Fin<input className="gnz-input" type="datetime-local" value={toDateTimeLocal(selected.ends_at)} onChange={(e) => setSelected({ ...selected, ends_at: fromDateTimeLocal(e.target.value) })} onBlur={() => patch(selected.id, { ends_at: selected.ends_at })} /></label>
        <label className="gnz-field">Titre<input className="gnz-input" value={selected.title || ""} onChange={(e) => setSelected({ ...selected, title: e.target.value })} onBlur={() => patch(selected.id, { title: selected.title || null })} /></label>
        <label className="gnz-field">Notes<textarea className="gnz-textarea" value={selected.notes || ""} onChange={(e) => setSelected({ ...selected, notes: e.target.value })} onBlur={() => patch(selected.id, { notes: selected.notes || null })} /></label>
      </div></fieldset> : <div className="gnz-empty-state">Cliquez sur une réservation pour la gérer.</div>}</div></aside>}
    </div>
    {toast && <div className="gnz-toast">{toast}</div>}
  </div>;
}
