import { useState } from "react";
import MediaUploadField from "./MediaUploadField.jsx";
import { normalizeHomePhotoSchedule, validHomePhoto } from "../../utils/homePhotoSchedule.js";
const localDateTime = (iso) => {
  const date = new Date(iso || Date.now());
  if (!Number.isFinite(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0,16);
};
export default function AppHomePhotosEditor({ initial, disabled, onSave }) {
  const [start, setStart] = useState(() => localDateTime(initial?.start_at));
  const [photos, setPhotos] = useState(() => Array.isArray(initial?.photos) && initial.photos.length ? initial.photos.slice(0,12) : [""]);
  const [error,setError] = useState("");
  const submit = async e => {
    e.preventDefault(); setError("");
    const startDate = new Date(start);
    if (!Number.isFinite(startDate.getTime()) || !photos.every(validHomePhoto) || new Set(photos).size !== photos.length) {
      setError("Choisissez une date et des photos distinctes hébergées sur GaspardNZ."); return;
    }
    const schedule = normalizeHomePhotoSchedule({ start_at: startDate.toISOString(), photos });
    if (!schedule) return;
    try { await onSave(schedule); } catch { setError("Enregistrement impossible."); }
  };
  const change = (i,value) => setPhotos(current => current.map((p,j) => i===j ? value : p));
  const move = (i,delta) => setPhotos(current => { const result=[...current]; const j=i+delta; if(j<0||j>=result.length)return current; [result[i],result[j]]=[result[j],result[i]]; return result; });
  return <form className="gnz-editor-grid" onSubmit={submit}>
    <p>Chaque photo reste à l'accueil de l'application pendant 48 heures. La liste tourne dans l'ordre choisi. Une seule photo reste fixe ; modifier l'heure de départ relance le cycle.</p>
    <label className="gnz-field">Début de la rotation (heure locale)<input className="gnz-input" type="datetime-local" value={start} onChange={e=>setStart(e.target.value)} required /></label>
    {photos.map((url,i)=><div key={i} style={{display:"grid",gap:6}}>
      {validHomePhoto(url) && <img src={url} alt={"Aperçu photo "+(i+1)} style={{width:96,aspectRatio:"4/5",objectFit:"cover",borderRadius:8}}/>}
      <MediaUploadField label={"Photo "+(i+1)} value={url} onChange={v=>change(i,v)} uploadSection="actualites" accept="image/jpeg,image/png,image/webp,image/avif"/>
      <div style={{display:"flex",gap:6,flexWrap:"wrap"}}>
        <button className="gnz-secondary-button" type="button" disabled={i===0} onClick={()=>move(i,-1)}>Monter</button>
        <button className="gnz-secondary-button" type="button" disabled={i===photos.length-1} onClick={()=>move(i,1)}>Descendre</button>
        <button className="gnz-secondary-button" type="button" disabled={photos.length===1} onClick={()=>setPhotos(p=>p.filter((_,j)=>i!==j))}>Retirer</button>
      </div>
    </div>)}
    <button className="gnz-secondary-button" type="button" disabled={photos.length>=12} onClick={()=>setPhotos(p=>[...p,""])}>Ajouter une photo</button>
    {error && <div role="alert" className="gnz-alert gnz-alert-error">{error}</div>}
    <button className="gnz-primary-button" disabled={disabled}>Enregistrer la rotation</button>
  </form>;
}
