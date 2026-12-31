"use client";
import {officeAgentStatus} from "@/lib/office-presentatie";
import {useEffect,useRef,useState} from 'react';
import * as THREE from 'three';
import {maakKantoorCamera} from '@/lib/hermes-office/camera';
import {CSS2DObject,CSS2DRenderer} from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import {buildOffice} from '@/lib/hermes-office/build';
import {buildAvatar} from '@/lib/hermes-office/avatar';
import {animate,type AnimAgent} from '@/lib/hermes-office/anim';
import {OFFICE_DESK_ROLES,officeFacilitySpots,roleDesk,roleIndex,facilityWalkRoute,facilityLocalSegment,isWalkable,avoidOfficeBody,seatPosition,inPoolWater,leisureDwell,type OfficePosition,type FacilitySpot} from '@/lib/hermes-office/navigation';
import type {OfficePerson} from './HermesOffice';
const seats=OFFICE_DESK_ROLES;
const near=(a:OfficePosition,b:OfficePosition)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z)<.03;
type VisualAgent={anim:AnimAgent;label:CSS2DObject;working:boolean;goal:OfficePosition;rest:FacilitySpot|null;exiting:FacilitySpot|null;path:OfficePosition[];nextIdle:number;nextPlan:number;visit:number;arrived:number};
export default function HermesOfficeScene({people,compact=false}:{people:OfficePerson[];compact?:boolean}){
 const host=useRef<HTMLDivElement>(null),latest=useRef(people);latest.current=people;const [error,setError]=useState(false);
 useEffect(()=>{const el=host.current;if(!el)return;let renderer:THREE.WebGLRenderer;try{renderer=new THREE.WebGLRenderer({antialias:true,alpha:false})}catch{setError(true);return;}renderer.setPixelRatio(Math.min(window.devicePixelRatio,compact?1:1.5));renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.domElement.style.display='block';el.appendChild(renderer.domElement);
 const labels=new CSS2DRenderer();labels.domElement.style.cssText='position:absolute;inset:0;pointer-events:none;overflow:hidden';el.appendChild(labels.domElement);
 const scene=new THREE.Scene();scene.background=new THREE.Color(0xc8d7e5);const office=buildOffice(scene,12);office.healthGroup.visible=false;const camera=new THREE.PerspectiveCamera(45,1,.1,400);camera.position.set(14,44,55);const controls=maakKantoorCamera(camera,renderer.domElement);
 const agents=new Map<string,VisualAgent>();const restSpots=officeFacilitySpots();const disposeAvatar=(a:{anim:AnimAgent;label:CSS2DObject})=>{scene.remove(a.anim.avatar.group);a.label.element.remove();a.anim.avatar.group.traverse(o=>{if(o instanceof THREE.Mesh){o.geometry.dispose();for(const m of Array.isArray(o.material)?o.material:[o.material])m.dispose();}});};
 let dirty=true,previous='';controls.addEventListener('change',()=>{dirty=true;});const ro=new ResizeObserver(()=>{const w=el.clientWidth,h=el.clientHeight;if(!w||!h)return;camera.aspect=w/h;camera.updateProjectionMatrix();renderer.setSize(w,h);labels.setSize(w,h);dirty=true;});ro.observe(el);
 let frame=0,last=0;const tick=(now:number)=>{const dt=Math.min(.1,(now-last)/1000);if(now-last<(compact?100:65)){frame=requestAnimationFrame(tick);return;}last=now;const list=latest.current;const signature=JSON.stringify(list);if(signature!==previous){dirty=true;previous=signature;}for(const m of office.monitors){if(m?.material instanceof THREE.MeshStandardMaterial){m.material.emissiveIntensity=list.some(p=>p.working&&seats[p.role]===m.userData.deskIndex)?0.85:0;}}
 for(const [key,a] of agents)if(!list.some(p=>p.role===key)){disposeAvatar(a);agents.delete(key);}
 let moving=false;
 for(const p of list){
  const desk=roleDesk(p.role);if(!desk)continue;const role=roleIndex(p.role),seat=seatPosition(desk);let a=agents.get(p.role);
  if(!a){
   const avatar=buildAvatar(p.role==='sam'?'ceo':'researcher');const label=document.createElement('span');label.style.cssText='background:#253248df;color:white;padding:3px 7px;border-radius:6px;white-space:nowrap;font:600 11px system-ui';const tag=new CSS2DObject(label);tag.position.set(0,2.1,0);avatar.group.add(tag);scene.add(avatar.group);
   const visit=role%Math.max(1,restSpots.length)-1;
   avatar.group.position.set(seat.x,seat.y,seat.z);avatar.group.rotation.y=desk.facing+Math.PI;
   a={anim:{avatar,activity:p.working?'typing':'pool',ease:1,phase:role*.83},label:tag,working:p.working,goal:seat,rest:null,exiting:null,path:[],nextIdle:now+600+role*1300,nextPlan:0,visit,arrived:now};agents.set(p.role,a);dirty=true;
   animate(a.anim,now/1000,1);
  }
  const pos=a.anim.avatar.group.position;
  a.label.element.textContent=`${p.name} · ${officeAgentStatus(p)}`;a.label.element.style.background=p.working?'#17654be8':'#253248df';
  const close=(x:OfficePosition,y:OfficePosition)=>Math.abs(x.y-y.y)<.2&&Math.hypot(x.x-y.x,x.z-y.z)<.83;
  const occupied=(spot:FacilitySpot)=>[...agents.values()].some(other=>other!==a&&(close(other.goal,spot)||close(other.anim.avatar.group.position,spot)||[other.rest,other.exiting].some(held=>held&&(held.resource===spot.resource||close(held.approach,spot.approach)))));
  const held=[a.rest,a.exiting].filter((spot):spot is FacilitySpot=>!!spot);
  const leaving=held.find(spot=>spot.exemption&&!isWalkable(pos)&&facilityLocalSegment(pos,spot.approach,spot))??a.rest??a.exiting;
  const newRest=()=>{
   // Try one varied segment of the interleaved list, not every route at once.
   for(let j=1;j<=Math.min(6,restSpots.length);j++){const v=(a!.visit+j)%restSpots.length,spot=restSpots[v];if(near(spot,pos)||occupied(spot)||spot.activity===a!.rest?.activity)continue;
    const path=facilityWalkRoute(pos,spot,desk,held,spot);if(!path?.length)continue;a!.visit=v;a!.exiting=leaving;a!.rest=spot;a!.goal=spot;a!.path=path;a!.nextIdle=Infinity;return true;
   }a!.visit=(a!.visit+6)%Math.max(1,restSpots.length);return false;
  };
  if(p.working&&!near(a.goal,seat)&&(a.working!==p.working||now>=a.nextPlan)){
   const path=facilityWalkRoute(pos,seat,desk,held);if(path){a.path=path;a.goal=seat;a.exiting=leaving;a.rest=null;}else{a.path=[];a.nextPlan=now+1200;}
  }else if(!p.working&&(a.working||!a.path.length&&now>=a.nextIdle)){
   if(!newRest())a.nextIdle=now+3500+role*450;
  }
  a.working=p.working;
  if(a.path.length){
   // Move at a walking pace and rotate toward the next actual route segment.
   let distance=dt*(compact?1.8:1.55);
   while(distance>0&&a.path.length){const next=a.path[0],dx=next.x-pos.x,dy=next.y-pos.y,dz=next.z-pos.z,d=Math.hypot(dx,dy,dz);
    if(d>.001){const step=Math.min(d,distance),proposed={x:pos.x+dx/d*step,y:pos.y+dy/d*step,z:pos.z+dz/d*step};const others=[...agents.values()].filter(other=>other!==a).map(other=>other.anim.avatar.group.position);const safe=avoidOfficeBody(pos,proposed,others,role%2===0,next);if(!safe)break;
     // A short validated sidestep leaves the waypoint intact. The angle follows
     // the actual motion, not the desired route through a nearby body.
     a.anim.avatar.group.rotation.y=Math.atan2(safe.x-pos.x,safe.z-pos.z);pos.set(safe.x,safe.y,safe.z);distance-=step;
    }
    if(d<=.001||near(pos,next)){pos.set(next.x,next.y,next.z);a.path.shift();}
   }
   moving=true;dirty=true;
   if(a.exiting&&near(pos,a.exiting.approach))a.exiting=null;
   if(!a.path.length){a.exiting=null;a.arrived=now;a.nextIdle=now+leisureDwell(a.visit,role,a.rest?.activity??'idle');a.anim.avatar.group.rotation.y=near(pos,seat)?desk.facing+Math.PI:a.rest?.face??a.anim.avatar.group.rotation.y;}
  }
  // In-water travel uses the real swim pose, including when a task interrupts a
  // break. Never walk across the pool. At the destination one swimmer moves
  // gently along the existing lane and turns rather than swimming in place.
  if(!a.path.length&&!p.working&&a.rest?.activity==='swim'){
   const phase=(now-a.arrived)/1000*.33;pos.x=a.rest.x+Math.sin(phase)*1.3;pos.z=a.rest.z;a.anim.avatar.group.rotation.y=Math.cos(phase)>=0?Math.PI/2:-Math.PI/2;
  }
  const activity=inPoolWater(pos)?'swim':a.path.length?'walking':p.working&&near(pos,seat)?'typing':!p.working&&a.rest?a.rest.activity:near(pos,seat)?'pool':'idle';
  if(a.anim.activity!==activity){a.anim.activity=activity;a.anim.ease=0;dirty=true;}
  if(activity!=='idle'||dirty)animate(a.anim,now/1000,dt);
  if(activity!=='idle')moving=true;
 }
 controls.update();if(dirty||moving||list.some(p=>p.working)){renderer.render(scene,camera);labels.render(scene,camera);dirty=false;}frame=requestAnimationFrame(tick);};frame=requestAnimationFrame(tick);
 return()=>{cancelAnimationFrame(frame);ro.disconnect();controls.dispose();for(const a of agents.values())disposeAvatar(a);office.dispose();renderer.dispose();renderer.forceContextLoss();renderer.domElement.remove();labels.domElement.remove();};},[compact]);
 return <div ref={host} aria-label="Interactief driedimensionaal Hermes-kantoor" className="relative w-full overflow-hidden rounded-xl" style={{height:compact?'clamp(180px,30vh,330px)':'clamp(340px,56vh,660px)',background:'#c8d7e5'}}>{error&&<p className="p-4 text-slate-800">De 3D-weergave is niet beschikbaar. De echte agentstatus staat in het teamoverzicht.</p>}</div>;
}
