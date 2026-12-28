import {describe,it,expect} from "vitest";
import {newUnreadIds,RECENT_MS} from "../../src/hooks/useNotificationEntrance.js";
const now=Date.parse("2026-12-28T20:00:00Z");
const n=(id,date=now-1000,extra={})=>({id,published:true,published_at:new Date(date).toISOString(),...extra});
describe("premium bell",()=>{
 it("only recent actually published unread items",()=>expect(newUnreadIds([n("new"),n("old",now-RECENT_MS-1),n("future",now+1),n("draft",now-1,{published:false}),{id:"undated"},n("read"),n("archived"),n("seen")],{read:{read:true},archived:{archived:true}},new Set(["seen"]),now)).toEqual(["new"]));
 it("does not reanimate already seen or archived announcements",()=>expect(newUnreadIds([n("one"),n("two")],{two:{archived:true}},new Set(["one"]),now)).toEqual([]));
});
