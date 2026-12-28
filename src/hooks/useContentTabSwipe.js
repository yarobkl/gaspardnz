import {useRef} from "react";
export const TAB_SWIPE_EXCLUSIONS='[data-no-tab-swipe],input,textarea,select,iframe,video,[contenteditable="true"],[role="dialog"],.gnz-native-gallery-filters,.gnz-native-tabs,.gnz-native-hero-content,.gnz-native-contact-list';
export function tabSwipeDirection(start,end,now=Date.now()){
 if(!start||!end||now-start.at>900)return 0;
 const dx=end.clientX-start.x,dy=end.clientY-start.y;
 return Math.abs(dx)>=85&&Math.abs(dy)<=65&&Math.abs(dx)>Math.abs(dy)*1.6?(dx<0?1:-1):0;
}
export function useContentTabSwipe({enabled,activeTab,tabs,onSelect}){
 const start=useRef(null),suppress=useRef(0);
 return {
  onTouchStartCapture:e=>{
   start.current=null;if(!enabled||e.touches?.length!==1||e.target.closest?.(TAB_SWIPE_EXCLUSIONS))return;
   const t=e.touches[0];if(t.clientX<24||t.clientX>window.innerWidth-24)return;
   start.current={x:t.clientX,y:t.clientY,at:Date.now()};
  },
  onTouchMoveCapture:e=>{if(!start.current)return;if(e.touches?.length!==1){start.current=null;return;}const t=e.touches[0],dx=t.clientX-start.current.x,dy=t.clientY-start.current.y;if(Math.abs(dy)>18&&Math.abs(dy)>Math.abs(dx)*1.1)start.current=null;},
  onTouchCancelCapture:()=>{start.current=null;},
  onTouchEndCapture:e=>{
   const initial=start.current;start.current=null;
   if(!enabled)return;
   const dir=tabSwipeDirection(initial,e.changedTouches?.[0]);
   const index=tabs.indexOf(activeTab),next=tabs[index+dir];
   if(!dir||index<0||!next)return;
   suppress.current=Date.now()+450;
   onSelect(next);
  },
  onClickCapture:e=>{if(suppress.current>Date.now()){suppress.current=0;e.preventDefault();e.stopPropagation();}}
 };
}
