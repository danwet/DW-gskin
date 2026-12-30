import {parseMemoDesignSpec} from "./memo-design";
const fontStack={Arial:'Arial, sans-serif',Georgia:'Georgia, serif',Lato:'Lato, Arial, sans-serif'} as const;
const px=(pt:number)=>`${Math.round(pt*4/3*100)/100}px`;
/** Translate only the closed, already provider-verified spec. No CSS string,
 * code, URL or unbounded model-supplied value can enter the document. */
export function memoPapierOpmaak(value:unknown){
 const spec=parseMemoDesignSpec(value);if(!spec)return null;
 return {spec,stijl:{
  "--memo-accent":spec.accent,
  "--memo-vlak":`color-mix(in srgb, white 90%, ${spec.accent})`,
  "--memo-title-font":fontStack[spec.titleFont],"--memo-body-font":fontStack[spec.bodyFont],
  "--memo-title-size":px(spec.titleSize),"--memo-subtitle-size":px(spec.subtitleSize),
  "--memo-heading-size":px(spec.headingSize),"--memo-subheading-size":px(spec.subheadingSize),
  "--memo-body-size":px(spec.bodySize),"--memo-line-height":String(spec.lineSpacing/100),
  "--memo-paragraph-space":px(spec.paragraphSpace),"--memo-section-space":px(spec.sectionSpace),
  "--memo-title-align":spec.titleAlignment==="CENTER"?"center":"start"
 }};
}
