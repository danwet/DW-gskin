export type VerkeersErnst='rood'|'oranje';
export type VerkeersGlyph=VerkeersErnst|'file';
// The NDW source only sets fileGemeld for current, explicitly confirmed abnormal traffic.
export const verkeersGlyph=(punt:{fileGemeld?:boolean;fileErnst?:VerkeersErnst}):VerkeersGlyph|undefined=>punt.fileGemeld&&punt.fileErnst==='rood'?'file':punt.fileGemeld?punt.fileErnst:undefined;
/** Both map renderers use exactly the same artwork and screen-pixel size. */
export const waarschuwingMaat=(ernst?:VerkeersGlyph)=>ernst==='file'?27.6:ernst==='oranje'?15:24;
export function maakWaarschuwingGlyph(ernst?:VerkeersGlyph):HTMLCanvasElement{
 const canvas=document.createElement('canvas');canvas.width=48;canvas.height=48;
 const ctx=canvas.getContext('2d');if(!ctx)throw Error('Kaarticoon niet beschikbaar');
 if(ernst==='file'){
  // Original miniature artwork: three independently recognizable front-facing cars.
  // Draw rear first to preserve the diagonal queue and visible windshields at small map-marker size.
  const car=(x:number,y:number,color:string)=>{
   ctx.save();ctx.translate(x,y);ctx.lineJoin='round';ctx.lineWidth=1.5;
   ctx.fillStyle='#28303b';ctx.fill(new Path2D('M1 14h5v6H2Q1 20 1 19z M20 14h5v5Q25 20 24 20h-4z'));
   ctx.fillStyle=color;ctx.strokeStyle='#26313b';const body=new Path2D('M2 9l2-2 2-5Q7 1 9 1h8q2 0 3 2l2 4 2 2q2 1 2 4v3q0 2-2 2H2q-2 0-2-2v-3q0-3 2-4z');ctx.fill(body);ctx.stroke(body);
   ctx.fillStyle='#26313b';ctx.fill(new Path2D('M6 9l2-5h10l2 5z'));
   ctx.fillStyle='#e7f7ff';ctx.fill(new Path2D('M3 11h5v3H3z M18 11h5v3h-5z'));
   ctx.fillStyle='#374151';ctx.fillRect(10,14,6,2);ctx.restore();
  };car(19,1,'#29b9dc');car(2,12,'#28bca7');car(13,25,'#f99b3b');return canvas;
 }
 const tri=new Path2D('M24 4 Q26 4 28 8 L44 38 Q46 42 41 43 L7 43 Q2 43 4 38 L20 8 Q22 4 24 4 Z');
 ctx.lineJoin='round';ctx.lineWidth=3.5;ctx.strokeStyle=ernst==='rood'?'#fff':'#282519';ctx.fillStyle=ernst==='rood'?'#ff4545':ernst==='oranje'?'#ff9b36':'#ffdc4c';ctx.fill(tri);ctx.stroke(tri);
 ctx.fillStyle=ernst==='rood'?'#fff':'#272519';ctx.fillRect(22,15,4,14);ctx.beginPath();ctx.arc(24,35,2.4,0,Math.PI*2);ctx.fill();return canvas;
}
