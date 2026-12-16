import { useEffect, useState } from "react";

const compactQuery = "(max-width: 840px)";

export function useAdminCompact() {
  const [compact, setCompact] = useState(() => typeof window !== "undefined" && window.matchMedia?.(compactQuery)?.matches === true);
  useEffect(() => {
    const media = window.matchMedia?.(compactQuery);
    if (!media) return undefined;
    const sync = () => setCompact(media.matches);
    sync();
    media.addEventListener?.("change", sync);
    return () => media.removeEventListener?.("change", sync);
  }, []);
  return compact;
}

export default function AdminMobileCards({ entries, loading, empty, label }) {
  if (loading) return <p className="gnz-empty-state" role="status">Chargement…</p>;
  if (!entries.length) return <p className="gnz-empty-state">{empty}</p>;
  return <div className="gnz-mobile-card-list" aria-label={label} role="group">
    {entries.map(({ id, title, caption, status, statusClass, fields, onOpen }) => (
      <details className="gnz-mobile-record" key={id} id={`gnz-mobile-record-${id}`}>
        <summary>
          <span className="gnz-mobile-record-label"><strong>{title}</strong>{caption && <small>{caption}</small>}</span>
          {status && <span className={`gnz-status ${statusClass || ""}`}>{status}</span>}
          <span className="gnz-mobile-chevron" aria-hidden="true">⌄</span>
        </summary>
        <div className="gnz-mobile-record-body">
          <dl>{fields.map(([name, value]) => value ? <div key={name}><dt>{name}</dt><dd>{value}</dd></div> : null)}</dl>
          {onOpen && <button className="gnz-secondary-button" type="button" onClick={onOpen}>Ouvrir la fiche</button>}
        </div>
      </details>
    ))}
  </div>;
}

export function focusAdminRecord(id) {
  const row = document.getElementById(`gnz-mobile-record-${id}`);
  const summary = row?.querySelector("summary");
  summary?.focus();
  row?.scrollIntoView?.({ block: "nearest" });
}
