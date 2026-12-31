// Closed, content-directed Designer specification. This is data, never CSS,
// arbitrary API requests, prose instructions, media locations or new facts.
export type MemoFont="Arial"|"Georgia"|"Lato";
export type MemoDesignV1={version:1;titleFont:MemoFont;bodyFont:MemoFont;titleSize:number;subtitleSize:number;headingSize:number;subheadingSize:number;bodySize:number;lineSpacing:number;paragraphSpace:number;sectionSpace:number;accent:string;titleTreatment:"plain"|"band"|"rule";sectionTreatment:"plain"|"tint"|"rule";titleAlignment:"START"|"CENTER";imageAlignment:"START"|"CENTER"};
export type MemoDesignV2=Omit<MemoDesignV1,"version">&{version:2;paperTone:"white"|"warm"|"cool"|"accent";leadTreatment:"plain"|"callout"|"editorial";detailTreatment:"plain"|"structured"|"readableSteps";leadAlignment:"START"|"CENTER";inkTone:"dark"|"accent";photoPlacement:"opening"|"afterLead"|"afterFirstSection";layout:"stack"|"panels";imageWidth?:"natural"|"full";creditStyle?:"normal"|"endSmall"};
export type MemoDesignSpec=MemoDesignV1|MemoDesignV2;
const choices={paperTone:["white","warm","cool","accent"],leadTreatment:["plain","callout","editorial"],detailTreatment:["plain","structured","readableSteps"],leadAlignment:["START","CENTER"],inkTone:["dark","accent"],photoPlacement:["opening","afterLead","afterFirstSection"],layout:["stack","panels"]} as const;
const extraKeys=Object.keys(choices) as (keyof typeof choices)[];
const photoChoices={imageWidth:["natural","full"],creditStyle:["normal","endSmall"]} as const;
const photoKeys=Object.keys(photoChoices) as (keyof typeof photoChoices)[];
const keys=["version","titleFont","bodyFont","titleSize","subtitleSize","headingSize","subheadingSize","bodySize","lineSpacing","paragraphSpace","sectionSpace","accent","titleTreatment","sectionTreatment","titleAlignment","imageAlignment"] as const;
const inRange=(v:unknown,lo:number,hi:number):v is number=>typeof v==="number"&&Number.isInteger(v)&&v>=lo&&v<=hi;
const oneOf=(v:unknown,options:string[])=>typeof v==="string"&&options.includes(v);
const fonts=["Arial","Georgia","Lato"];
export function memoAccent(hex:string){return {red:parseInt(hex.slice(1,3),16)/255,green:parseInt(hex.slice(3,5),16)/255,blue:parseInt(hex.slice(5,7),16)/255};}
export function whiteContrast(hex:string){const {red,green,blue}=memoAccent(hex),linear=(c:number)=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4;return 1.05/(.2126*linear(red)+.7152*linear(green)+.0722*linear(blue)+.05);}
export function parseMemoDesignSpec(v:unknown):MemoDesignSpec|null{
 if(!v||typeof v!=="object"||Array.isArray(v))return null;
 const p=v as MemoDesignSpec;if(p.version!==1&&p.version!==2)return null;
 const photoFields=p.version===2&&photoKeys.some(k=>Object.hasOwn(p,k));const allowed=p.version===2?[...keys,...extraKeys,...(photoFields?photoKeys:[])]:[...keys];
 if(Object.keys(v).sort().join(",")!==allowed.sort().join(",")||p.version===2&&(extraKeys.some(k=>!oneOf(p[k],[...choices[k]]))||photoFields&&photoKeys.some(k=>!oneOf(p[k],[...photoChoices[k]]))))return null;
 if(!oneOf(p.titleFont,fonts)||!oneOf(p.bodyFont,fonts)||!inRange(p.titleSize,22,34)||!inRange(p.subtitleSize,11,15)||!inRange(p.headingSize,15,21)||!inRange(p.subheadingSize,12,15)||!inRange(p.bodySize,10,12)||!inRange(p.lineSpacing,115,140)||!inRange(p.paragraphSpace,4,10)||!inRange(p.sectionSpace,10,22)||p.titleSize<p.headingSize+3||p.headingSize<=p.subheadingSize||p.subheadingSize<p.bodySize||typeof p.accent!=="string"||!/^#[0-9a-f]{6}$/.test(p.accent)||whiteContrast(p.accent)<6||!oneOf(p.titleTreatment,["plain","band","rule"])||!oneOf(p.sectionTreatment,["plain","tint","rule"])||!oneOf(p.titleAlignment,["START","CENTER"])||!oneOf(p.imageAlignment,["START","CENTER"]))return null;
 return Object.fromEntries(p.version===2?[...keys.map(k=>[k,p[k]]),...extraKeys.map(k=>[k,p[k]]),...(photoFields?photoKeys.map(k=>[k,p[k]]):[])]:keys.map(k=>[k,p[k]])) as MemoDesignSpec;
}
// Compact app-owned Drive metadata, bounded to Google appProperties key+value
// limit. Never returned as a style receipt until actual Docs style is verified.
export function encodeMemoDesignSpec(s:MemoDesignSpec){const base=keys.map(k=>s[k]).join("|");return s.version===1?base:base+"|"+extraKeys.map(k=>(choices[k] as readonly string[]).indexOf(s[k])).join("")+(s.imageWidth!==undefined&&s.creditStyle!==undefined?photoKeys.map(k=>(photoChoices[k] as readonly string[]).indexOf(s[k]!)).join(""):"");}
export function decodeMemoDesignSpec(v:unknown):MemoDesignSpec|undefined{if(typeof v!=="string"||v.length>105)return undefined;const parts=v.split("|");const v2=parts[0]==="2";if(parts.length!==keys.length+(v2?1:0))return undefined;const numeric=new Set<string>(["version","titleSize","subtitleSize","headingSize","subheadingSize","bodySize","lineSpacing","paragraphSpace","sectionSpace"]);const obj=Object.fromEntries(keys.map((k,i)=>[k,numeric.has(k)?Number(parts[i]):parts[i]]));if(v2){const suffix=parts[keys.length];if(!/^\d{7}(?:[01]{2})?$/.test(suffix))return undefined;for(const [i,k] of extraKeys.entries())obj[k]=choices[k][Number(suffix[i])];if(suffix.length===9)for(const [i,k] of photoKeys.entries())obj[k]=photoChoices[k][Number(suffix[7+i])];}const spec=parseMemoDesignSpec(obj);return spec&&encodeMemoDesignSpec(spec)===v?spec:undefined;}
type Rgb={red:number;green:number;blue:number};
const rgbHex=(hex:string)=>memoAccent(hex);
const blend=(a:Rgb,b:Rgb,portion:number):Rgb=>({red:a.red*(1-portion)+b.red*portion,green:a.green*(1-portion)+b.green*portion,blue:a.blue*(1-portion)+b.blue*portion});
const white:Rgb={red:1,green:1,blue:1};
const dark=rgbHex("#29333f");
const luminance=(c:Rgb)=>{const lin=(n:number)=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4;return .2126*lin(c.red)+.7152*lin(c.green)+.0722*lin(c.blue)};
export function memoColorContrast(a:Rgb,b:Rgb){const x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)}
export function memoPaperColor(spec:MemoDesignSpec):Rgb{
 if(spec.version===1||spec.paperTone==="white")return white;
 if(spec.paperTone==="warm")return rgbHex("#f8f3e8");
 if(spec.paperTone==="cool")return rgbHex("#f1f5f8");
 return blend(white,memoAccent(spec.accent),.06);
}
export type MemoBlockRole="lead"|"section"|"detail"|"step"|"credit"|"body";
type DesignBlock={kind:string;text:string};
export function memoBlockRole(blocks:readonly DesignBlock[],index:number):MemoBlockRole{
 const b=blocks[index];if(!b)return "body";if(b.kind==="heading")return "section";if(b.kind==="source"&&blocks[index-1]?.kind==="image")return "credit";
 if(b.kind!=="paragraph"&&b.kind!=="subheading")return "body";
 const preceding=blocks.slice(0,index),hasSection=preceding.some(p=>p.kind==="heading");
 if(!hasSection&&b.kind==="paragraph"&&!preceding.some(p=>p.kind==="paragraph"))return "lead";
 if(hasSection){if(b.kind==="paragraph"&&/^\s*(?:[0-9]{1,3}[.)]|[•–-])\s+/.test(b.text))return "step";return "detail";}
 return b.kind==="subheading"?"detail":"body";
}
export function memoDesignStyles(spec:MemoDesignSpec,kind:string,url?:string,role:MemoBlockRole="body"){
 const white={red:1,green:1,blue:1},accent=memoAccent(spec.accent),tint={red:.90+.10*accent.red,green:.90+.10*accent.green,blue:.90+.10*accent.blue};const dim=(magnitude:number)=>({magnitude,unit:"PT"}),color=(rgbColor:{red:number;green:number;blue:number})=>({color:{rgbColor}});
 const banner=(kind==="title"||kind==="subtitle")&&spec.titleTreatment==="band",section=kind==="heading",title=kind==="title"||kind==="subtitle",heading=section||kind==="subheading";
 const shade=banner?accent:section&&spec.sectionTreatment==="tint"?tint:white;
 const paragraph:any={lineSpacing:spec.lineSpacing,spaceAbove:dim(banner&&kind==="title"?8:section?spec.sectionSpace:kind==="subheading"?Math.max(6,spec.sectionSpace-6):0),spaceBelow:dim(banner&&kind==="title"?0:banner?12:kind==="divider"?spec.sectionSpace:kind==="title"?5:kind==="subtitle"?3:spec.paragraphSpace),alignment:title?spec.titleAlignment:kind==="image"?spec.imageAlignment:"START",shading:{backgroundColor:color(shade)},indentStart:dim(banner?10:section&&spec.sectionTreatment==="tint"?7:0),indentEnd:dim(banner?10:section&&spec.sectionTreatment==="tint"?7:0)};
 if(title||heading||kind==="image")paragraph.keepWithNext=true;
 if(kind==="title"&&spec.titleTreatment==="rule"||section&&spec.sectionTreatment==="rule")paragraph.borderBottom={color:color(accent),width:dim(.9),padding:dim(4),dashStyle:"SOLID"};
 if(kind==="divider")paragraph.borderBottom={color:color(tint),width:dim(.75),padding:dim(4),dashStyle:"SOLID"};
 const size=kind==="title"?spec.titleSize:kind==="subtitle"?spec.subtitleSize:section?spec.headingSize:kind==="subheading"?spec.subheadingSize:kind==="date"||kind==="source"?10:spec.bodySize;
 const ts:any={fontSize:dim(size),weightedFontFamily:{fontFamily:title||heading?spec.titleFont:spec.bodyFont,weight:400}};
 if(banner)ts.foregroundColor=color(white);else if(title||heading)ts.foregroundColor=color(accent);if(kind==="date"){ts.italic=true;ts.foregroundColor=color({red:.25,green:.30,blue:.40});}if(kind==="source"&&url)ts.link={url};
 if(spec.version===2){
  const paper=memoPaperColor(spec),panel=spec.layout==="panels"&&(role==="section"||role==="detail"||role==="step"),lead=role==="lead",callout=lead&&spec.leadTreatment==="callout",editorialLead=lead&&spec.leadTreatment==="editorial",detail=spec.detailTreatment==="structured"&&(role==="detail"||role==="step"),readableStep=spec.detailTreatment==="readableSteps"&&role==="step",credit=role==="credit";
  const bg=banner?accent:callout?blend(paper,accent,.13):panel?blend(paper,accent,.09):section&&spec.sectionTreatment==="tint"?blend(paper,accent,.10):paper;
  const preferred=title||heading||kind==="source"||spec.inkTone==="accent"?accent:dark;
  const readable=banner?white:memoColorContrast(preferred,bg)>=4.5?preferred:dark;
  paragraph.shading={backgroundColor:color(bg)};paragraph.alignment=lead?spec.leadAlignment:credit?(spec.creditStyle==="endSmall"?"END":spec.imageAlignment):paragraph.alignment;
  if(panel||callout){paragraph.indentStart=dim(role==="step"&&detail?14:8);paragraph.indentEnd=dim(8);}
  if(panel){paragraph.spaceBelow=dim(role==="section"?5:4);if(role!=="section")paragraph.spaceAbove=dim(0);}
  if(detail&&!panel){paragraph.indentStart=dim(role==="step"?14:6);paragraph.indentEnd=dim(4);if(role==="step")paragraph.spaceBelow=dim(Math.max(4,spec.paragraphSpace-2));}
  if(lead){paragraph.spaceAbove=dim(callout?8:4);paragraph.spaceBelow=dim(callout?10:spec.paragraphSpace+2);}
  if(credit){paragraph.spaceAbove=dim(0);paragraph.spaceBelow=dim(8);}
  if(kind==="divider")paragraph.borderBottom={color:color(blend(paper,accent,.30)),width:dim(.75),padding:dim(4),dashStyle:"SOLID"};
  if(panel&&kind==="heading"&&spec.sectionTreatment!=="rule")paragraph.borderBottom={color:color(blend(paper,accent,.30)),width:dim(.75),padding:dim(3),dashStyle:"SOLID"};
  ts.foregroundColor=color(readable);ts.bold=heading||kind==="title";
  if(lead&&callout)ts.fontSize=dim(Math.min(15,spec.bodySize+2));
  if(editorialLead){ts.italic=true;ts.fontSize=dim(Math.min(15,spec.bodySize+1));paragraph.spaceAbove=dim(6);paragraph.spaceBelow=dim(spec.paragraphSpace+4);}
  if(readableStep){ts.fontSize=dim(Math.min(15,spec.bodySize+2));paragraph.lineSpacing=Math.max(spec.lineSpacing,130);paragraph.spaceBelow=dim(Math.max(spec.paragraphSpace+2,9));}
  if(credit){ts.fontSize=dim(spec.creditStyle==="endSmall"?8:10);ts.italic=true;ts.bold=false;}
 }
 return {paragraph,text:ts};
}
