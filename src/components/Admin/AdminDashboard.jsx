import AdminMobileCards, { useAdminCompact } from "./AdminMobileCards.jsx";
import { useCallback, useEffect, useMemo, useState } from "react";
import { getDashboardData, listRecentBookingActivity, subscribeDashboard } from "../../services/adminData.js";
import { bookingActivityItem } from "./bookingActivity.js";
import { getAdminPriorities } from "../../services/adminPriorities.js";
import { getEmailSummary, getReportingData } from "../../services/adminReporting.js";
import "../../styles/admin-v2.css";
import { requestTypeLabel } from "../../utils/requestTypes.js";

const fmt = new Intl.NumberFormat("fr-FR");
const money = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });

function Trend({ value }) {
  if (value === null || value === undefined) return <span className="gnz-trend">nouvelle donnée</span>;
  const positive = value > 0;
  const negative = value < 0;
  return <span className={`gnz-trend ${positive ? "positive" : negative ? "negative" : ""}`}>{positive ? "+" : ""}{value}%</span>;
}

function Kpi({ label, value, trend, sub, onClick }) {
  return (
    <article className="gnz-kpi-card" data-clickable={Boolean(onClick)} onClick={onClick} role={onClick ? "button" : undefined} tabIndex={onClick ? 0 : undefined}
      // role="button" promet Entrée/Espace au clavier : sans ce gestionnaire,
      // la carte prenait le focus mais ne réagissait à aucune touche.
      onKeyDown={onClick ? (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onClick(); } } : undefined}>
      <div className="gnz-kpi-top"><span className="gnz-kpi-label">{label}</span>{trend !== undefined && <Trend value={trend} />}</div>
      <div className="gnz-kpi-value">{value}</div>
      <div className="gnz-kpi-sub">{sub}</div>
    </article>
  );
}

function LineChart({ rows }) {
  const points = useMemo(() => {
    if (!rows?.length) return [];
    const values = rows.map((r) => Number(r.visitors || 0));
    const max = Math.max(1, ...values);
    return rows.map((row, index) => ({
      x: rows.length === 1 ? 50 : (index / (rows.length - 1)) * 100,
      y: 92 - (Number(row.visitors || 0) / max) * 78,
      value: Number(row.visitors || 0),
      label: new Date(`${row.day}T12:00:00`).toLocaleDateString("fr-FR", { day: "2-digit", month: "short" }),
    }));
  }, [rows]);
  const line = points.map((p) => `${p.x},${p.y}`).join(" ");
  const area = points.length ? `M ${points[0].x} 96 L ${points.map((p) => `${p.x} ${p.y}`).join(" L ")} L ${points.at(-1).x} 96 Z` : "";
  if (!points.length) return <div className="gnz-empty-state">Aucune donnée de trafic sur cette période.</div>;
  return (
    <>
      <div className="gnz-chart-wrap">
        <svg className="gnz-chart" viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="Évolution des visiteurs">
          <defs><linearGradient id="gnzArea" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#cdaa4f" stopOpacity=".22"/><stop offset="100%" stopColor="#cdaa4f" stopOpacity="0"/></linearGradient></defs>
          {[20,40,60,80].map((y) => <line key={y} x1="0" y1={y} x2="100" y2={y} className="gnz-chart-grid-line" />)}
          <path d={area} className="gnz-chart-area" />
          <polyline points={line} className="gnz-chart-line" />
          {points.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r="1.15" className="gnz-chart-dot"><title>{p.label}: {fmt.format(p.value)} visiteurs</title></circle>)}
        </svg>
      </div>
      <div className="gnz-chart-labels"><span>{points[0]?.label}</span><span>{points[Math.floor(points.length / 2)]?.label}</span><span>{points.at(-1)?.label}</span></div>
    </>
  );
}

