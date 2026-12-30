/** Pure logical-CSS-pixel placement, independent of the map projection. */
export type PopupPunt={x:number;y:number};
export type PopupKader={left:number;top:number;right:number;bottom:number};
export type PopupMaat={width:number;height:number};
export function kaartPopupPositie(anker:PopupPunt,kader:PopupKader,maat:PopupMaat,ruimteX=18,ruimteY=14,marge=8){
  if(![anker.x,anker.y,kader.left,kader.top,kader.right,kader.bottom,maat.width,maat.height,ruimteX,ruimteY,marge].every(Number.isFinite)||ruimteX<0||ruimteY<0||marge<0)return null;
  if(anker.x<kader.left||anker.x>kader.right||anker.y<kader.top||anker.y>kader.bottom)return null;
  const l=kader.left+marge,r=kader.right-marge,t=kader.top+marge,b=kader.bottom-marge;
  if(maat.width<=0||maat.height<=0||r-l<maat.width||b-t<maat.height)return null;
  // Prefer a distinct diagonal gap (right and below the visible marker).
  // Flip horizontally/vertically only where the preferred quadrant will not fit.
  const rechts=anker.x+ruimteX,links=anker.x-ruimteX-maat.width;
  const onder=anker.y+ruimteY,boven=anker.y-ruimteY-maat.height;
  const pastX=(x:number)=>x>=l&&x+maat.width<=r,pastY=(y:number)=>y>=t&&y+maat.height<=b;
  for(const [x,y] of [[rechts,onder],[links,onder],[rechts,boven],[links,boven]]){
    if(pastX(x)&&pastY(y))return {x,y};
  }
  // With a tight viewport, clamp only the axis that would overflow while
  // keeping a full gap on the other axis; never cover the marker itself.
  const clamp=(n:number,min:number,max:number)=>Math.max(min,Math.min(max,n));
  for(const x of [rechts,links])if(pastX(x))return {x,y:clamp(onder,t,b-maat.height)};
  for(const y of [onder,boven])if(pastY(y))return {x:clamp(rechts,l,r-maat.width),y};
  return null; // No non-overlapping placement within the actual map frame.
}
