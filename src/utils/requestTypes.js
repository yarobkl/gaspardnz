// Libellés lisibles pour les types de demande enregistrés par le site.
export const REQUEST_TYPE_LABELS = {
  whatsapp_contact: "Contact WhatsApp depuis le site",
  partner_application: "Candidature partenaire",
  partner_contact: "Demande via partenaire",
  booking_intent: "Clic de réservation (pas une demande)",
};

export const requestTypeLabel = (type, metadata) => {
  if (type === "whatsapp_contact" && metadata?.entry_point === "parler_a_gaspard_ios") return "Contact via l’app iPhone";
  return (Object.hasOwn(REQUEST_TYPE_LABELS,type) && REQUEST_TYPE_LABELS[type]) || type || "Demande";
};
