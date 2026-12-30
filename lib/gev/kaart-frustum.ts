export type KaartKader={x:number;y:number;width:number;height:number;viewportWidth:number;viewportHeight:number};
// Render a symmetric canvas centred on the unchanged board, then clip to the
// window. Cesium's working frustum clone and pick ray do not preserve or
// honour xOffset/yOffset, so shifting the optical projection creates gaps.
export function kaartCanvasKader(k:KaartKader){
  const {x,y,width:w,height:h,viewportWidth:W,viewportHeight:H}=k;
  if(![x,y,w,h,W,H].every(Number.isFinite)||Math.min(w,h,W,H)<=0)return null;
  const cx=x+w/2,cy=y+h/2;
  const width=2*Math.ceil(Math.max(cx,W-cx,w/2)),height=2*Math.ceil(Math.max(cy,H-cy,h/2));
  return {x:cx-width/2,y:cy-height/2,width,height};
}
export function kaartFrustum(k:KaartKader,basisFov:number,near:number){
  const canvas=kaartCanvasKader(k);
  if(!canvas||![basisFov,near].every(Number.isFinite)||near<=0||basisFov<=0||basisFov>=Math.PI)return null;
  const scale=Math.tan(basisFov/2)/Math.max(k.width,k.height);
  return {fov:2*Math.atan(scale*Math.max(canvas.width,canvas.height)),xOffset:0,yOffset:0};
}
