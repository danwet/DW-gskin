import {parseMemoDesignSpec,memoPaperColor,memoBlockRole,memoDesignStyles,type MemoDesignSpec,type MemoFont} from "./memo-design";
import type {CSSProperties} from "react";
const fontStack={Arial:'Arial, sans-serif',Georgia:'Georgia, serif',Lato:'Lato, Arial, sans-serif'} as const;
const rgb=(c:{red:number;green:number;blue:number})=>`rgb(${[c.red,c.green,c.blue].map(v=>Math.round(v*255)).join(", ")})`;
const px=(pt:number)=>`${Math.round(pt*4/3*100)/100}px`;
/** Translate only the closed, already provider-verified spec. No CSS string,
 * code, URL or unbounded model-supplied value can enter the document. */
export function memoPapierOpmaak(value:unknown){
 const spec=parseMemoDesignSpec(value);if(!spec)return null;
 return {spec,stijl:{
  "--memo-accent":spec.accent,
  ...(spec.version===2?{"--memo-paper":rgb(memoPaperColor(spec))}:{}),
  "--memo-vlak":`color-mix(in srgb, white 90%, ${spec.accent})`,
  "--memo-title-font":fontStack[spec.titleFont],"--memo-body-font":fontStack[spec.bodyFont],
  "--memo-title-size":px(spec.titleSize),"--memo-subtitle-size":px(spec.subtitleSize),
  "--memo-heading-size":px(spec.headingSize),"--memo-subheading-size":px(spec.subheadingSize),
  "--memo-body-size":px(spec.bodySize),"--memo-line-height":String(spec.lineSpacing/100),
  "--memo-paragraph-space":px(spec.paragraphSpace),"--memo-section-space":px(spec.sectionSpace),
  "--memo-title-align":spec.titleAlignment==="CENTER"?"center":"start"
 }};
}

/** Derive browser styling exclusively from the same closed, verified provider
 * paragraph/text mapping. Keep original block order and original role in an
 * unsaved draft; no added content, fabricated layout or user-supplied CSS. */
export function memoBlokOpmaak(spec:MemoDesignSpec|undefined,blocks:readonly {kind:string;text:string;url?:string|null}[],index:number):{role:string;stijl:CSSProperties}|undefined{
 if(spec?.version!==2||!blocks[index])return undefined;
 const b=blocks[index],role=memoBlockRole(blocks,index),{paragraph:p,text:t}=memoDesignStyles(spec,b.kind,b.url??undefined,role);
 const dim=(v:{magnitude:number}|undefined)=>px(v?.magnitude??0);
 const border=p.borderBottom;
 const stijl:CSSProperties={
   color:rgb(t.foregroundColor.color.rgbColor),backgroundColor:rgb(p.shading.backgroundColor.color.rgbColor),
   textAlign:p.alignment==="CENTER"?"center":p.alignment==="END"?"end":"start",fontFamily:fontStack[t.weightedFontFamily.fontFamily as MemoFont],fontSize:dim(t.fontSize),fontWeight:t.bold===true?700:400,fontStyle:t.italic===true?"italic":"normal",lineHeight:p.lineSpacing/100,
   margin:0,paddingBlockStart:dim(p.spaceAbove),paddingBlockEnd:dim(p.spaceBelow),paddingInlineStart:dim(p.indentStart),paddingInlineEnd:dim(p.indentEnd),
   ...(border?{borderBottom:`${dim(border.width)} solid ${rgb(border.color.color.rgbColor)}`,paddingBlockEnd:dim({magnitude:(p.spaceBelow?.magnitude??0)+(border.padding?.magnitude??0)})}:{}),
   ...(b.kind==="image"?{display:"flex",justifyContent:p.alignment==="CENTER"?"center":"flex-start"}:{})
 };
 return {role,stijl};
}
