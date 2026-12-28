import { useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
export const supportCopy={
 FR:{title:"Aide et assistance",contact:"Contactez GaspardNZ",report:"Signaler un problème",inspirations:"Mes inspirations",description:"Décrivez le problème rencontré",screenshot:"Capture d’écran (facultative)",preview:"Préparer le signalement",notice:"Vous vérifierez votre message avant de l’envoyer. Évitez les informations confidentielles.",tooBig:"Choisissez une image JPEG ou PNG de 2 Mo maximum.",sent:"Votre application Mail a confirmé l’envoi.",draft:"Le message a été enregistré comme brouillon.",cancelled:"Envoi annulé. Votre texte est conservé.",unavailable:"Mail n’est pas configuré. Copiez votre texte, puis joignez la capture si nécessaire via votre messagerie.",failed:"Le message n’a pas pu être envoyé.",copy:"Copier le texte",copied:"Texte copié."},
 EN:{title:"Help and support",contact:"Contact GaspardNZ",report:"Report an issue",inspirations:"My inspirations",description:"Describe the issue",screenshot:"Screenshot (optional)",preview:"Prepare report",notice:"Review your message before sending. Avoid confidential information.",tooBig:"Choose a JPEG or PNG up to 2 MB.",sent:"Mail confirmed sending.",draft:"Your message was saved as a draft.",cancelled:"Sending cancelled. Your text is preserved.",unavailable:"Mail is not set up. Copy your text, then attach the screenshot in your mail app if needed.",failed:"Your message could not be sent.",copy:"Copy text",copied:"Text copied."},
 ES:{title:"Ayuda y asistencia",contact:"Contactar con GaspardNZ",report:"Informar de un problema",inspirations:"Mis inspiraciones",description:"Describe el problema",screenshot:"Captura (opcional)",preview:"Preparar informe",notice:"Revisa el mensaje antes de enviarlo. Evita información confidencial.",tooBig:"Elige un archivo JPEG o PNG de hasta 2 MB.",sent:"Mail confirmó el envío.",draft:"Mensaje guardado como borrador.",cancelled:"Envío cancelado. Se conserva tu texto.",unavailable:"Mail no está configurado. Copia el texto y adjunta la captura en tu aplicación de correo.",failed:"No se pudo enviar el mensaje.",copy:"Copiar texto",copied:"Texto copiado."},
 ZH:{title:"帮助与支持",contact:"联系 GaspardNZ",report:"报告问题",inspirations:"我的灵感",description:"描述问题",screenshot:"截图（可选）",preview:"准备报告",notice:"发送前请检查消息。不要提供机密信息。",tooBig:"请选择不超过 2 MB 的 JPEG 或 PNG。",sent:"邮件确认已发送。",draft:"消息已保存为草稿。",cancelled:"已取消发送。文本已保留。",unavailable:"邮件未配置。请复制文本并在邮件应用中附上截图。",failed:"无法发送消息。",copy:"复制文本",copied:"文本已复制。"}
};
export const MAX_SCREENSHOT=2*1024*1024;
export const validSupportScreenshot=file=>!file||(["image/jpeg","image/png"].includes(file.type)&&file.size<=MAX_SCREENSHOT&&file.size>0);
export const SUPPORT_EVENT="gnz:support-result";
const recipient="gaspardnz.contact@gmail.com";
export default function NativeSupportReport({lang="FR"}) {
 const c=supportCopy[lang]||supportCopy.FR;
 const [description,setDescription]=useState(""),[file,setFile]=useState(null),[status,setStatus]=useState(""),[busy,setBusy]=useState(false);
 const pending=useRef(false);
 useEffect(()=>{
  const result=e=>{if(!pending.current)return;pending.current=false;setBusy(false);setStatus(["sent","draft","cancelled","failed","unavailable"].includes(e.detail?.status)?e.detail.status:"failed");};
  window.addEventListener(SUPPORT_EVENT,result);return()=>window.removeEventListener(SUPPORT_EVENT,result);
 },[]);
 async function prepare(e){
  e.preventDefault();if(!description.trim()||busy)return;
  const bridge=Capacitor.getPlatform()==="ios"&&window.webkit?.messageHandlers?.gnzSupport;
  if(!bridge){setStatus("unavailable");return;}
  setBusy(true);setStatus("");
  try{
   let screenshot;
   if(file){screenshot=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(",")[1]);reader.onerror=reject;reader.readAsDataURL(file);});}
   pending.current=true;
   bridge.postMessage({description:description.trim(),...(screenshot?{image:screenshot,mime:file.type}:{})});
  }catch{pending.current=false;setBusy(false);setStatus("failed");}
 }
 return <form className="gnz-native-report" onSubmit={prepare}>
  <p>{c.notice}</p>
  <label>{c.description}<textarea required maxLength={2000} value={description} onChange={e=>setDescription(e.target.value)}/></label>
  <label>{c.screenshot}<input type="file" accept="image/png,image/jpeg" onChange={e=>{const f=e.target.files?.[0];if(!validSupportScreenshot(f)){setStatus("tooBig");e.target.value="";setFile(null);}else{setFile(f||null);setStatus("");}}}/></label>
  <button className="gnz-native-primary" disabled={busy||!description.trim()} type="submit">{c.preview}</button>
  {status&&<p role="status">{c[status]}</p>}
  {status==="unavailable"&&<><p>{recipient}</p><button type="button" onClick={async()=>{try{await navigator.clipboard.writeText(description);setStatus("copied");}catch{}}}>{c.copy}</button></>}
 </form>;
}
