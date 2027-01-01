// Narrow local visual: only exact, explicitly grouped single-value facts with
// their immediately following public source. No derived ranking, arithmetic,
// model-supplied SVG, network calls, or change to the original Docs content.
type Block={kind:string;text:string;url?:string|null};
export type Metric={label:string;value:string;source:string;sourceUrl:string};
export type Infographic={headingIndex:number;metrics:Metric[]};
function publicSource(s:unknown):s is string {
 if(typeof s!=="string"||s.length>700)return false;
 try { const u=new URL(s);return u.protocol==="https:"&&!u.username&&!u.password&&!u.hash&&!/(localhost|\.local$|^127\.|^10\.|^192\.168\.|^172\.(1[6-9]|2[0-9]|3[01])\.|^\[)/i.test(u.hostname)&&!/[?&](?:token|key|password|secret|auth)=/i.test(u.search); }catch{return false;}
}
const metricPattern=/^([\p{L}][\p{L}\p{N} ()&’'–-]{1,34}):\s*((?:€\s?)?\d{1,6}(?:[.,]\d{1,3})?(?:\s?(?:%|km|m²|m|ha|uur|minuten|personen|dagen|sterren|euro))?)$/u;
export function memoInfographics(blocks:readonly Block[]):Infographic[]{
 const result:Infographic[]=[];
 for(let i=0;i<blocks.length&&result.length<2;i++){
  if(blocks[i].kind!=="heading"||!/^kerncijfers$/iu.test(blocks[i].text.trim()))continue;
  const metrics:Metric[]=[];let j=i+1,valid=true;
  while(j<blocks.length&&blocks[j].kind==="paragraph"){
   const m=blocks[j].text.match(metricPattern),source=blocks[j+1];
   if(!m||m[2].length>15||!source||source.kind!=="source"||!publicSource(source.url)||!source.text.trim()||metrics.length===4||metrics.some(v=>v.label===m[1])){valid=false;break;}
   metrics.push({label:m[1],value:m[2],source:source.text,sourceUrl:source.url});j+=2;
  }
  if(valid&&metrics.length>=2&&(j===blocks.length||blocks[j].kind==="heading"||blocks[j].kind==="divider"))result.push({headingIndex:i,metrics});
 }
 return result;
}
const xml=(s:string)=>s.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&apos;"}[c]!));
export function infographicSvg(metrics:readonly Metric[],accent:string):string {
 const ink=/^#[0-9a-f]{6}$/i.test(accent)?accent:"#403b61",height=metrics.length*102+16;
 const content=metrics.map((m,i)=>{const y=i*102+8;const font=m.value.length>10?20:m.value.length>7?24:30;return `<rect x="8" y="${y}" width="544" height="94" rx="22" fill="${ink}" fill-opacity="0.065"/><ellipse cx="121" cy="${y+47}" rx="100" ry="34" fill="${ink}"/><text x="121" y="${y+47}" dominant-baseline="central" text-anchor="middle" font-size="${font}" font-weight="700" fill="#fff">${xml(m.value)}</text><path d="M229 ${y+47} H252" stroke="${ink}" stroke-width="2"/><circle cx="252" cy="${y+47}" r="4" fill="${ink}"/><text x="265" y="${y+39}" font-size="14" font-weight="700" fill="#29333f">${xml(m.label)}</text><text x="265" y="${y+60}" font-size="11" fill="#596372">Bron ${i+1} · zie tekst eronder</text>`;}).join("");
 return `<svg xmlns="http://www.w3.org/2000/svg" width="560" height="${height}" viewBox="0 0 560 ${height}" role="img" font-family="Arial,sans-serif">${content}</svg>`;
}
