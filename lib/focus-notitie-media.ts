export type NotitieMedia={fileUrl:string;sourcePage:string;creator:string;license:string;licenseUrl:string;width:number;height:number;alt:string};
const licenses:Record<string,string>={"CC0 1.0":"https://creativecommons.org/publicdomain/zero/1.0/","Public domain":"https://creativecommons.org/publicdomain/mark/1.0/"};
for(const v of ["2.0","3.0","4.0"]){licenses["CC BY "+v]="https://creativecommons.org/licenses/by/"+v+"/";licenses["CC BY-SA "+v]="https://creativecommons.org/licenses/by-sa/"+v+"/";}
export function geldigeNotitieMedia(value:unknown):value is NotitieMedia{
 if(!value||typeof value!=="object")return false;
 const v=value as NotitieMedia;
 if(Object.keys(v).sort().join(",")!=="alt,creator,fileUrl,height,license,licenseUrl,sourcePage,width"||typeof v.license!=="string"||!Object.hasOwn(licenses,v.license)||licenses[v.license]!==v.licenseUrl||!Number.isInteger(v.width)||!Number.isInteger(v.height)||v.width<50||v.width>600||v.height<50||v.height>700||![v.creator,v.alt].every(t=>typeof t==="string"&&t===t.trim()&&t.length>0&&t.length<=120&&!/[|\x00-\x1f\x7f]/.test(t)))return false;
 try{
  if(typeof v.fileUrl!=="string"||typeof v.sourcePage!=="string"||v.fileUrl.length>700||v.sourcePage.length>700)return false;
  const u=new URL(v.fileUrl),p=new URL(v.sourcePage),naam=decodeURIComponent(u.pathname.split("/").pop()!);
  return u.protocol==="https:"&&u.host==="upload.wikimedia.org"&&!u.username&&!u.password&&!u.search&&!u.hash&&/^\/wikipedia\/commons\/[a-f0-9]\/[a-f0-9]{2}\/[^/]+\.(jpg|jpeg|png)$/i.test(u.pathname)&&p.protocol==="https:"&&p.host==="commons.wikimedia.org"&&!p.username&&!p.password&&!p.search&&!p.hash&&decodeURIComponent(p.pathname)==="/wiki/File:"+naam&&!/[\/\\?#]/.test(naam);
 }catch{return false;}
}
export function bevestigdeNotitieMedia(blocks:readonly {kind:string;text:string;url?:string;media?:NotitieMedia}[]){
 let count=0;
 return blocks.every((b,i)=>{
  if(b.kind!=="image")return b.media===undefined;
  const m=b.media,c=blocks[i+1];
  return ++count===1&&b.text===""&&b.url===undefined&&geldigeNotitieMedia(m)&&c?.kind==="source"&&c.text===`Foto: ${m.creator} | ${m.license} | ${m.alt}`&&c.url===m.sourcePage;
 });
}
