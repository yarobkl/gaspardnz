import { describe,it,expect,vi } from "vitest";
import { render,screen,fireEvent,waitFor } from "@testing-library/react";
import AppHomePhotosEditor from "../../src/components/Admin/AppHomePhotosEditor.jsx";
vi.mock("../../src/components/Admin/MediaUploadField.jsx",()=>({default:({label,value,onChange})=><label>{label}<input value={value} onChange={e=>onChange(e.target.value)}/></label>}));
const a="https://gaspardnz.style/images/a.jpg";
const b="https://gaspardnz.style/images/b.jpg";
describe("Admin rotation accueil iOS",()=>{
 it("le déplacement change l'ordre, et seul Enregistrer déclenche la sauvegarde",async()=>{
 const save=vi.fn().mockResolvedValue(undefined);
 render(<AppHomePhotosEditor initial={{start_at:"2026-12-28T07:00:00Z",photos:[a,b]}} onSave={save}/>);
 fireEvent.click(screen.getAllByRole("button",{name:"Descendre"})[0]);
 expect(screen.getByLabelText("Photo 1").value).toBe(b);
 expect(save).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole("button",{name:"Enregistrer la rotation"}));
 await waitFor(()=>expect(save).toHaveBeenCalledWith({start_at:"2026-12-28T07:00:00.000Z",photos:[b,a]}));
 });
 it("refuse les liens invalides sans sauvegarde",async()=>{
 const save=vi.fn();render(<AppHomePhotosEditor initial={{start_at:"2026-12-28T07:00:00Z",photos:[a]}} onSave={save}/>);
 fireEvent.change(screen.getByLabelText("Photo 1"),{target:{value:"https://evil.test/image.jpg"}});
 fireEvent.click(screen.getByRole("button",{name:"Enregistrer la rotation"}));expect(await screen.findByRole("alert")).toBeInTheDocument();expect(save).not.toHaveBeenCalled();
 });
});
