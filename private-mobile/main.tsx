import { createRoot } from "react-dom/client";
import "@fontsource-variable/geist";
import "@/app/globals.css";
import { AppProvider } from "@/components/AppProvider";
import { AppShell } from "@/components/AppShell";
import { InboxProvider } from "@/components/AgentInbox";
import { ThemeKleur } from "@/components/ThemeKleur";
import { GlasFilters } from "@/components/kit/glas-filters";
import { TodayView } from "@/components/TodayView";
import { BewarenView } from "@/components/BewarenView";
import { HandledView } from "@/components/HandledView";
import { GemistView } from "@/components/GemistView";
import { ScanView } from "@/components/ScanView";
import { AgentView } from "@/components/AgentView";
import { InstellingenView } from "@/components/InstellingenView";
import { usePathname,useSearchParams } from "../desktop/navigatie";
const html=document.documentElement;html.style.setProperty("--font-geist",'"Geist Variable"');html.dataset.focusPrivate="true";
const ua=navigator.userAgent;if(/iPhone|iPad|iPod/.test(ua)||(navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1)||/AppleWebKit/.test(ua)&&/Safari\//.test(ua)&&!/Chrom(e|ium)|Edg\/|Firefox/.test(ua))html.classList.add("glas-safari");
try{const theme=JSON.parse(localStorage.getItem("brief-settings")||"{}").theme||"system";html.classList.toggle("dark",theme==="dark"||(theme!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches));}catch{}
function Pagina(){const pad=usePathname(),open=useSearchParams().get("open");switch(pad){case "/scan":return <ScanView/>;case "/bewaren":return <BewarenView openId={open}/>;case "/afgehandeld":return <HandledView openId={open}/>;case "/gemist":return <GemistView/>;case "/agent":return <AgentView/>;case "/instellingen":return <InstellingenView/>;default:return <TodayView openId={open}/>;}}
createRoot(document.getElementById("root")!).render(<><ThemeKleur/><GlasFilters/><AppProvider desktop={false}><InboxProvider><AppShell><Pagina/></AppShell></InboxProvider></AppProvider></>);
