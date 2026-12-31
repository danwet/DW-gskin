import { MOUSE, TOUCH, Vector3, type PerspectiveCamera } from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

/** Inspect the office like a map: drag to move, scroll towards the pointer,
 * and rotate deliberately with right-drag (or Shift-drag). */
export function maakKantoorCamera(camera:PerspectiveCamera,canvas:HTMLCanvasElement) {
 const controls=new OrbitControls(camera,canvas);
 controls.target.set(0,1.5,-2);
 controls.enableDamping=true;
 controls.dampingFactor=.18;
 controls.screenSpacePanning=true;
 controls.zoomToCursor=true;
 controls.mouseButtons={LEFT:MOUSE.PAN,MIDDLE:MOUSE.DOLLY,RIGHT:MOUSE.ROTATE};
 controls.touches={ONE:TOUCH.PAN,TWO:TOUCH.DOLLY_PAN};
 controls.maxPolarAngle=Math.PI/2.35;
 controls.minDistance=10;
 controls.maxDistance=100;
 // A generous world-space bound permits inspecting every desk without losing
 // the model entirely after repeated drags.
 controls.cursor.copy(controls.target);
 controls.maxTargetRadius=52;
 canvas.tabIndex=0;
 canvas.title='Sleep om te verschuiven · scroll om in te zoomen bij de aanwijzer · Shift-sleep of rechts slepen om te draaien';
 canvas.setAttribute('aria-label','Kantoorcamera: sleep of gebruik pijltjestoetsen om te verschuiven, scroll om in te zoomen en Shift-sleep om te draaien.');
 canvas.style.cursor='grab';
 controls.listenToKeyEvents(canvas);
 const start=()=>{canvas.style.cursor='grabbing';},end=()=>{canvas.style.cursor='grab';};
 controls.addEventListener('start',start);controls.addEventListener('end',end);
 const offset=new Vector3(),right=new Vector3(),up=new Vector3();
 const wheel=(event:WheelEvent)=>{
  // Ordinary horizontal trackpad motion pans instead of being interpreted as
  // zoom. Pinch and vertical mouse wheel still use OrbitControls' cursor zoom.
  if(!event.ctrlKey&&Math.abs(event.deltaX)>Math.abs(event.deltaY)&&canvas.clientHeight){
   event.preventDefault();event.stopImmediatePropagation();
   const factor=event.deltaMode===1?16:event.deltaMode===2?canvas.clientHeight:1;
   const scale=2*controls.getDistance()*Math.tan(camera.fov*Math.PI/360)/canvas.clientHeight;
   right.setFromMatrixColumn(camera.matrixWorld,0);
   up.setFromMatrixColumn(camera.matrixWorld,1);
   offset.copy(right).multiplyScalar(event.deltaX*factor*scale).addScaledVector(up,-event.deltaY*factor*scale);
   controls.target.add(offset);camera.position.add(offset);controls.update();return;
  }
  // At the zoom limit, return ordinary vertical scrolling to the containing
  // popup or settings page. A pinch remains an intentional camera gesture.
  const distance=controls.getDistance();
  if(!event.ctrlKey&&((event.deltaY>0&&distance>=controls.maxDistance-.01)||(event.deltaY<0&&distance<=controls.minDistance+.01)))event.stopImmediatePropagation();
 };
 canvas.addEventListener('wheel',wheel,{capture:true,passive:false});
 controls.update();
 const dispose=controls.dispose.bind(controls);
 controls.dispose=()=>{canvas.removeEventListener('wheel',wheel,true);controls.removeEventListener('start',start);controls.removeEventListener('end',end);dispose();};
 return controls;
}
