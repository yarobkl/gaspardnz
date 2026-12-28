import {describe,it,expect} from "vitest";
import {tabSwipeDirection} from "../../src/hooks/useContentTabSwipe.js";
const s={x:180,y:200,at:100};
describe("content horizontal navigation",()=>{
 it("selects adjacent tab on horizontal intent",()=>{expect(tabSwipeDirection(s,{clientX:60,clientY:218},350)).toBe(1);expect(tabSwipeDirection(s,{clientX:310,clientY:210},350)).toBe(-1);});
 it("never selects for vertical, short or slow gestures",()=>{expect(tabSwipeDirection(s,{clientX:120,clientY:350},350)).toBe(0);expect(tabSwipeDirection(s,{clientX:130,clientY:200},350)).toBe(0);expect(tabSwipeDirection(s,{clientX:60,clientY:200},1100)).toBe(0);});
});
