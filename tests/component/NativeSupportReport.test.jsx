import {describe,it,expect,vi} from "vitest";
import {render,screen,fireEvent,act} from "@testing-library/react";
import {Capacitor} from "@capacitor/core";
import NativeSupportReport,{validSupportScreenshot,MAX_SCREENSHOT} from "../../src/components/NativeSupportReport.jsx";
describe("private support report",()=>{
 it("rejects oversized or non-image attachments",()=>{expect(validSupportScreenshot({type:"image/png",size:MAX_SCREENSHOT+1})).toBe(false);expect(validSupportScreenshot({type:"text/html",size:10})).toBe(false);expect(validSupportScreenshot({type:"image/jpeg",size:10})).toBe(true);});
 it("never promises inbox delivery and preserves cancelled text",async()=>{
  const send=vi.fn();vi.spyOn(Capacitor,"getPlatform").mockReturnValue("ios");window.webkit={messageHandlers:{gnzSupport:{postMessage:send}}};
  try{render(<NativeSupportReport/>);fireEvent.change(screen.getByRole("textbox"),{target:{value:"Erreur écran"}});fireEvent.click(screen.getByRole("button",{name:"Préparer le signalement"}));expect(send).toHaveBeenCalledWith({description:"Erreur écran"});act(()=>window.dispatchEvent(new CustomEvent("gnz:support-result",{detail:{status:"cancelled"}})));expect(screen.getByRole("status")).toHaveTextContent("Envoi annulé");expect(screen.getByRole("textbox")).toHaveValue("Erreur écran");}finally{delete window.webkit;vi.restoreAllMocks();}
 });
});
