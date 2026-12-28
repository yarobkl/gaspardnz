import {describe,it,expect} from 'vitest';
import {newestPublishedAlbum,newestGalleryPhotos,previewEditorialFirst} from '../../src/data/editorialAlbum.js';
describe('live album recency',()=>{
 it('selects latest published multi-photo album and excludes draft/single',()=>{let old={id:'old',published:true,published_at:'2026-12-01',gallery:['a','b']},latest={id:'new',published:true,published_at:'2026-12-27',gallery:['c','d']};expect(newestPublishedAlbum([old,{published:false,published_at:'2026-12-28',gallery:['a','b']},{published:true,published_at:'2026-12-28',gallery:['a']},latest])).toBe(latest);expect(previewEditorialFirst([])).toEqual([])});
 it('sorts dated material descending and keeps legacy ordering and unique urls',()=>{let base='https://imvjudhhtcdmtyhfhksm.supabase.co/storage/v1/object/public/site-media/gallery/';let a={src:'old.jpg'},b={src:base+'1798397634122-uuid.webp'},c={src:base+'1798497634122-uuid.webp'};expect(newestGalleryPhotos([a,b,c,b])).toEqual([c,b,a]);});
});
