/** Smaller drawn camera glyph, not a smaller selection sprite/billboard.
 * Both renderers retain their existing logical hitbox and anchor dimensions. */
export const WEBCAM_GLYPH_SCALE=.85;
export function maakWebcamGlyph(renderer:'vector'|'cesium',n=1,schaal=WEBCAM_GLYPH_SCALE):HTMLCanvasElement{
 const canvas=document.createElement('canvas'),size=renderer==='vector'?40:48;canvas.width=canvas.height=size;const ctx=canvas.getContext('2d');if(!ctx)throw Error('Kaarticoon niet beschikbaar');
 const midden=size/2;ctx.translate(midden,midden);ctx.scale(schaal,schaal);ctx.translate(-midden,-midden);
 const shape=new Path2D(renderer==='vector'?'M8 11 L27 11 Q30 11 30 14 L30 26 Q30 29 27 29 L8 29 Q5 29 5 26 L5 14 Q5 11 8 11 Z M31 17 L37 13 L37 27 L31 23 Z':'M9 10 L31 10 Q34 10 34 14 L34 29 Q34 33 31 33 L9 33 Q5 33 5 29 L5 14 Q5 10 9 10 Z M35 17 L44 12 L44 31 L35 26 Z');
 ctx.lineJoin='round';ctx.lineWidth=renderer==='vector'?2:2.5;ctx.strokeStyle='#312845';ctx.fillStyle='#b49cd9';ctx.fill(shape);ctx.stroke(shape);
 if(renderer==='cesium'&&n>1){ctx.fillStyle='#312845';ctx.font='bold 14px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(String(Math.min(n,999)),20,22);}return canvas;
}
