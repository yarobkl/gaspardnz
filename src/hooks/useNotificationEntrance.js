import { useEffect, useRef, useState } from "react";
export const BELL_KEY = "gnz.notification.animated.v1";
export const RECENT_MS = 7 * 86400000;
export function newUnreadIds(items,state,seen,now=Date.now()) {
 return items.filter(item=>{
   const date=Date.parse(item.published_at);const id=String(item.id ?? "");
   return id&&item.published!==false&&Number.isFinite(date)&&date<=now&&now-date<=RECENT_MS&&!state[id]?.read&&!state[id]?.archived&&!seen.has(id);
 }).map(item=>String(item.id));
}
export function useNotificationEntrance(items,state,isLive,reduced,blocked) {
 const seen=useRef(null);const [entrance,setEntrance]=useState(false);
 if(seen.current===null){try{seen.current=new Set(JSON.parse(localStorage.getItem(BELL_KEY)||"[]"));}catch{seen.current=new Set();}}
 const ids=isLive?newUnreadIds(items,state,seen.current):[];
 const signature=JSON.stringify(ids);
 useEffect(()=>{
   if(blocked||!isLive||!ids.length)return;
   ids.forEach(id=>seen.current.add(id));
   try{localStorage.setItem(BELL_KEY,JSON.stringify([...seen.current].slice(-250)));}catch{}
   if(reduced)return;
   setEntrance(true);
 },[signature,blocked,isLive,reduced]);
 useEffect(()=>{
   if(!entrance)return;
   const timer=setTimeout(()=>setEntrance(false),1850);
   return()=>clearTimeout(timer);
 },[entrance]);
 useEffect(()=>{if(reduced||blocked)setEntrance(false);},[reduced,blocked]);
 return entrance;
}
