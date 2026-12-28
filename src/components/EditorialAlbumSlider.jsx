import {useEffect,useRef,useState} from "react";
import "./EditorialAlbumSlider.css";
const strings={
 FR:{label:"Nouveau catalogue",heading:"L’allure, autrement.",next:"Photo suivante",prev:"Photo précédente",photo:"Photo"},
 EN:{label:"New catalogue",heading:"A different kind of elegance.",next:"Next photo",prev:"Previous photo",photo:"Photo"},
 ES:{label:"Nuevo catálogo",heading:"Otra forma de vestir.",next:"Foto siguiente",prev:"Foto anterior",photo:"Foto"},
 ZH:{label:"全新画册",heading:"别具一格的优雅。",next:"下一张照片",prev:"上一张照片",photo:"照片"}
};
const mediaUrl=value=>/^(https?:|data:|blob:)/i.test(value||"")?value:`${import.meta.env.BASE_URL}${String(value||"").replace(/^\/+/, "")}`;
export default function EditorialAlbumSlider({item,lang="FR",compact=false}){
 const copy=strings[lang]||strings.FR;
 const photos=item.gallery?.length?item.gallery:item.photos||[];
 const rail=useRef(null);
 const [index,setIndex]=useState(0);
 useEffect(()=>{setIndex(0);if(rail.current)rail.current.scrollLeft=0;},[item.id]);
 const goto=i=>{const el=rail.current;if(!el)return; const next=Math.max(0,Math.min(photos.length-1,i)); el.scrollTo({left:el.clientWidth*next,behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth"});setIndex(next);};
 if(!photos.length)return null;
 return <section className={`gnz-look-album${compact?" compact":""}`} aria-label={item.title} data-no-tab-swipe>
  <div className="gnz-look-album-head"><span>{item.metadata?.tag||item.tag||copy.label}</span><h2>{item.title}</h2></div>
  <div className="gnz-look-album-rail" ref={rail} onScroll={e=>{const el=e.currentTarget;if(el.clientWidth)setIndex(Math.max(0,Math.min(photos.length-1,Math.round(el.scrollLeft/el.clientWidth))));}} tabIndex={0} role="region" aria-label={item.title} onKeyDown={e=>{if(e.key==="ArrowRight"){e.preventDefault();goto(index+1);}else if(e.key==="ArrowLeft"){e.preventDefault();goto(index-1);}}}>
   {photos.map((src,i)=><div className="gnz-look-album-page" key={src+i}><img src={mediaUrl(src)} alt={`${item.title} · ${copy.photo} ${i+1}`} loading={i===0?"eager":"lazy"} decoding="async" draggable={false}/></div>)}
  </div>
  <div className="gnz-look-album-controls"><button type="button" aria-label={copy.prev} disabled={index===0} onClick={()=>goto(index-1)}>‹</button><div className="gnz-look-album-dots">{photos.map((_,i)=><button type="button" key={i} aria-label={`${copy.photo} ${i+1}`} aria-current={index===i?"true":undefined} onClick={()=>goto(i)}><span/></button>)}</div><span className="gnz-look-album-count" aria-live="polite">{index+1} / {photos.length}</span><button type="button" aria-label={copy.next} disabled={index===photos.length-1} onClick={()=>goto(index+1)}>›</button></div>
 </section>;
}
