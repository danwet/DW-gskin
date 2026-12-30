// Fixed provider allowlist, exact selected webcam and finite lifetime. The
// preview token issued by Windy is not an API key; never persist or refresh it.
export type WebcamPreview={id:string;label:string;previewUrl:string|null;detailUrl:string|null;liveUrl:string|null;dayUrl:string|null;width:number|null;height:number|null;lastUpdatedOn:string;expiresAt:number};
const url=(raw:unknown,hosts:string[],id:string,image:boolean):string|null=>{
 if(typeof raw!=='string'||raw.length>2500)return null;
 try{const u=new URL(raw);if(u.protocol!=='https:'||!hosts.includes(u.hostname)||u.username||u.password||u.port||u.hash)return null;
  const parts=u.pathname.split('/').filter(Boolean);if(image){if(!(parts.includes(id)||parts.some(p=>['jpg','jpeg','png'].some(ext=>p===`${id}.${ext}`)))||!parts.some(p=>['preview','thumbnail','icon'].includes(p)))return null;}else if(!parts.some((p,i)=>p==='webcams'&&parts[i+1]===id))return null;
  return u.href;
 }catch{return null;}
};
export function veiligeWindyPlayer(raw:unknown,id:string,mode:'live'|'day'):string|null{
 if(typeof raw!=='string'||raw.length>2500)return null;
 try{const u=new URL(raw),pairs=[...u.searchParams.entries()];if(u.protocol!=='https:'||u.hostname!=='webcams.windy.com'||u.username||u.password||u.port||u.hash)return null;if(u.pathname===`/webcams/public/embed/player/${id}/${mode}`&&!u.search)return u.href;if(!['/webcams/public/player','/webcams/public//player'].includes(u.pathname)||pairs.length!==2||u.searchParams.getAll('webcamId').length!==1||u.searchParams.get('webcamId')!==id||u.searchParams.getAll('playerType').length!==1||u.searchParams.get('playerType')!==mode)return null;return u.href;}catch{return null;}
}
export function parseWebcamPreview(raw:unknown,id:string,nu=Date.now()):WebcamPreview|null{
 if(!raw||typeof raw!=='object'||!/^\d{1,18}$/.test(id))return null;
 const p=raw as Record<string,unknown>;if(p.id!==id||typeof p.label!=='string'||!p.label.trim()||p.label.length>140||typeof p.expiresAt!=='number'||!Number.isFinite(p.expiresAt)||p.expiresAt<=nu||p.expiresAt>nu+490_000)return null;
 const previewUrl=url(p.previewUrl,['images-webcams.windy.com'],id,true),detailUrl=url(p.detailUrl,['www.windy.com','windy.com','webcams.windy.com'],id,false);
 const liveUrl=veiligeWindyPlayer(p.liveUrl,id,'live'),dayUrl=veiligeWindyPlayer(p.dayUrl,id,'day');
 if(p.detailUrl!=null&&!detailUrl||p.liveUrl!=null&&!liveUrl||p.dayUrl!=null&&!dayUrl||!detailUrl&&!liveUrl&&!dayUrl)return null;
 const maat=(v:unknown):v is number=>typeof v==='number'&&Number.isInteger(v)&&v>=1&&v<=1024;
 if(p.previewUrl!=null&&(!previewUrl||!(maat(p.width)&&maat(p.height)||p.width==null&&p.height==null))||p.previewUrl==null&&(p.width!=null||p.height!=null))return null;
 return {id,label:p.label.trim().slice(0,120),previewUrl,detailUrl,liveUrl,dayUrl,width:previewUrl&&maat(p.width)?p.width:null,height:previewUrl&&maat(p.height)?p.height:null,expiresAt:p.expiresAt,lastUpdatedOn:typeof p.lastUpdatedOn==='string'&&p.lastUpdatedOn.length<=40&&Number.isFinite(Date.parse(p.lastUpdatedOn))?p.lastUpdatedOn:''};
}
