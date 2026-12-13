// If the server cannot acknowledge an application, retain the draft locally
// and say explicitly that it has not yet been sent.
const QUEUE_KEY = "gnz_partner_application_queue";
const MAX_QUEUE = 20;

const readQueue = () => {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const writeQueue = (queue) => {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(queue.slice(-MAX_QUEUE)));
    return true;
  } catch { return false; }
};

export const enqueuePartnerApplication = (data) => {
  const queue = readQueue();
  queue.push({ id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, data, queuedAt: Date.now() });
  return writeQueue(queue);
};

export const getQueuedPartnerApplications = () => readQueue();

const removeFromQueue = (id) => {
  writeQueue(readQueue().filter((item) => item.id !== id));
};

// `submitFn` est injecté (plutôt qu'importé ici) pour éviter toute
// dépendance circulaire avec partnerApplication.js, qui importe déjà ce
// module pour mettre en file d'attente les échecs.
export const flushPartnerApplicationQueue = async (submitFn) => {
  for (const item of readQueue()) {
    const result = await submitFn(item.data);
    if (result?.success) removeFromQueue(item.id);
  }
};
