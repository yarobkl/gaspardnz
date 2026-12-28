// Only live, published content gets featured. No hardcoded preview article.
export const isEditorialAlbum = item => Array.isArray(item?.gallery || item?.photos) && (item.gallery || item.photos).length > 1;
export const previewEditorialFirst = items => items;
export function newestPublishedAlbum(rows = []) {
 return [...rows].filter(row => row?.published !== false && isEditorialAlbum(row)).sort((a,b)=>(Date.parse(b.published_at)||0)-(Date.parse(a.published_at)||0))[0] || null;
}
function mediaDate(item) {
 for (const value of [item.added_at,item.published_at,item.created_at,item.uploaded_at]) {const date=Date.parse(value);if(Number.isFinite(date))return date;}
 // Last segment of our own uploads starts with the upload epoch. Unknown dates remain stable.
 try { const url=new URL(item.src);if(url.hostname==='imvjudhhtcdmtyhfhksm.supabase.co'&&url.pathname.includes('/object/public/site-media/')){const m=url.pathname.split('/').pop().match(/^(\d{13})-/);if(m)return Number(m[1]);} }catch{}
 return 0;
}
export function newestGalleryPhotos(items) {
 const seen=new Set();return [...items].sort((a,b)=>mediaDate(b)-mediaDate(a)).filter(item=>{if(seen.has(item.src))return false;seen.add(item.src);return true;});
}
