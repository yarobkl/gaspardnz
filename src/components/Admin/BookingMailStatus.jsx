import { useEffect, useState } from "react";
import { supabase } from "../../services/supabaseClient.js";

const STATES = {
  queued: ["En attente d’envoi", ""],
  sending: ["Envoi en cours", ""],
  retry: ["Nouvelle tentative prévue", ""],
  sent: ["Accepté par le serveur mail", "L’arrivée dans la boîte de réception n’est pas confirmée."],
  failed: ["Échec d’envoi", "Le serveur n’a pas accepté l’envoi à au moins un destinataire."],
  uncertain: ["Envoi à vérifier", "Le résultat est incertain. Aucun renvoi automatique n’est prévu."],
  skipped: ["Notification ignorée", "Le système n’a pas traité cette notification pour envoi."],
};
const TARGET_STATES = { accepted: "Accepté par le serveur", pending: "En attente", failed: "Échec", unknown: "Non confirmé", skipped: "Non traité" };
const targetLabel = (state) => Object.hasOwn(TARGET_STATES, state) ? TARGET_STATES[state] : TARGET_STATES.unknown;
const fmt = (value) => {
  const date = new Date(value);
  return value && Number.isFinite(date.getTime())
    ? date.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" })
    : null;
};

export default function BookingMailStatus({ bookingId, leadId }) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState({ loading: true });

  useEffect(() => {
    const controller = new AbortController();
    setResult({ loading: true });
    (async () => {
      const { data } = await supabase.auth.getSession();
      if (controller.signal.aborted) return;
      const token = data?.session?.access_token;
      if (!token) throw new Error("Session expirée");
      const requestURL = leadId
        ? `/api/booking?route=contact-mail-status&lead_id=${encodeURIComponent(leadId)}`
        : `/api/booking?route=mail-status&booking_id=${encodeURIComponent(bookingId)}`;
      const response = await fetch(requestURL, {
        headers: { Authorization: `Bearer ${token}` },
        signal: controller.signal,
        cache: "no-store",
      });
      if (!response.ok) throw new Error("Statut indisponible");
      const { notification } = await response.json();
      if (!controller.signal.aborted) setResult({ notification });
    })().catch(() => {
      if (!controller.signal.aborted) setResult({ error: true });
    });
    return () => controller.abort();
  }, [bookingId, leadId, revision]);

  const record = result.notification;
  const [label, detail] = record && Object.hasOwn(STATES, record.state) ? STATES[record.state] : record
    ? ["Statut inconnu", ""]
    : ["Aucune trace d’envoi", "La réservation peut être antérieure à ce suivi."];
  const updated = fmt(record?.updated_at);
  const retryAt = fmt(record?.next_attempt_at);

  return <section className="gnz-alert" aria-label="Suivi du mail à l’équipe" style={{ marginBottom: 12 }}>
    <strong>Mail à l’équipe</strong>
    <div role="status">
      {result.loading ? "Vérification…" : result.error ? "Statut indisponible. Réessayez." : <>
        <strong>{label}</strong>
        {detail && <div className="gnz-muted">{detail}</div>}
        {record?.recipients && <div className="gnz-muted">
          Gaspard : {targetLabel(record.recipients.primary)}<br />
          Copie admin : {targetLabel(record.recipients.copy)}
        </div>}
        {updated && <div className="gnz-muted">Dernière mise à jour : {updated} (Paris)</div>}
        {retryAt && <div className="gnz-muted">Nouvel essai possible à partir de {retryAt} (Paris)</div>}
      </>}
    </div>
    <button type="button" className="gnz-secondary-button" disabled={result.loading} onClick={() => setRevision((n) => n + 1)}>Actualiser le statut</button>
  </section>;
}
