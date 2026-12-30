"use client";
import {useEffect,useRef,useState} from 'react';
import * as THREE from 'three';
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js';
import {CSS2DObject,CSS2DRenderer} from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import {buildOffice} from '@/lib/hermes-office/build';
import {buildAvatar} from '@/lib/hermes-office/avatar';
import {animate,type AnimAgent} from '@/lib/hermes-office/anim';
import {DESKS,deskSeatWorld,LEVEL_H} from '@/lib/hermes-office/layout';
import type {OfficePerson} from './HermesOffice';
const seats={sam:9,mail:0,betalingen:1,route:3,nieuws:6,onderzoek:2,ontwerp:7,schrijven:4,kwaliteit:5};
export default function HermesOfficeScene({people,compact=false}:{people:OfficePerson[];compact?:boolean}){
 const host=useRef<HTMLDivElement>(null),latest=useRef(people);latest.current=people;const [error,setError]=useState(false);
 useEffect(()=>{const el=host.current;if(!el)return;let renderer:THREE.WebGLRenderer;try{renderer=new THREE.WebGLRenderer({antialias:true,alpha:false})}catch{setError(true);return;}renderer.setPixelRatio(Math.min(window.devicePixelRatio,compact?1:1.5));renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.domElement.style.display='block';el.appendChild(renderer.domElement);
 const labels=new CSS2DRenderer();labels.domElement.style.cssText='position:absolute;inset:0;pointer-events:none;overflow:hidden';el.appendChild(labels.domElement);
 const scene=new THREE.Scene();scene.background=new THREE.Color(0xc8d7e5);const office=buildOffice(scene,12);office.healthGroup.visible=false;const camera=new THREE.PerspectiveCamera(45,1,.1,400);camera.position.set(14,44,55);const controls=new OrbitControls(camera,renderer.domElement);controls.target.set(0,1.5,-2);controls.enableDamping=true;controls.maxPolarAngle=Math.PI/2.35;controls.minDistance=10;controls.maxDistance=100;controls.update();
 const agents=new Map<string,{anim:AnimAgent;label:CSS2DObject;working:boolean}>();const disposeAvatar=(a:{anim:AnimAgent;label:CSS2DObject})=>{scene.remove(a.anim.avatar.group);a.label.element.remove();a.anim.avatar.group.traverse(o=>{if(o instanceof THREE.Mesh){o.geometry.dispose();for(const m of Array.isArray(o.material)?o.material:[o.material])m.dispose();}});};
 let dirty=true,previous='';controls.addEventListener('change',()=>{dirty=true;});const ro=new ResizeObserver(()=>{const w=el.clientWidth,h=el.clientHeight;if(!w||!h)return;camera.aspect=w/h;camera.updateProjectionMatrix();renderer.setSize(w,h);labels.setSize(w,h);dirty=true;});ro.observe(el);
 let frame=0,last=0;const tick=(now:number)=>{const dt=Math.min(.1,(now-last)/1000);if(now-last<(compact?100:65)){frame=requestAnimationFrame(tick);return;}last=now;const list=latest.current;const signature=JSON.stringify(list);if(signature!==previous){dirty=true;previous=signature;}for(const m of office.monitors){if(m?.material instanceof THREE.MeshStandardMaterial){m.material.emissiveIntensity=list.some(p=>p.working&&seats[p.role]===m.userData.deskIndex)?0.85:0;}}
 for(const [key,a] of agents)if(!list.some(p=>p.role===key)){disposeAvatar(a);agents.delete(key);}
 for(const p of list){const desk=DESKS.find(d=>d.index===seats[p.role]);if(!desk)continue;let a=agents.get(p.role);if(!a){const avatar=buildAvatar(p.role==='sam'?'ceo':'researcher');const label=document.createElement('span');label.style.cssText='background:#253248df;color:white;padding:3px 7px;border-radius:6px;white-space:nowrap;font:600 11px system-ui';const tag=new CSS2DObject(label);tag.position.set(0,2.1,0);avatar.group.add(tag);scene.add(avatar.group);a={anim:{avatar,activity:'idle',ease:1,phase:0},label:tag,working:false};agents.set(p.role,a);}a.label.element.textContent=`${p.name} · ${p.working?p.task||'Opdracht loopt':'In rust'}`;a.label.element.style.background=p.working?'#17654be8':'#253248df';const pos=deskSeatWorld(desk);a.anim.avatar.group.position.set(pos.x+(p.working?0:1.05),desk.level*LEVEL_H,pos.z);a.anim.avatar.group.rotation.y=desk.facing+Math.PI;a.anim.activity=p.working?'typing':'idle';if(p.working)animate(a.anim,now/1000,dt);else animate(a.anim,0,1);a.working=p.working;}
 controls.update();if(dirty||list.some(p=>p.working)){renderer.render(scene,camera);labels.render(scene,camera);dirty=false;}frame=requestAnimationFrame(tick);};frame=requestAnimationFrame(tick);
 return()=>{cancelAnimationFrame(frame);ro.disconnect();controls.dispose();for(const a of agents.values())disposeAvatar(a);office.dispose();renderer.dispose();renderer.forceContextLoss();renderer.domElement.remove();labels.domElement.remove();};},[compact]);
 return <div ref={host} aria-label="Interactief driedimensionaal Hermes-kantoor" className="relative w-full overflow-hidden rounded-xl" style={{height:compact?'clamp(180px,30vh,330px)':'clamp(340px,56vh,660px)',background:'#c8d7e5'}}>{error&&<p className="p-4 text-slate-800">De 3D-weergave is niet beschikbaar. De echte agentstatus staat in het teamoverzicht.</p>}</div>;
}
