import { describe,it,expect } from "vitest";
import { pickHomePhoto, HOME_PHOTO_INTERVAL_MS, HOME_PHOTO_FALLBACK, normalizeHomePhotoSchedule } from "../../src/utils/homePhotoSchedule.js";
const a="https://imvjudhhtcdmtyhfhksm.supabase.co/storage/v1/object/public/site-media/actualites/a.webp";
const b="https://gaspardnz.style/images/b.jpg";
const start="2026-12-28T07:00:00.000Z";
const t=Date.parse(start), schedule={start_at:start,photos:[a,b]};
describe("Rotation de l'accueil iOS",()=>{
 it("garde la première photo pendant exactement 48 heures",()=>{expect(pickHomePhoto(schedule,t)).toBe(a);expect(pickHomePhoto(schedule,t+HOME_PHOTO_INTERVAL_MS-1)).toBe(a);expect(pickHomePhoto(schedule,t+HOME_PHOTO_INTERVAL_MS)).toBe(b)});
 it("boucle après la dernière photo, indépendamment du fuseau de l'appareil",()=>expect(pickHomePhoto(schedule,t+2*HOME_PHOTO_INTERVAL_MS)).toBe(a));
 it("conserve l'image approuvée hors connexion, sans liste ou avant le début",()=>{expect(pickHomePhoto(null,t)).toBe(HOME_PHOTO_FALLBACK);expect(pickHomePhoto(schedule,t-1)).toBe(HOME_PHOTO_FALLBACK);expect(pickHomePhoto({start_at:"bad",photos:[a]},t)).toBe(HOME_PHOTO_FALLBACK)});
 it("rejette les domaines externes, URL javascript et autres fichiers",()=>{expect(normalizeHomePhotoSchedule({start_at:start,photos:["javascript:alert(1)","https://evil.test/image.jpg","http://gaspardnz.style/images/a.jpg","https://gaspardnz.style/images/a.pdf",a,a,b]}).photos).toEqual([a,b])});
 it("une seule photo reste fixe",()=>{expect(pickHomePhoto({start_at:start,photos:[a]},t+100*HOME_PHOTO_INTERVAL_MS)).toBe(a)});
});
