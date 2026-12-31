import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
registerHooks({resolve(s,c,next){if(c.parentURL?.includes('/lib/hermes-office/')&&s.startsWith('.')&&!s.endsWith('.ts'))return next(s+'.ts',c);return next(s,c)}});
const {officeRestSpots,roleDesk,roleRoute,seatPosition,deskApproach,OFFICE_DESK_ROLES,isWalkable,walkRoute}=await import('../lib/hermes-office/navigation.ts');
const {LEVEL_H,STAIR_FOOT,STAIR_TOP,STAIRS,STAIR_FLIGHT_TOP}=await import('../lib/hermes-office/layout.ts');
const spots=officeRestSpots();assert(spots.length>=9);assert(spots.filter(s=>s.x>14&&s.y===0).length>=4);assert(spots.some(s=>s.zone==='pantry'));assert(spots.some(s=>s.zone==='leisure'));assert(spots.some(s=>s.x<0));assert(spots.some(s=>s.y===LEVEL_H));
assert(spots.every(s=>isWalkable(s)));assert(!isWalkable({x:0,y:0,z:4}),'pool basin not walkable');
assert(!isWalkable({x:0,y:LEVEL_H,z:5}),'upper floor has no courtyard surface');
function check(a,b){
 if(a.y!==b.y){assert(Math.abs(a.x-STAIR_FOOT.x)<.001&&Math.abs(b.x-STAIR_TOP.x)<.001);assert(Math.min(a.z,b.z)>=STAIRS.z1-.001&&Math.max(a.z,b.z)<=STAIRS.z2+.001);return;}
 // The few exact staircase landings share endpoints with the ordinary
 // routes but deliberately bypass the stair footprint on the ground.
 if(Math.abs(a.x-STAIR_FOOT.x)<.001&&Math.abs(b.x-STAIR_FOOT.x)<.001&&Math.min(a.z,b.z)>=STAIRS.z1-.001&&Math.max(a.z,b.z)<=STAIR_FOOT.z+.001)return;
 const n=Math.max(1,Math.ceil(Math.hypot(a.x-b.x,a.z-b.z)/.13));
 for(let k=0;k<=n;k++){const t=k/n,p={x:a.x+(b.x-a.x)*t,y:a.y,z:a.z+(b.z-a.z)*t};assert(isWalkable(p),JSON.stringify({a,b,p}));}
}
for(const [i,role] of Object.keys(OFFICE_DESK_ROLES).entries()){
 const d=roleDesk(role),seat=seatPosition(d),anchor=deskApproach(d);assert(anchor,role);assert(isWalkable(anchor));
 const target=spots[i];
 const outward=roleRoute(seat,target,d);assert(outward?.length,role);assert.deepEqual(outward[0],anchor);
 const inbound=roleRoute(target,seat,d);assert(inbound?.length,role);assert.deepEqual(inbound.at(-1),seat);
 for(let j=1;j<outward.length;j++)check(outward[j-1],outward[j]);
 let prior=target;for(const p of inbound.slice(0,-1)){check(prior,p);prior=p;}
}
const right=spots.find(s=>s.zone==='pantry'),upper=spots.find(s=>s.y===LEVEL_H);assert(right&&upper);
for(const [a,b] of [[right,upper],[upper,right]]){const path=walkRoute(a,b);assert(path?.some(p=>p.y!==a.y));let prior=a;for(const p of path){check(prior,p);prior=p;}}
console.log('Office: all nine real desks can move to and from distributed rest zones; both wings, stairs, pool and floor bounds checked.');

// Same live scheduler primitives used by HermesOfficeScene: an idle agent
// reaches exact model geometry, and a real work signal cancels that visit.
const {officeFacilitySpots,facilityWalkRoute,facilityLocalSegment,inPoolWater,leisureDwell,avoidOfficeBody}=await import('../lib/hermes-office/navigation.ts');
const activities=officeFacilitySpots(),needed=['swim','barbell','eat','racing','pool','dumbbell','coffee','recline','pullup','dart','sofa','bbq','benchpress'];assert(needed.every(a=>activities.some(s=>s.activity===a)));
const d=roleDesk('sam'),seat=seatPosition(d);
for(const activity of needed){const s=activities.find(s=>s.activity===activity);assert(isWalkable(s.approach));assert(facilityLocalSegment(s.approach,s,s));const go=facilityWalkRoute(seat,s,d,[],s);assert(go?.length,activity+' reachable');assert.deepEqual([go.at(-1).x,go.at(-1).y,go.at(-1).z],[s.x,s.y,s.z]);const work=facilityWalkRoute(s,seat,d,[s]);assert(work?.length,activity+' immediate work return');assert.deepEqual(work.at(-1),seat);if(s.exemption){assert.deepEqual(work[0],s.approach);const mid={x:(s.x+s.approach.x)/2,y:s.y,z:(s.z+s.approach.z)/2};assert(facilityWalkRoute(mid,seat,d,[s])?.length,activity+' interrupted entry');assert(!isWalkable(s));}assert(leisureDwell(1,1,activity)!==leisureDwell(2,1,activity));}
const swim=activities.find(s=>s.activity==='swim');assert(inPoolWater(swim));assert(!inPoolWater(swim.approach));assert(!facilityWalkRoute(swim,seat,d,[]),'no arbitrary basin escape without exact station');
const open=activities.find(s=>s.activity==='idle'&&isWalkable(s));assert(open);const a={x:open.x,y:open.y,z:open.z},b={x:a.x+.1,y:a.y,z:a.z};assert.deepEqual(avoidOfficeBody(a,b,[],true),b);assert.equal(avoidOfficeBody(a,b,[b],true),null);assert.equal(avoidOfficeBody(swim,{x:swim.x+.1,y:swim.y,z:swim.z},[{x:swim.x+.1,y:swim.y,z:swim.z}],true),null);
console.log('Real leisure stations: thirteen distinct poses, exact safe arrival/egress, interrupted entry returns to actual desk, pool ladder and nearby body checked.');

// The production avatar rig itself must play those existing poses and shed
// its held leisure equipment when the real status returns to work.
const {buildAvatar}=await import('../lib/hermes-office/avatar.ts');const {animate}=await import('../lib/hermes-office/anim.ts');const avatar=buildAvatar('researcher');
const anim={avatar,activity:'idle',ease:1,phase:.42};for(const activity of needed){anim.activity=activity;anim.ease=1;animate(anim,1.5,.1);assert(Number.isFinite(avatar.hips.position.y));if(activity==='barbell'||activity==='benchpress')assert(avatar.held.barbell.visible);if(activity==='dumbbell')assert(avatar.held.dumbbells.every(x=>x.visible));anim.activity='walking';animate(anim,2,.1);assert(!avatar.held.barbell.visible&&!avatar.held.dumbbells.some(x=>x.visible)&&!avatar.held.burger.visible&&!avatar.held.pizza.visible);assert.equal(avatar.waist.rotation.x,0);anim.activity='typing';animate(anim,2.1,.1);assert(Number.isFinite(avatar.hips.position.y));}
console.log('Production Three.js avatar switches leisure equipment/poses to walking and typing without retaining leisure props.');
