/** Shared civilian flight and local public-transport accents. The latter is
 * a layer pictogram, not a claim that each unknown GTFS vehicle is a bus. */
export const transportKleuren=(donker:boolean)=>donker?{vulling:'#c2c7ee',contour:'#22243b'}:{vulling:'#505887',contour:'#f1f0f8'};
export const OV_ICON_SIZE=18;
export function ovIcoon(donker:boolean):HTMLCanvasElement{
 const canvas=document.createElement('canvas');canvas.width=64;canvas.height=64;
 const c=canvas.getContext('2d');if(!c)throw Error('Kaarticoon niet beschikbaar');const kleuren=transportKleuren(donker);
 // Upright front-view bus: body, windshield, headlights, wheels. Viewport
 // aligned, recognizable even when the feed has no heading or route type.
 const body=new Path2D('M17 7 Q10 7 10 16 L10 46 Q10 51 15 52 L15 56 Q15 59 19 59 L23 59 Q27 59 27 55 L27 52 L37 52 L37 55 Q37 59 41 59 L45 59 Q49 59 49 55 L49 52 Q54 51 54 46 L54 16 Q54 7 47 7 Z');
 c.lineJoin='round';c.lineWidth=4;c.strokeStyle=kleuren.contour;c.stroke(body);c.fillStyle=kleuren.vulling;c.fill(body);
 c.fillStyle=kleuren.contour;const raam=new Path2D('M17 16 Q17 13 20 13 L44 13 Q47 13 47 16 L47 31 Q47 34 44 34 L20 34 Q17 34 17 31 Z');c.fill(raam);
 c.beginPath();c.arc(20,43,3.8,0,Math.PI*2);c.arc(44,43,3.8,0,Math.PI*2);c.fill();return canvas;
}
export function ovBeeld(donker:boolean):ImageData{const c=ovIcoon(donker);return c.getContext('2d')!.getImageData(0,0,64,64);}
