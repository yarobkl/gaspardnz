import { supabase } from "./supabaseClient.js";
import { classifyBooking, summarizeBookings } from "./adminBookingFacts.js";

const nowIso = () => new Date().toISOString();

export function buildPeriod(days = 7) {
  const to = new Date();
  const from = new Date(to.getTime() - days * 86400000);
  const previousTo = new Date(from);
  const previousFrom = new Date(previousTo.getTime() - days * 86400000);
  return {
    from: from.toISOString(),
    to: to.toISOString(),
    previousFrom: previousFrom.toISOString(),
    previousTo: previousTo.toISOString(),
  };
}

export function percentChange(current = 0, previous = 0) {
  const a = Number(current || 0);
  const b = Number(previous || 0);
  if (b === 0) return a === 0 ? 0 : null;
  return Number((((a - b) / b) * 100).toFixed(1));
}

export async function getDashboardData(days = 7) {
  const period = buildPeriod(days);
  const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();

  const [currentRpc, previousRpc, trafficRpc, leads, activity, integrations, activeVisitors, bookingRows] = await Promise.all([
    supabase.rpc("dashboard_kpis", { p_from: period.from, p_to: period.to }),
    supabase.rpc("dashboard_kpis", { p_from: period.previousFrom, p_to: period.previousTo }),
    supabase.rpc("traffic_sources", { p_from: period.from, p_to: period.to }),
    supabase.from("leads").select("id,full_name,email,phone,request_type,source,channel,status,estimated_value,currency,created_at").gte("created_at", period.from).lt("created_at", period.to).order("created_at", { ascending: false }).limit(8),
    supabase.from("activity_log").select("id,event_type,entity_type,entity_id,title,description,actor_email,created_at").order("created_at", { ascending: false }).limit(10),
    supabase.from("integration_settings").select("provider,status,account_label,property_id,stream_id,site_url,last_sync_at,last_error,metadata").order("provider"),
    supabase.from("visitors").select("id", { count: "exact", head: true }).gte("last_seen_at", fiveMinutesAgo),
    listAdminBookingFacts({ from: period.previousFrom, to: period.to }),
  ]);

  const firstError = [currentRpc, previousRpc, trafficRpc, leads, activity, integrations, activeVisitors].find((r) => r?.error)?.error;
  if (firstError) throw firstError;

  const current = { ...currentRpc.data, confirmed_bookings: summarizeBookings(bookingRows.filter((row) => Date.parse(row.created_at) >= Date.parse(period.from))).confirmed };
  const previous = { ...previousRpc.data, confirmed_bookings: summarizeBookings(bookingRows.filter((row) => Date.parse(row.created_at) < Date.parse(period.from))).confirmed };
  const compareKeys = ["visitors", "sessions", "leads", "confirmed_bookings", "customers", "revenue", "whatsapp_clicks"];
  const changes = Object.fromEntries(compareKeys.map((key) => [key, percentChange(current[key], previous[key])]));

  return {
    period,
    current,
    previous,
    changes,
    traffic: trafficRpc.data || [],
    recentLeads: leads.data || [],
    activity: activity.data || [],
    integrations: integrations.data || [],
    activeVisitors: activeVisitors.count || 0,
  };
}

export function subscribeDashboard(onChange, channelName = "gnz-admin-dashboard") {
  const channel = supabase
    .channel(channelName)
    .on("postgres_changes", { event: "*", schema: "public", table: "leads" }, onChange)
    .on("postgres_changes", { event: "*", schema: "public", table: "bookings" }, onChange)
    .on("postgres_changes", { event: "*", schema: "public", table: "email_messages" }, onChange)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "activity_log" }, onChange)
    .subscribe();
  return () => { supabase.removeChannel(channel); };
}

