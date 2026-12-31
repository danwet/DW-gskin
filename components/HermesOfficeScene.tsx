"use client";
import {useEffect,useRef,useState} from 'react';
import * as THREE from 'three';
import {maakKantoorCamera} from '@/lib/hermes-office/camera';
import {CSS2DObject,CSS2DRenderer} from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import {buildOffice} from '@/lib/hermes-office/build';
import {buildAvatar} from '@/lib/hermes-office/avatar';
import {animate,type AnimAgent} from '@/lib/hermes-office/anim';
import {OFFICE_DESK_ROLES,officeRestSpots,roleDesk,roleIndex,roleRoute,seatPosition,type OfficePosition,type RestSpot} from '@/lib/hermes-office/navigation';
import type {OfficePerson} from './HermesOffice';
const seats=OFFICE_DESK_ROLES;
const near=(a:OfficePosition,b:OfficePosition)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z)<.03;
type VisualAgent={anim:AnimAgent;label:CSS2DObject;working:boolean;goal:OfficePosition;rest:RestSpot;path:OfficePosition[];nextIdle:number;visit:number};
export default function HermesOfficeScene({people,compact=false}:{people:OfficePerson[];compact?:boolean}){
 const host=useRef<HTMLDivElement>(null),latest=useRef(people);latest.current=people;const [error,setError]=useState(false);
 useEffect(()=>{const el=host.current;if(!el)return;let renderer:THREE.WebGLRenderer;try{renderer=new THREE.WebGLRenderer({antialias:true,alpha:false})}catch{setError(true);return;}renderer.setPixelRatio(Math.min(window.devicePixelRatio,compact?1:1.5));renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.domElement.style.display='block';el.appendChild(renderer.domElement);
 const labels=new CSS2DRenderer();labels.domElement.style.cssText='position:absolute;inset:0;pointer-events:none;overflow:hidden';el.appendChild(labels.domElement);
 const scene=new THREE.Scene();scene.background=new THREE.Color(0xc8d7e5);const office=buildOffice(scene,12);office.healthGroup.visible=false;const camera=new THREE.PerspectiveCamera(45,1,.1,400);camera.position.set(14,44,55);const controls=maakKantoorCamera(camera,renderer.domElement);
 const agents=new Map<string,VisualAgent>();const restSpots=officeRestSpots();const disposeAvatar=(a:{anim:AnimAgent;label:CSS2DObject})=>{scene.remove(a.anim.avatar.group);a.label.element.remove();a.anim.avatar.group.traverse(o=>{if(o instanceof THREE.Mesh){o.geometry.dispose();for(const m of Array.isArray(o.material)?o.material:[o.material])m.dispose();}});};
 let dirty=true,previous='';controls.addEventListener('change',()=>{dirty=true;});const ro=new ResizeObserver(()=>{const w=el.clientWidth,h=el.clientHeight;if(!w||!h)return;camera.aspect=w/h;camera.updateProjectionMatrix();renderer.setSize(w,h);labels.setSize(w,h);dirty=true;});ro.observe(el);
 let frame=0,last=0;const tick=(now:number)=>{const dt=Math.min(.1,(now-last)/1000);if(now-last<(compact?100:65)){frame=requestAnimationFrame(tick);return;}last=now;const list=latest.current;const signature=JSON.stringify(list);if(signature!==previous){dirty=true;previous=signature;}for(const m of office.monitors){if(m?.material instanceof THREE.MeshStandardMaterial){m.material.emissiveIntensity=list.some(p=>p.working&&seats[p.role]===m.userData.deskIndex)?0.85:0;}}
 for(const [key,a] of agents)if(!list.some(p=>p.role===key)){disposeAvatar(a);agents.delete(key);}
 let moving=false;
 for(const p of list){
  const desk=roleDesk(p.role);if(!desk)continue;const role=roleIndex(p.role),seat=seatPosition(desk);let a=agents.get(p.role);
  if(!a){
   const avatar=buildAvatar(p.role==='sam'?'ceo':'researcher');const label=document.createElement('span');label.style.cssText='background:#253248df;color:white;padding:3px 7px;border-radius:6px;white-space:nowrap;font:600 11px system-ui';const tag=new CSS2DObject(label);tag.position.set(0,2.1,0);avatar.group.add(tag);scene.add(avatar.group);
   const visit=role%Math.max(1,restSpots.length),rest=restSpots[visit]??{...seat,face:desk.facing+Math.PI,zone:'bureau'};
   const initial=p.working?seat:rest;
   avatar.group.position.set(initial.x,initial.y,initial.z);avatar.group.rotation.y=p.working?desk.facing+Math.PI:rest.face;
   a={anim:{avatar,activity:p.working?'typing':'idle',ease:1,phase:role*.83},label:tag,working:p.working,goal:initial,rest,path:[],nextIdle:now+12000+role*2300,visit};agents.set(p.role,a);dirty=true;
   animate(a.anim,now/1000,1);
  }
  const pos=a.anim.avatar.group.position;
  a.label.element.textContent=`${p.name} · ${p.working?p.task||'Opdracht loopt':'In rust'}`;a.label.element.style.background=p.working?'#17654be8':'#253248df';
  const occupied=(spot:OfficePosition)=>[...agents.values()].some(other=>other!==a&&(near(other.goal,spot)||near(other.anim.avatar.group.position,spot)));
  const newRest=()=>{
   for(let j=1;j<=restSpots.length;j++){const v=(a!.visit+j)%restSpots.length,spot=restSpots[v];if(near(spot,pos)||occupied(spot))continue;
    const path=roleRoute(pos,spot,desk);if(!path)continue;a!.visit=v;a!.rest=spot;a!.goal=spot;a!.path=path;a!.nextIdle=now+18000+role%4*3900;return true;
   }return false;
  };
  if(p.working&&!near(a.goal,seat)){
   const path=roleRoute(pos,seat,desk);if(path){a.path=path;a.goal=seat;}
  }else if(!p.working&&(a.working||near(a.goal,seat)||!a.path.length&&now>=a.nextIdle)){
   if(!newRest())a.nextIdle=now+10000+role*900;
  }
  a.working=p.working;
  if(a.path.length){
   // Move at a walking pace and rotate toward the next actual route segment.
   let distance=dt*(compact?1.8:1.55);
   while(distance>0&&a.path.length){const next=a.path[0],dx=next.x-pos.x,dy=next.y-pos.y,dz=next.z-pos.z,d=Math.hypot(dx,dy,dz);
    if(d>.001){a.anim.avatar.group.rotation.y=Math.atan2(dx,dz);const step=Math.min(d,distance);pos.set(pos.x+dx/d*step,pos.y+dy/d*step,pos.z+dz/d*step);distance-=step;}
    if(d<=.001||near(pos,next)){pos.set(next.x,next.y,next.z);a.path.shift();}
   }
   moving=true;dirty=true;
   if(!a.path.length){a.nextIdle=now+18000+role%4*3900;a.anim.avatar.group.rotation.y=p.working&&near(pos,seat)?desk.facing+Math.PI:a.rest.face;}
  }
  const activity=a.path.length?'walking':p.working&&near(pos,seat)?'typing':'idle';
  if(a.anim.activity!==activity){a.anim.activity=activity;a.anim.ease=0;dirty=true;}
  if(activity!=='idle'||dirty)animate(a.anim,now/1000,dt);
 }
 controls.update();if(dirty||moving||list.some(p=>p.working)){renderer.render(scene,camera);labels.render(scene,camera);dirty=false;}frame=requestAnimationFrame(tick);};frame=requestAnimationFrame(tick);
 return()=>{cancelAnimationFrame(frame);ro.disconnect();controls.dispose();for(const a of agents.values())disposeAvatar(a);office.dispose();renderer.dispose();renderer.forceContextLoss();renderer.domElement.remove();labels.domElement.remove();};},[compact]);
 return <div ref={host} aria-label="Interactief driedimensionaal Hermes-kantoor" className="relative w-full overflow-hidden rounded-xl" style={{height:compact?'clamp(180px,30vh,330px)':'clamp(340px,56vh,660px)',background:'#c8d7e5'}}>{error&&<p className="p-4 text-slate-800">De 3D-weergave is niet beschikbaar. De echte agentstatus staat in het teamoverzicht.</p>}</div>;
}
