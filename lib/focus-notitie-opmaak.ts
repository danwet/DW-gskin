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

/** Provider-readback receipt for an actual one-row, two-cell Google table.
 * Nothing in the model's design spec alone can enable this layout. */
export type RecipeColumns={ingredientsStart:number;preparationStart:number;endExclusive:number;leftPt:number;rightPt:number;leftFontPt:number;rightFontPt:number};
export function leesRecipeColumns(value:unknown,blocks:readonly {kind:string;text:string;url?:string|null}[]):RecipeColumns|null{
 if(!value||typeof value!=="object"||Array.isArray(value)||Object.keys(value).sort().join(",")!=="endExclusive,ingredientsStart,leftFontPt,leftPt,preparationStart,rightFontPt,rightPt")return null;
 const c=value as RecipeColumns;const integer=(n:number,min:number,max:number)=>Number.isInteger(n)&&n>=min&&n<=max;
 if(!integer(c.ingredientsStart,3,blocks.length-1)||!integer(c.preparationStart,c.ingredientsStart+2,blocks.length-1)||!integer(c.endExclusive,c.preparationStart+2,blocks.length)||!integer(c.leftPt,100,600)||!integer(c.rightPt,100,600)||c.rightPt<=c.leftPt||c.leftPt!==Math.floor((c.leftPt+c.rightPt)*.35)||!integer(c.leftFontPt,10,12)||!integer(c.rightFontPt,12,14)||c.rightFontPt<=c.leftFontPt)return null;
 const heading=(i:number,label:string)=>blocks[i]?.kind==="heading"&&blocks[i].text.trim().toLocaleLowerCase("nl-NL")===label;
 if(!heading(c.ingredientsStart,"ingrediënten")||!heading(c.preparationStart,"bereiding"))return null;
 const section=(start:number,end:number)=>{const rest=blocks.slice(start+1,end);return rest.some(b=>b.kind==="paragraph")&&rest.every(b=>(b.kind==="paragraph"||b.kind==="subheading")&&!b.url);};
 if(!section(c.ingredientsStart,c.preparationStart)||!section(c.preparationStart,c.endExclusive)||c.endExclusive<blocks.length&&!['heading','source'].includes(blocks[c.endExclusive].kind))return null;
 return {...c};
}
export function recipeColumnsOpmaak(c:RecipeColumns):CSSProperties{return {display:"grid",gridTemplateColumns:`minmax(0,${c.leftPt}fr) minmax(0,${c.rightPt}fr)`,alignItems:"start",minWidth:"360px",width:"100%"};}
