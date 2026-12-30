// Fixed provider allowlist, exact selected webcam and finite lifetime. The
// preview token issued by Windy is not an API key; never persist or refresh it.
export type WebcamPreview={id:string;label:string;previewUrl:string;detailUrl:string;width:number;height:number;lastUpdatedOn:string;expiresAt:number};
const url=(raw:unknown,hosts:string[],id:string,image:boolean):string|null=>{
 if(typeof raw!=='string'||raw.length>2048)return null;
 try{const u=new URL(raw);if(u.protocol!=='https:'||!hosts.includes(u.hostname)||u.username||u.password||u.port||u.hash)return null;
  const parts=u.pathname.split('/').filter(Boolean);if(image){if(!parts.includes(id)||!parts.some(p=>['preview','thumbnail','icon'].includes(p)))return null;}else if(!parts.includes(id)||!parts.includes('webcams'))return null;
  return u.href;
 }catch{return null;}
};
export function parseWebcamPreview(raw:unknown,id:string,nu=Date.now()):WebcamPreview|null{
 if(!raw||typeof raw!=='object'||!/^\d{1,20}$/.test(id))return null;
 const p=raw as Record<string,unknown>;if(p.id!==id||typeof p.label!=='string'||!p.label.trim()||typeof p.width!=='number'||typeof p.height!=='number'||!Number.isInteger(p.width)||!Number.isInteger(p.height)||p.width<1||p.width>1024||p.height<1||p.height>1024||typeof p.expiresAt!=='number'||!Number.isFinite(p.expiresAt)||p.expiresAt<=nu||p.expiresAt>nu+10*60_000)return null;
 const previewUrl=url(p.previewUrl,['images-webcams.windy.com'],id,true),detailUrl=url(p.detailUrl,['www.windy.com','windy.com','webcams.windy.com'],id,false);
 if(!previewUrl||!detailUrl)return null;
 return {id,label:p.label.trim().slice(0,120),previewUrl,detailUrl,width:p.width,height:p.height,expiresAt:p.expiresAt,lastUpdatedOn:typeof p.lastUpdatedOn==='string'&&Number.isFinite(Date.parse(p.lastUpdatedOn))?p.lastUpdatedOn:''};
}