export async function listLeads({ status = "all", search = "", limit = 100 } = {}) {
  let query = supabase
    .from("leads")
    .select("id,full_name,email,phone,request_type,message,source,channel,campaign,status,estimated_value,currency,assigned_to,metadata,marketing_consent,marketing_consent_at,tags,last_contacted_at,next_follow_up_at,created_at,updated_at")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (status === "active") query = query.neq("status", "archived");
  else if (status !== "all") query = query.eq("status", status);
  if (search.trim()) {
    const q = search.trim().replace(/[,%()]/g, " ");
    query = query.or(`full_name.ilike.%${q}%,email.ilike.%${q}%,phone.ilike.%${q}%`);
  }
  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

export async function updateLead(id, patch) {
  const { data, error } = await supabase.from("leads").update(patch).eq("id", id).select().single();
  if (error) throw error;
  // La trace d'audit est écrite par le serveur (trigger private.audit_row_change).
  // Une trace écrite par le navigateur est choisie par le client, donc falsifiable :
  // voir supabase/migrations/20260910120300_audit_log_server_side.sql
  return data;
}

export async function addLeadNote(leadId, body) {
  const { data: user } = await supabase.auth.getUser();
  const { data, error } = await supabase.from("crm_notes").insert({
    lead_id: leadId,
    body,
    created_by: user?.user?.email || null,
  }).select().single();
  if (error) throw error;
  return data;
}

const bookingDetailColumns = "id,lead_id,customer_id,provider,external_id,status,starts_at,ends_at,title,notes,source,metadata,created_at,updated_at,leads(full_name,email,phone,metadata),customers(full_name,email,phone)";
const bookingFactColumns = "id,lead_id,customer_id,provider,external_id,status,starts_at,metadata,created_at,leads(email,phone,metadata),customers(email,phone)";

export async function listAdminBookingFacts({ client = supabase, from, to, detail = false, recentFirst = false, actionableLimit = 0 } = {}) {
  const rows = [];
  const pageSize = 250;
  for (let offset = 0; ; offset += pageSize) {
    let query = client.from("bookings").select(detail ? bookingDetailColumns : bookingFactColumns);
    if (actionableLimit) query = query.not("starts_at", "is", null);
    if (recentFirst) query = query.order("updated_at", { ascending: false, nullsFirst: false }).order("created_at", { ascending: false });
    if (from) query = query.gte("created_at", from);
    if (to) query = query.lt("created_at", to);
    const { data, error } = await query.order("id").range(offset, offset + pageSize - 1);
    if (error) throw error;
    rows.push(...(actionableLimit ? (data || []).filter((row) => classifyBooking(row) === "booking") : data || []));
    if (actionableLimit && rows.length >= actionableLimit) return rows.slice(0, actionableLimit);
    if ((data || []).length < pageSize) return rows;
  }
}

export async function listRecentBookingActivity(limit = 6) {
  return listAdminBookingFacts({ detail: true, recentFirst: true, actionableLimit: limit });
}

export async function getBookingById(id) {
  const { data, error } = await supabase.from("bookings").select(bookingDetailColumns).eq("id", id).maybeSingle();
  if (error) throw error;
  return data || null;
}

export async function listBookings() {
  const rows = await listAdminBookingFacts({ detail: true });
  return rows.filter((row) => classifyBooking(row) !== "test");
}

export async function updateBooking(id, patch) {
  const { data, error } = await supabase.from("bookings").update(patch).eq("id", id).select().single();
  if (error) throw error;
  return data;
}

export async function listPromotions() {
  const { data, error } = await supabase.from("promotions").select("*").order("priority", { ascending: false }).order("created_at", { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function savePromotion(input) {
  const payload = {
    title: input.title,
    subtitle: input.subtitle || null,
    description: input.description || null,
    image_url: input.image_url || null,
    cta_label: input.cta_label || null,
    cta_url: input.cta_url || null,
    placement: input.placement || "home",
    status: input.status || "draft",
    starts_at: input.starts_at || null,
    ends_at: input.ends_at || null,
    priority: Number(input.priority || 0),
    published: Boolean(input.published),
  };
  const query = input.id
    ? supabase.from("promotions").update(payload).eq("id", input.id)
    : supabase.from("promotions").insert(payload);
  const { data, error } = await query.select().single();
  if (error) throw error;
  // Trace d'audit écrite côté serveur (cf. updateLead).
  return data;
}

export async function removePromotion(id) {
  const { error } = await supabase.from("promotions").update({ published: false, status: "archived" }).eq("id", id);
  if (error) throw error;
}

export async function listAlbums() {
  const { data, error } = await supabase.from("content_albums").select("*").order("section_key").order("sort_order");
  if (error) throw error;
  return data || [];
}

export async function saveAlbum(input) {
  const payload = {
    section_key: input.section_key,
    slug: input.slug,
    title: input.title,
    description: input.description || null,
    published: Boolean(input.published),
    sort_order: Number(input.sort_order || 0),
    items: input.items,
    updated_at: nowIso(),
  };
  const query = input.id
    ? supabase.from("content_albums").update(payload).eq("id", input.id)
    : supabase.from("content_albums").insert(payload);
  const { data, error } = await query.select().single();
  if (error) throw error;
  return data;
}

// Surcharges de traduction (site_content, section_key="translations") : un
// texte du site modifié depuis l'admin, par langue. Absence de ligne = texte
// d'origine (src/translations.js) affiché tel quel.
export async function listTranslationOverrides(locale) {
  const { data, error } = await supabase.from("site_content")
    .select("id,content_key,locale,value,published,updated_at")
    .eq("section_key", "translations").eq("locale", locale);
  if (error) throw error;
  return data || [];
}

export async function saveTranslationOverride(key, locale, value) {
  const { error } = await supabase.from("site_content").upsert({
    section_key: "translations", content_key: key, locale, value, published: true, updated_at: nowIso(),
  }, { onConflict: "section_key,content_key,locale" });
  if (error) throw error;
}

export async function deleteTranslationOverride(key, locale) {
  const { error } = await supabase.from("site_content").delete()
    .eq("section_key", "translations").eq("content_key", key).eq("locale", locale);
  if (error) throw error;
}

export async function listMedia(section = "all") {
  let query = supabase.from("media_assets").select("*").order("section_key").order("sort_order");
  if (section !== "all") query = query.eq("section_key", section);
  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

export async function uploadMedia(file, sectionKey, options = {}) {
  const safeName = String(file.name || "media").replace(/[^a-zA-Z0-9._-]+/g, "-").toLowerCase();
  const storagePath = `${sectionKey}/${Date.now()}-${crypto.randomUUID()}-${safeName}`;
  const { error: uploadError } = await supabase.storage.from("site-media").upload(storagePath, file, {
    cacheControl: "3600",
    upsert: false,
    contentType: file.type || undefined,
  });
  if (uploadError) throw uploadError;
  const { data: urlData } = supabase.storage.from("site-media").getPublicUrl(storagePath);
  const { data, error } = await supabase.from("media_assets").insert({
    section_key: sectionKey,
    title: options.title || file.name,
    alt_text: options.altText || "",
    media_type: file.type?.startsWith("video/") ? "video" : file.type === "application/pdf" ? "document" : "image",
    storage_path: storagePath,
    public_url: urlData.publicUrl,
    published: options.published !== false,
    sort_order: Number(options.sortOrder || 0),
  }).select().single();
  if (error) throw error;
  return data;
}

export async function deleteMedia(asset) {
  if (asset.storage_path) await supabase.storage.from("site-media").remove([asset.storage_path]);
  const { error } = await supabase.from("media_assets").delete().eq("id", asset.id);
  if (error) throw error;
}

export async function listEmails(limit = 100) {
  const { data, error } = await supabase
    .from("email_messages")
    .select("id,recipient,subject,provider,provider_message_id,status,error_message,queued_at,sent_at,delivered_at,opened_at,clicked_at,failed_at,archived_at,created_at")
    .is("archived_at", null)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return data || [];
}

export async function listContentTable(table) {
  const allowed = new Set(["site_settings", "site_content", "packages", "partners", "news_posts", "vip_clients", "wedding_inspirations", "style_month"]);
  if (!allowed.has(table)) throw new Error("Unsupported content table");
  const { data, error } = await supabase.from(table).select("*").order("updated_at", { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function upsertRow(table, row, conflict) {
  const allowed = new Set(["site_settings", "site_content", "packages", "partners", "news_posts", "vip_clients", "wedding_inspirations", "style_month"]);
  if (!allowed.has(table)) throw new Error("Unsupported content table");
  const clean = { ...row };
  Object.keys(clean).forEach((key) => clean[key] === undefined && delete clean[key]);
  let query = supabase.from(table).upsert(clean, conflict ? { onConflict: conflict } : undefined);
  const { data, error } = await query.select().single();
  if (error) throw error;
  return data;
}

export async function getIntegrationSettings() {
  const { data, error } = await supabase.from("integration_settings").select("*").order("provider");
  if (error) throw error;
  return data || [];
}

export async function getGoogleSnapshots(provider, days = 28) {
  const from = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  const { data, error } = await supabase
    .from("external_metric_snapshots")
    .select("provider,metric_date,dimension_key,dimension_value,metrics,fetched_at")
    .eq("provider", provider)
    .gte("metric_date", from)
    .order("metric_date", { ascending: true });
  if (error) throw error;
  return data || [];
}

export async function getSiteSettings() {
  const { data, error } = await supabase.from("site_settings").select("key,value,is_public,description,updated_at").order("key");
  if (error) throw error;
  return Object.fromEntries((data || []).map((row) => [row.key, row]));
}

export async function saveSiteSetting(key, value, description = "") {
  const { data: user } = await supabase.auth.getUser();
  const { data, error } = await supabase.from("site_settings").upsert({
    key,
    value,
    description,
    is_public: true,
    updated_at: nowIso(),
    updated_by: user?.user?.email || null,
  }, { onConflict: "key" }).select().single();
  if (error) throw error;
  return data;
}

export async function setPublished(table, id, published) {
  const allowed = new Set(["packages", "partners", "news_posts", "vip_clients", "wedding_inspirations", "style_month", "promotions", "media_assets", "content_albums"]);
  if (!allowed.has(table)) throw new Error("Unsupported content table");
  const { data, error } = await supabase.from(table).update({ published }).eq("id", id).select().single();
  if (error) throw error;
  return data;
}

export async function updateMediaMeta(id, patch) {
  const { data, error } = await supabase.from("media_assets").update(patch).eq("id", id).select().single();
  if (error) throw error;
  return data;
}

// Écrase le fichier AU MÊME EMPLACEMENT (upsert sur le storage_path existant),
// donc avec la MÊME public_url. Indispensable : ce lien est copié-collé à la
// main dans d'autres fiches (logo d'un partenaire, photo VIP...) ; en changer
// casserait toutes ces références. cacheControl réduit par rapport à un import
// neuf (300 s au lieu de 3600 s) pour limiter la fenêtre où un navigateur
// affiche encore l'ancienne image en cache après un remplacement.
export async function replaceMediaFile(asset, file) {
  if (!asset?.storage_path) throw new Error("Ce média n'a pas de fichier de stockage à remplacer.");
  const { error: uploadError } = await supabase.storage.from("site-media").upload(asset.storage_path, file, {
    cacheControl: "300",
    upsert: true,
    contentType: file.type || undefined,
  });
  if (uploadError) throw uploadError;
  const { data, error } = await supabase.from("media_assets").update({
    media_type: file.type?.startsWith("video/") ? "video" : file.type === "application/pdf" ? "document" : "image",
  }).eq("id", asset.id).select().single();
  if (error) throw error;
  return data;
}

// Commandes sur-mesure (mesures Gaspard → couturier). L'accès réel est décidé
// par les politiques RLS (supabase/migrations/20260916210*.sql) : un couturier
// ne reçoit jamais que ses propres commandes, quelle que soit la requête
// envoyée depuis ce fichier.
export async function listTailoringOrders() {
  const { data, error } = await supabase
    .from("tailoring_orders")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function createTailoringOrder(input) {
  const { data: user } = await supabase.auth.getUser();
  const payload = {
    client_name: input.clientName,
    client_phone: input.clientPhone || null,
    client_email: input.clientEmail || null,
    tailor_email: String(input.tailorEmail || "").trim().toLowerCase() || null,
    measurements: input.measurements || {},
    notes: input.notes || null,
    created_by: user?.user?.email || null,
  };
  const { data, error } = await supabase.from("tailoring_orders").insert(payload).select().single();
  if (error) throw error;
  return data;
}

// Réservé au personnel (editor et plus) : modifier les mesures, les
// coordonnées client ou l'affectation d'une commande déjà créée.
export async function updateTailoringOrder(id, patch) {
  const { data, error } = await supabase.from("tailoring_orders").update(patch).eq("id", id).select().single();
  if (error) throw error;
  return data;
}

// Utilisable par le couturier lui-même : la base (trigger
// private.protect_tailoring_order_fields) ignore silencieusement toute
// tentative de modifier autre chose que le statut et ses propres notes,
// même si cette fonction recevait par erreur d'autres champs.
export async function updateTailoringOrderStatus(id, status, tailorNotes) {
  const patch = { status };
  if (tailorNotes !== undefined) patch.tailor_notes = tailorNotes;
  const { data, error } = await supabase.from("tailoring_orders").update(patch).eq("id", id).select().single();
  if (error) throw error;
  return data;
}

// Liste des couturiers actifs, pour le menu d'affectation d'une commande.
export async function listTailors() {
  const { data, error } = await supabase
    .from("admin_access")
    .select("id,email,display_name")
    .eq("role", "couturier")
    .eq("active", true)
    .order("display_name");
  if (error) throw error;
  return data || [];
}

// Prévient Gaspard en temps réel dès qu'un couturier fait avancer une
// commande — les deux comptes sont côte à côte dans leurs bureaux respectifs,
// pas besoin d'email ni de SMS pour ça.
// Un nom de canal fixe cassait l'écran : AdminLayout (notification à Gaspard)
// et AdminTailoringOrders (rafraîchissement de la liste) s'abonnaient TOUS
// LES DEUX à "gnz-tailoring-orders" en même temps dès qu'on ouvrait l'écran —
// deux abonnements Realtime sur le même topic depuis le même client, ce que
// Supabase gère mal (le second reste bloqué en "joining"). Chaque appelant
// reçoit maintenant son propre canal, comme subscribePackagePricing.
export function subscribeTailoringOrders(onChange) {
  const channel = supabase
    .channel(`gnz-tailoring-orders-${Math.random().toString(36).slice(2)}`)
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "tailoring_orders" }, onChange)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "tailoring_orders" }, onChange)
    .subscribe();
  return () => { supabase.removeChannel(channel); };
}

// Détail des formules (menus + articles) : voir services/packagePricing.js,
// partagé avec le site public (FormulesSection.jsx affiche les mêmes données).
export {
  createPackageGroup, createPackageItem, deletePackageGroup, deletePackageItem,
  listArticleLabels, listPackagesWithBreakdown, restorePackage, softDeletePackage,
  subscribePackagePricing, sumGroupItems, sumPackageTotal, updatePackageGroup, updatePackageItem,
} from "./packagePricing.js";

// Photos de prestations par partenaire (ex. un pâtissier : photos de gâteaux
// déjà réalisés) — en plus du logo unique existant. Pas encore affiché sur
// le site public : uniquement la gestion admin pour l'instant.
export async function listPartnerPhotos(partnerId) {
  const { data, error } = await supabase.from("partner_photos").select("*").eq("partner_id", partnerId).order("sort_order");
  if (error) throw error;
  return data || [];
}

export async function addPartnerPhoto(partnerId, file, { caption = "", sortOrder = 0 } = {}) {
  const asset = await uploadMedia(file, "partners-gallery", { title: file.name });
  const { data, error } = await supabase.from("partner_photos")
    .insert({ partner_id: partnerId, photo_url: asset.public_url, caption: caption || null, sort_order: sortOrder })
    .select().single();
  if (error) throw error;
  return data;
}

export async function removePartnerPhoto(id) {
  const { error } = await supabase.from("partner_photos").delete().eq("id", id);
  if (error) throw error;
}