const relativeTime = (date) => {
  if (!date) return "";
  const seconds = Math.max(1, Math.round((Date.now() - new Date(date).getTime()) / 1000));
  if (seconds < 60) return `il y a ${seconds}s`;
  if (seconds < 3600) return `il y a ${Math.floor(seconds / 60)} min`;
  if (seconds < 86400) return `il y a ${Math.floor(seconds / 3600)} h`;
  return new Date(date).toLocaleDateString("fr-FR", { day: "2-digit", month: "short" });
};

const integrationLabel = (provider) => ({
  google_analytics: "Google Analytics 4",
  google_search_console: "Google Search Console",
  calendly: "Calendly",
  email_provider: "Emails",
}[provider] || provider);

const AdminDashboard = ({ onNavigate }) => {
  const compact = useAdminCompact();
  const [priorities, setPriorities] = useState(null);
  const [prioritiesUpdatedAt, setPrioritiesUpdatedAt] = useState(null);
  const [bookingActivity, setBookingActivity] = useState(null);
  const [bookingActivityFailed, setBookingActivityFailed] = useState(false);
  const [showStats, setShowStats] = useState(false);
  const [days, setDays] = useState(7);
  const [data, setData] = useState(null);
  const [reporting, setReporting] = useState(null);
  const [email, setEmail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async ({ quiet = false } = {}) => {
    if (!quiet) setLoading(true);
    try {
      const [dashboard, report, emailSummary] = await Promise.all([
        getDashboardData(days),
        getReportingData(days),
        getEmailSummary(days),
      ]);
      setData(dashboard);
      setReporting(report);
      setEmail(emailSummary);
      setError("");
    } catch (err) {
      setError(err?.message || "Impossible de charger le tableau de bord.");
    } finally {
      setLoading(false);
    }
  }, [days]);

  useEffect(() => {
    if (!showStats) return undefined;
    load();
    return subscribeDashboard(() => load({ quiet: true }));
  }, [load, showStats]);

  useEffect(() => {
    let active = true;
    let timer;
    let fetching = false;
    let queued = false;
    const fetchPriorities = () => {
      if (!active || document.hidden) return;
      if (fetching) { queued = true; return; }
      fetching = true;
      return getAdminPriorities().then((result) => { if (active) { setPriorities(result); if (Object.values(result).some((value) => value != null)) setPrioritiesUpdatedAt(new Date()); } })
        .catch(() => { if (active) setPriorities({}); })
        .finally(() => { fetching = false; if (queued) { queued = false; fetchPriorities(); } });
    };
    const refresh = () => {
      if (!active || document.hidden) return;
      fetchPriorities();
      listRecentBookingActivity().then((rows) => { if (active) { setBookingActivity(rows.map(bookingActivityItem)); setBookingActivityFailed(false); } })
        .catch(() => { if (active) setBookingActivityFailed(true); });
    };
    refresh();
    const interval = setInterval(refresh, 30000);
    window.addEventListener("focus", refresh);
    const unsubscribe = subscribeDashboard(() => {
      clearTimeout(timer);
      timer = setTimeout(refresh, 300);
    }, "gnz-admin-priorities");
    return () => { active = false; clearTimeout(timer); clearInterval(interval); window.removeEventListener("focus", refresh); unsubscribe(); };
  }, []);
  const priorityValue = (key) => priorities?.[key] == null ? "—" : fmt.format(priorities[key]);

  const k = data?.current || {};
  const changes = data?.changes || {};
  const totalTraffic = Math.max(1, ...(data?.traffic || []).map((r) => Number(r.visitors || 0)));
  const ga = data?.integrations?.find((i) => i.provider === "google_analytics");
  const gsc = data?.integrations?.find((i) => i.provider === "google_search_console");

  return (
    <div>
      <div className="gnz-page-heading">
        <div>
          <h1>Tableau de bord</h1>
          <p>Les demandes et rendez-vous à traiter en premier.</p>
        </div>
        <div className="gnz-page-actions">
          <button className="gnz-secondary-button" onClick={() => { if (showStats) load(); getAdminPriorities().then((result) => { setPriorities(result); if (Object.values(result).some((value) => value != null)) setPrioritiesUpdatedAt(new Date()); }).catch(() => setPriorities({})); listRecentBookingActivity().then((rows) => { setBookingActivity(rows.map(bookingActivityItem)); setBookingActivityFailed(false); }).catch(() => setBookingActivityFailed(true)); }}>Actualiser</button>
        </div>
      </div>

      {error && <div className="gnz-alert gnz-alert-error">{error}</div>}

      <section aria-labelledby="gnz-priorities">
        <h2 id="gnz-priorities" style={{ margin: "8px 0 12px" }}>À traiter en priorité</h2>
        <div className="gnz-kpi-grid" aria-busy={!priorities}>
          <Kpi label="Nouvelles demandes" value={priorityValue("requests")} sub="Prospects pas encore traités" onClick={() => onNavigate?.("crm")} />
          <Kpi label="Rendez-vous à confirmer" value={priorityValue("pending")} sub="Demandes identifiables avec un créneau à venir" onClick={() => onNavigate?.("bookings")} />
          <Kpi label="Prochains rendez-vous" value={priorityValue("upcoming")} sub="Confirmés dans les 7 prochains jours" onClick={() => onNavigate?.("bookings")} />
          <Kpi label="Mails en échec" value={priorityValue("failed")} sub="Échecs et rejets non archivés, 7 derniers jours" onClick={() => onNavigate?.("emails")} />
        </div>
        <p className="gnz-muted">{prioritiesUpdatedAt ? `Actualisé à ${prioritiesUpdatedAt.toLocaleTimeString("fr-FR", { timeZone:"Europe/Paris", hour:"2-digit", minute:"2-digit", second:"2-digit" })} · vérification toutes les 30 s.` : "En attente d’une actualisation."}</p>
        <Kpi label="Audience du jour" value={priorityValue("audience")} sub="Navigateurs distincts mesurés depuis minuit, heure de Paris. Les visites restent un compteur séparé." onClick={() => onNavigate?.("analytics")} />
        {priorities && Object.values(priorities).some((value) => value == null) && <p className="gnz-muted">Certains indicateurs sont indisponibles pour le moment.</p>}
        {priorities && Object.keys(priorities).length === 0 && <p className="gnz-muted">Les indicateurs sont indisponibles pour le moment.</p>}
      </section>

      <section className="gnz-card" aria-labelledby="gnz-booking-activity" style={{ marginTop: 16 }}>
        <header className="gnz-card-header"><div className="gnz-card-title">
          <h2 id="gnz-booking-activity" style={{ margin: 0 }}>Activité des rendez-vous</h2>
          <span>Les dernières demandes et mises à jour</span>
        </div></header>
        <div className="gnz-card-body">
          {bookingActivityFailed && <p role="status">Activité des rendez-vous momentanément indisponible.</p>}
          {bookingActivity?.length ? <ul className="gnz-activity-list" style={{ listStyle: "none", padding: 0, margin: 0 }}>
            {bookingActivity.map((item) => <li className="gnz-activity-item" key={item.id}>
              <span className="gnz-activity-bullet" aria-hidden="true" />
              <div className="gnz-activity-copy">
                <strong>{item.name}</strong>
                <span>{item.label}{item.start ? ` · ${new Date(item.start).toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "medium", timeStyle: "short" })}` : ""}</span>
                <span>{[item.phone, item.email].filter(Boolean).join(" · ") || "Coordonnées non renseignées"}</span>
              </div>
              {item.href && <a className="gnz-secondary-button" href={item.href} aria-label={`Ouvrir le rendez-vous de ${item.name}`}>Ouvrir</a>}
            </li>)}
          </ul> : !bookingActivityFailed && <p>{bookingActivity ? "Aucun rendez-vous récent." : "Chargement des rendez-vous…"}</p>}
        </div>
      </section>

      <details className="gnz-card" style={{ marginTop: 16, padding: 16 }} onToggle={(event) => setShowStats(event.currentTarget.open)}>
        <summary style={{ cursor: "pointer", fontWeight: 700 }}>Trafic, acquisition et performance</summary>
        <div className="gnz-page-actions" style={{ margin: "14px 0" }}>
          <span className="gnz-live-pill"><span className="gnz-live-dot" />{fmt.format(data?.activeVisitors || 0)} actif{data?.activeVisitors === 1 ? "" : "s"} · 5 min</span>
          <select className="gnz-select" value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Période">
            <option value={1}>Aujourd'hui / 24 h</option>
            <option value={7}>7 derniers jours</option>
            <option value={30}>30 derniers jours</option>
            <option value={90}>90 derniers jours</option>
          </select>
        </div>
        {loading && !data && <p className="gnz-muted">Chargement des statistiques…</p>}
      <section className="gnz-kpi-grid" aria-label="Indicateurs principaux">
        <Kpi label="Visiteurs uniques" value={fmt.format(k.visitors || 0)} trend={changes.visitors} sub="Visiteurs identifiés sur la période" onClick={() => onNavigate?.("analytics")} />
        <Kpi label="Demandes reçues" value={fmt.format(k.leads || 0)} trend={changes.leads} sub="Fiches enregistrées dans le CRM" onClick={() => onNavigate?.("crm")} />
        <Kpi label="Réservations confirmées" value={fmt.format(k.confirmed_bookings || 0)} trend={changes.confirmed_bookings} sub="Rendez-vous au statut confirmé" onClick={() => onNavigate?.("bookings")} />
        <Kpi label="Conversion site" value={`${Number(k.site_conversion_rate || 0).toFixed(2)}%`} trend={null} sub="Visiteurs convertis en prospects" onClick={() => onNavigate?.("analytics")} />
      </section>

      <section className="gnz-dashboard-grid">
        <article className="gnz-card">
          <header className="gnz-card-header"><div className="gnz-card-title"><strong>Visiteurs & activité</strong><span>Visiteurs uniques par jour</span></div><span className="gnz-status info">Supabase</span></header>
          <div className="gnz-card-body"><LineChart rows={reporting?.timeseries || []} /></div>
        </article>
        <article className="gnz-card">
          <header className="gnz-card-header"><div className="gnz-card-title"><strong>Sources de trafic</strong><span>Attribution enregistrée sur le site</span></div></header>
          <div className="gnz-card-body">
            {(data?.traffic || []).length ? <div className="gnz-source-list">{data.traffic.slice(0,7).map((row) => (
              <div className="gnz-source-row" key={row.source}><strong>{row.source}</strong><div className="gnz-bar"><span style={{ width: `${Math.max(2, Number(row.visitors || 0) / totalTraffic * 100)}%` }} /></div><em>{fmt.format(row.visitors || 0)}</em></div>
            ))}</div> : <div className="gnz-empty-state">Aucune source enregistrée pour le moment.</div>}
          </div>
        </article>
      </section>

      <section className="gnz-section-grid">
        <article className="gnz-card gnz-col-7">
          <header className="gnz-card-header"><div className="gnz-card-title"><strong>Demandes récentes</strong><span>Les nouvelles demandes apparaissent automatiquement</span></div><button className="gnz-secondary-button" onClick={() => onNavigate?.("crm")}>Voir le CRM</button></header>
          {compact ? <AdminMobileCards label="Demandes récentes" loading={loading && !data} empty={error ? "Données momentanément indisponibles." : "Aucune demande sur cette période."} entries={(data?.recentLeads || []).map((lead) => ({ id:lead.id, title:lead.full_name || "Sans nom", caption:requestTypeLabel(lead.request_type,lead.metadata), fields:[["Téléphone",lead.phone],["E-mail",lead.email],["Source",lead.source || lead.channel || "Non précisée"],["Arrivée",relativeTime(lead.created_at)]] }))} /> : <div className="gnz-table-wrap">
            <table className="gnz-table" style={{ minWidth: 560 }}>
              <thead><tr><th>Client</th><th>Besoin</th><th>Source</th><th>Statut</th><th>Reçu</th></tr></thead>
              <tbody>{(data?.recentLeads || []).length ? data.recentLeads.map((lead) => (
                <tr key={lead.id}><td><strong>{lead.full_name || "Sans nom"}</strong><span className="gnz-table-sub">{lead.email || lead.phone || "Contact non renseigné"}</span></td><td>{requestTypeLabel(lead.request_type)}</td><td>{lead.source || lead.channel || "Site"}</td><td><span className={`gnz-status ${lead.status}`}>{lead.status}</span></td><td>{relativeTime(lead.created_at)}</td></tr>
              )) : <tr><td colSpan="5"><div className="gnz-empty-state">Aucune demande sur cette période.</div></td></tr>}</tbody>
            </table>
          </div>}
        </article>

        <article className="gnz-card gnz-col-5">
          <header className="gnz-card-header"><div className="gnz-card-title"><strong>Activité en temps réel</strong><span>Événements métier, pas de données simulées</span></div></header>
          <div className="gnz-card-body">
            {(data?.activity || []).length ? <div className="gnz-activity-list">{data.activity.map((item) => (
              <div className="gnz-activity-item" key={item.id}><span className="gnz-activity-bullet"/><div className="gnz-activity-copy"><strong>{item.title}</strong><span>{item.description || item.event_type}</span></div><span className="gnz-activity-time">{relativeTime(item.created_at)}</span></div>
            ))}</div> : <div className="gnz-empty-state">L'activité apparaîtra ici dès la première interaction enregistrée.</div>}
          </div>
        </article>
      </section>

      <section className="gnz-section-grid">
        <article className="gnz-card gnz-col-4">
          <header className="gnz-card-header"><div className="gnz-card-title"><strong>Performance commerciale</strong><span>Du prospect au client</span></div></header>
          <div className="gnz-card-body">
            <div className="gnz-kpi-value">{Number(k.sales_conversion_rate || 0).toFixed(2)}%</div>
            <div className="gnz-kpi-sub">{fmt.format(k.customers || 0)} client(s) · {money.format(Number(k.revenue || 0))} de valeur enregistrée</div>
            <button className="gnz-secondary-button" style={{ marginTop: 14 }} onClick={() => onNavigate?.("crm")}>Analyser le CRM</button>
          </div>
        </article>
        <article className="gnz-card gnz-col-4">
          <header className="gnz-card-header"><div className="gnz-card-title"><strong>Emails</strong><span>Statuts réellement enregistrés</span></div><button className="gnz-secondary-button" onClick={() => onNavigate?.("emails")}>Détails</button></header>
          <div className="gnz-card-body">
            <div className="gnz-metric-mini-grid">
              <div className="gnz-metric-mini"><span>Envoyés</span><strong>{fmt.format(email?.sent || 0)}</strong></div>
              <div className="gnz-metric-mini"><span>Délivrés</span><strong>{fmt.format(email?.delivered || 0)}</strong></div>
              <div className="gnz-metric-mini"><span>Ouverts</span><strong>{fmt.format(email?.opened || 0)}</strong></div>
              <div className="gnz-metric-mini"><span>Échecs</span><strong>{fmt.format(email?.failed || 0)}</strong></div>
            </div>
          </div>
        </article>
        <article className="gnz-card gnz-col-4">
          <header className="gnz-card-header"><div className="gnz-card-title"><strong>Google</strong><span>État des connexions</span></div><button className="gnz-secondary-button" onClick={() => onNavigate?.("seo")}>Acquisition & SEO</button></header>
          <div className="gnz-card-body">
            <div className="gnz-activity-list">
              {[ga,gsc].filter(Boolean).map((item) => <div className="gnz-activity-item" key={item.provider}><span className="gnz-activity-bullet"/><div className="gnz-activity-copy"><strong>{integrationLabel(item.provider)}</strong><span>{item.account_label || "Compte non renseigné"}</span></div><span className={`gnz-status ${item.status === "connected" ? "success" : "warning"}`}>{item.status === "connected" ? "Connecté" : "À connecter"}</span></div>)}
            </div>
          </div>
        </article>
      </section>
      </details>
    </div>
  );
};

export default AdminDashboard;
