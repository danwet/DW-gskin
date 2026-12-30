// Closed, content-directed Designer specification. This is data, never CSS,
// arbitrary API requests, prose instructions, media locations or new facts.
export type MemoFont="Arial"|"Georgia"|"Lato";
export type MemoDesignSpec={version:1;titleFont:MemoFont;bodyFont:MemoFont;titleSize:number;subtitleSize:number;headingSize:number;subheadingSize:number;bodySize:number;lineSpacing:number;paragraphSpace:number;sectionSpace:number;accent:string;titleTreatment:"plain"|"band"|"rule";sectionTreatment:"plain"|"tint"|"rule";titleAlignment:"START"|"CENTER";imageAlignment:"START"|"CENTER"};
const keys=["version","titleFont","bodyFont","titleSize","subtitleSize","headingSize","subheadingSize","bodySize","lineSpacing","paragraphSpace","sectionSpace","accent","titleTreatment","sectionTreatment","titleAlignment","imageAlignment"] as const;
const inRange=(v:unknown,lo:number,hi:number):v is number=>typeof v==="number"&&Number.isInteger(v)&&v>=lo&&v<=hi;
const oneOf=(v:unknown,options:string[])=>typeof v==="string"&&options.includes(v);
const fonts=["Arial","Georgia","Lato"];
export function memoAccent(hex:string){return {red:parseInt(hex.slice(1,3),16)/255,green:parseInt(hex.slice(3,5),16)/255,blue:parseInt(hex.slice(5,7),16)/255};}
export function whiteContrast(hex:string){const {red,green,blue}=memoAccent(hex),linear=(c:number)=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4;return 1.05/(.2126*linear(red)+.7152*linear(green)+.0722*linear(blue)+.05);}
export function parseMemoDesignSpec(v:unknown):MemoDesignSpec|null{
 if(!v||typeof v!=="object"||Array.isArray(v)||Object.keys(v).sort().join(",")!==[...keys].sort().join(","))return null;
 const p=v as MemoDesignSpec;if(p.version!==1||!oneOf(p.titleFont,fonts)||!oneOf(p.bodyFont,fonts)||!inRange(p.titleSize,22,34)||!inRange(p.subtitleSize,11,15)||!inRange(p.headingSize,15,21)||!inRange(p.subheadingSize,12,15)||!inRange(p.bodySize,10,12)||!inRange(p.lineSpacing,115,140)||!inRange(p.paragraphSpace,4,10)||!inRange(p.sectionSpace,10,22)||p.titleSize<p.headingSize+3||p.headingSize<=p.subheadingSize||p.subheadingSize<p.bodySize||typeof p.accent!=="string"||!/^#[0-9a-f]{6}$/.test(p.accent)||whiteContrast(p.accent)<6||!oneOf(p.titleTreatment,["plain","band","rule"])||!oneOf(p.sectionTreatment,["plain","tint","rule"])||!oneOf(p.titleAlignment,["START","CENTER"])||!oneOf(p.imageAlignment,["START","CENTER"]))return null;
 return Object.fromEntries(keys.map(k=>[k,p[k]])) as MemoDesignSpec;
}
// Compact app-owned Drive metadata, bounded to Google appProperties key+value
// limit. Never returned as a style receipt until actual Docs style is verified.
export function encodeMemoDesignSpec(s:MemoDesignSpec){return keys.map(k=>s[k]).join("|");}
export function decodeMemoDesignSpec(v:unknown):MemoDesignSpec|undefined{if(typeof v!=="string"||v.length>105)return undefined;const parts=v.split("|");if(parts.length!==keys.length)return undefined;const numeric=new Set<string>(["version","titleSize","subtitleSize","headingSize","subheadingSize","bodySize","lineSpacing","paragraphSpace","sectionSpace"]);const obj=Object.fromEntries(keys.map((k,i)=>[k,numeric.has(k)?Number(parts[i]):parts[i]]));const spec=parseMemoDesignSpec(obj);return spec&&encodeMemoDesignSpec(spec)===v?spec:undefined;}
export function memoDesignStyles(spec:MemoDesignSpec,kind:string,url?:string){
 const white={red:1,green:1,blue:1},accent=memoAccent(spec.accent),tint={red:.90+.10*accent.red,green:.90+.10*accent.green,blue:.90+.10*accent.blue};const dim=(magnitude:number)=>({magnitude,unit:"PT"}),color=(rgbColor:{red:number;green:number;blue:number})=>({color:{rgbColor}});
 const banner=(kind==="title"||kind==="subtitle")&&spec.titleTreatment==="band",section=kind==="heading",title=kind==="title"||kind==="subtitle",heading=section||kind==="subheading";
 const shade=banner?accent:section&&spec.sectionTreatment==="tint"?tint:white;
 const paragraph:any={lineSpacing:spec.lineSpacing,spaceAbove:dim(banner&&kind==="title"?8:section?spec.sectionSpace:kind==="subheading"?Math.max(6,spec.sectionSpace-6):0),spaceBelow:dim(banner&&kind==="title"?0:banner?12:kind==="divider"?spec.sectionSpace:kind==="title"?5:kind==="subtitle"?3:spec.paragraphSpace),alignment:title?spec.titleAlignment:kind==="image"?spec.imageAlignment:"START",shading:{backgroundColor:color(shade)},indentStart:dim(banner?10:section&&spec.sectionTreatment==="tint"?7:0),indentEnd:dim(banner?10:section&&spec.sectionTreatment==="tint"?7:0)};
 if(title||heading||kind==="image")paragraph.keepWithNext=true;
 if(kind==="title"&&spec.titleTreatment==="rule"||section&&spec.sectionTreatment==="rule")paragraph.borderBottom={color:color(accent),width:dim(.9),padding:dim(4),dashStyle:"SOLID"};
 if(kind==="divider")paragraph.borderBottom={color:color(tint),width:dim(.75),padding:dim(4),dashStyle:"SOLID"};
 const size=kind==="title"?spec.titleSize:kind==="subtitle"?spec.subtitleSize:section?spec.headingSize:kind==="subheading"?spec.subheadingSize:kind==="date"||kind==="source"?10:spec.bodySize;
 const ts:any={fontSize:dim(size),weightedFontFamily:{fontFamily:title||heading?spec.titleFont:spec.bodyFont,weight:400}};
 if(banner)ts.foregroundColor=color(white);else if(title||heading)ts.foregroundColor=color(accent);if(kind==="date"){ts.italic=true;ts.foregroundColor=color({red:.25,green:.30,blue:.40});}if(kind==="source"&&url)ts.link={url};return {paragraph,text:ts};
}
