import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("../../src/services/supabaseClient.js", () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: "mock-token" } } }) } }
}));
import { notifyPublishedNews } from "../../src/services/newsPushPublication.js";
const response = value => ({ ok:true, json:async()=>value });
afterEach(()=>vi.unstubAllGlobals());
describe("published news push routing",()=>{
 it("creates the correct campaign and sends only the remaining batches",async()=>{
  const mock=vi.fn().mockResolvedValueOnce(response({campaign:{id:"article-1",status:"draft"}}))
    .mockResolvedValueOnce(response({sent:8,failed:0,remaining:2}))
    .mockResolvedValueOnce(response({sent:2,failed:0,remaining:0}));
  vi.stubGlobal("fetch",mock);
  expect(await notifyPublishedNews("article-1")).toEqual({sent:10,failed:0});
  expect(mock.mock.calls.map(c=>c[0])).toEqual(["/api/notifications/admin-notifications","/api/notifications/send-campaign","/api/notifications/send-campaign"]);
  expect(JSON.parse(mock.mock.calls[0][1].body)).toEqual({source_news_id:"article-1"});
 });
 it("does not resend an already-sent campaign",async()=>{
  const mock=vi.fn().mockResolvedValueOnce(response({campaign:{id:"article-1",status:"sent"}}));
  vi.stubGlobal("fetch",mock);
  expect(await notifyPublishedNews("article-1")).toEqual({sent:0,alreadySent:true});
  expect(mock).toHaveBeenCalledTimes(1);
 });
});
