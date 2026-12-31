/** Pure visual walking routes. True work status is supplied by the caller;
 * nothing in this module starts or simulates an assignment. The real layout
 * footprints cover the walls, furniture, pool and floor bounds. */
import {DESKS,FOOTPRINTS,LEVEL_BOUNDS,LEVEL_H,STAIR_FOOT,STAIR_TOP,STAIRS,STAIR_FLIGHT_TOP,deskSeatWorld,roomById,IDLE_SPOTS,POOL,type IdleActivity,type Desk} from './layout';
export type OfficePosition={x:number;y:number;z:number};
export type RestSpot=OfficePosition&{face:number;zone:string};
const STEP=.4, R=.27, MIN_X=-28, MIN_Z=-21, NX=141, NZ=106;
const idx=(ix:number,iz:number)=>iz*NX+ix;
type Floor=0|1;
const level=(p:OfficePosition):Floor=>p.y>=LEVEL_H/2?1:0;
const point=(x:number,z:number,l:Floor):OfficePosition=>({x,y:l*LEVEL_H,z});
const obstacle=FOOTPRINTS.filter(f=>f.h>.08);
const NO_EXEMPTIONS:ReadonlySet<string>=new Set();
const same=(a:OfficePosition,b:OfficePosition)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z)<.02;
export function isWalkable(p:OfficePosition,ignore:ReadonlySet<string>=NO_EXEMPTIONS):boolean{
 const l=level(p),b=LEVEL_BOUNDS[l];
 if(p.x<b.x1+R||p.x>b.x2-R||p.z<b.z1+R||p.z>b.z2-R)return false;
 // The ground route never cuts under or through the stair flight. Only the
 // explicitly connected climb path uses the narrow actual stair surface.
 if(l===0&&p.x>=STAIRS.x1-R&&p.x<=STAIRS.x2+R&&p.z>=STAIRS.z1-R&&p.z<=STAIRS.z2+R)return false;
 return !obstacle.some(f=>f.level===l&&!ignore.has(f.id)&&Math.abs(p.x-f.x)<f.hw+R&&Math.abs(p.z-f.z)<f.hd+R);
}
function clear(a:OfficePosition,b:OfficePosition,ignore?:ReadonlySet<string>){
 if(a.y!==b.y)return false;const n=Math.max(1,Math.ceil(Math.hypot(a.x-b.x,a.z-b.z)/.12));
 for(let i=0;i<=n;i++){const f=i/n;if(!isWalkable({x:a.x+(b.x-a.x)*f,y:a.y,z:a.z+(b.z-a.z)*f},ignore))return false;}return true;
}
let grids:[Uint8Array,Uint8Array]|undefined;
function grid(l:Floor){
 if(!grids){grids=[new Uint8Array(NX*NZ),new Uint8Array(NX*NZ)];for(const k of [0,1] as const)for(let z=0;z<NZ;z++)for(let x=0;x<NX;x++)grids[k][idx(x,z)]=Number(isWalkable(point(MIN_X+x*STEP,MIN_Z+z*STEP,k)));}
 return grids[l];
}
const fromIndex=(i:number,l:Floor)=>point(MIN_X+(i%NX)*STEP,MIN_Z+Math.floor(i/NX)*STEP,l);
function near(p:OfficePosition,radius=2.4,exactConnection=false){
 const l=level(p),g=grid(l),cx=Math.round((p.x-MIN_X)/STEP),cz=Math.round((p.z-MIN_Z)/STEP),r=Math.ceil(radius/STEP);let best=-1,dist=Infinity;
 for(let z=Math.max(0,cz-r);z<=Math.min(NZ-1,cz+r);z++)for(let x=Math.max(0,cx-r);x<=Math.min(NX-1,cx+r);x++){
  const i=idx(x,z);if(!g[i])continue;const q=fromIndex(i,l),d=Math.hypot(q.x-p.x,q.z-p.z);if(d>radius||d>=dist||exactConnection&&!clear(p,q))continue;best=i;dist=d;}
 return best;
}
function horizontal(a:OfficePosition,b:OfficePosition):OfficePosition[]|null{
 if(a.y!==b.y||!isWalkable(a)||!isWalkable(b))return null;if(clear(a,b))return same(a,b)?[]:[b];
 const l=level(a),g=grid(l),start=near(a,1.2,true),end=near(b,1.2,true);if(start<0||end<0)return null;
 const prev=new Int32Array(g.length).fill(-1),q=new Int32Array(g.length);let head=0,tail=0;prev[start]=start;q[tail++]=start;
 while(head<tail&&prev[end]===-1){
  const cur=q[head++],x=cur%NX,z=Math.floor(cur/NX);
  const neighbors=[x>0?cur-1:-1,x<NX-1?cur+1:-1,z>0?cur-NX:-1,z<NZ-1?cur+NX:-1];
  for(const n of neighbors){if(n<0||!g[n]||prev[n]!==-1)continue;if(!clear(fromIndex(cur,l),fromIndex(n,l)))continue;prev[n]=cur;q[tail++]=n;}
 }
 if(prev[end]===-1)return null;
 const reverse:OfficePosition[]=[];for(let i=end;;i=prev[i]){reverse.push(fromIndex(i,l));if(i===start)break;}
 const path=[...reverse.reverse(),b];const smooth:OfficePosition[]=[];let last=a;
 // Keep only corners whose *entire* segment clears the expanded footprints.
 for(let i=0;i<path.length;){let next=i;while(next+1<path.length&&clear(last,path[next+1]))next++;if(!same(last,path[next]))smooth.push(path[next]);last=path[next];i=next+1;}
 return smooth;
}
const lower=point(STAIR_FOOT.x,STAIR_FOOT.z,0),upper=point(STAIR_TOP.x,STAIR_TOP.z,1);
const flight:OfficePosition[]=[point(STAIR_FOOT.x,STAIRS.z2,0),point(STAIR_TOP.x,STAIR_FLIGHT_TOP,1),upper];
export function walkRoute(a:OfficePosition,b:OfficePosition):OfficePosition[]|null{
 if(a.y===b.y)return horizontal(a,b);
 if(a.y!==0&&a.y!==LEVEL_H)return null;
 if(b.y!==0&&b.y!==LEVEL_H)return null;
 const up=a.y===0,start=up?lower:upper,end=up?upper:lower;
 const first=horizontal(a,start),last=horizontal(end,b);if(!first||!last)return null;
 return [...first,...(up?flight:[...flight.slice(0,-1).reverse(),lower]),...last];
}
export function deskApproach(desk:Desk):OfficePosition|null{
 const seat=deskSeatWorld(desk),p=point(seat.x,seat.z,desk.level);
 const ignored=new Set(desk.level===1?['ceo-desk','ceo-chair']:[`desk-${desk.index}`,`chair-${desk.index}`]);
 const a=desk.facing;for(const angle of [0,Math.PI/2,-Math.PI/2,Math.PI/4,-Math.PI/4])for(const dist of [.7,1,1.3,1.6]){
  const candidate=point(p.x+Math.sin(a+angle)*dist,p.z+Math.cos(a+angle)*dist,desk.level);
  if(isWalkable(candidate)&&clear(p,candidate,ignored))return candidate;
 }return null;
}
export function seatPosition(desk:Desk){const s=deskSeatWorld(desk);return point(s.x,s.z,desk.level);}
export function roleRoute(from:OfficePosition,to:OfficePosition,desk:Desk):OfficePosition[]|null{
 const seat=seatPosition(desk),anchor=deskApproach(desk);if(!anchor)return null;
 const atSeat=same(from,seat),toSeat=same(to,seat);
 let start=from,pre:OfficePosition[]=[];
 if(atSeat||!isWalkable(from)&&from.y===seat.y&&Math.hypot(from.x-seat.x,from.z-seat.z)<1.7){start=anchor;pre=[anchor];}
 if(from.y>0&&from.y<LEVEL_H){
  // A state change halfway up the actual stair continues to an endpoint.
  if(to.y===0){pre=[flight[0],lower];start=lower;}else{pre=[flight[1],upper];start=upper;}
 }
 const path=walkRoute(start,toSeat?anchor:to);if(!path)return null;
 return [...pre,...path,...(toSeat?[seat]:[])];
}
let restCache:RestSpot[]|undefined;
export function officeRestSpots():RestSpot[]{
 if(restCache)return restCache;
 const seeds:Array<{room:string;dx:number;dz:number;face:number}>=[
  {room:'pantry',dx:-2,dz:-2,face:Math.PI/2},{room:'leisure',dx:-2,dz:1,face:0},
  {room:'courtyard',dx:9,dz:10,face:-Math.PI/2},{room:'terrace',dx:18,dz:0,face:Math.PI},
  {room:'lobby',dx:5,dz:0,face:Math.PI},{room:'courtyard',dx:-10,dz:10,face:Math.PI/2},
  {room:'pantry',dx:-1,dz:6,face:Math.PI/2},{room:'leisure',dx:3,dz:-4,face:0},
  {room:'corridor1',dx:10,dz:0,face:Math.PI},{room:'terrace',dx:-8,dz:0,face:Math.PI},
  {room:'corridor1',dx:1,dz:0,face:Math.PI},{room:'courtyard',dx:10,dz:2,face:-Math.PI/2}
 ];
 restCache=[];for(const seed of seeds){const room=roomById(seed.room);if(!room)continue;const p=point((room.x1+room.x2)/2+seed.dx,(room.z1+room.z2)/2+seed.dz,room.level);const i=near(p,3);if(i<0)continue;const q=fromIndex(i,room.level);
  if(q.x<=room.x1+R||q.x>=room.x2-R||q.z<=room.z1+R||q.z>=room.z2-R||restCache.some(s=>same(s,q)))continue;
  // Only destinations accessible from the actual ground-floor office doors.
  if(!walkRoute(lower,q))continue;
  restCache.push({...q,face:seed.face,zone:seed.room});}
 return restCache;
}
/** One exact existing amenity pose and its ordinary floor approach. Only the
 * final local segment may cross that station's footprint. Pool entry uses the
 * actual built ladder on the east edge, never a shortcut across the water. */
export type FacilitySpot=OfficePosition&{id:string;face:number;activity:IdleActivity;approach:OfficePosition;exemption:string|null;resource:string};
let facilities:FacilitySpot[]|undefined;
export function officeFacilitySpots():FacilitySpot[]{
 if(facilities)return facilities;
 const byActivity=new Map<IdleActivity,FacilitySpot[]>();
 for(const [index,s] of IDLE_SPOTS.entries()){
  // Informal leisure only: don't simulate meetings, occupy others' desks,
  // or apply a standing pose to a real seat.
  if(s.act==='meeting'||s.act==='idle'&&s.seated)continue;
  if(s.water&&s.x!==1.5)continue; // one swimmer and one ladder, no intersecting lanes
  const p=point(s.x,s.z,s.level);let exemption:string|null=null,approach=p;
  if(!isWalkable(p)){
   const hits=obstacle.filter(f=>f.level===s.level&&Math.abs(p.x-f.x)<f.hw+R&&Math.abs(p.z-f.z)<f.hd+R);
   if(hits.length!==1)continue;const f=hits[0];
   if(s.water?f.id!=='pool-basin':s.bench?f.id!=='gym-rack':!s.seated||!(f.kind==='seat'||s.act==='racing'&&f.id.startsWith('lounge-racing-')))continue;
   exemption=f.id;const ignore=new Set([f.id]);
   if(s.water){approach=point(POOL.x+POOL.w/2+.6,POOL.z,0);if(!isWalkable(approach)||!clear(p,approach,ignore))continue;}
   else{
    const candidates:OfficePosition[]=[];
    for(const angle of [Math.PI,Math.PI/2,-Math.PI/2,0,Math.PI*3/4,-Math.PI*3/4,Math.PI/4,-Math.PI/4])for(const d of [.65,.85,1.05,1.3,1.55,1.8]){
     const q=point(p.x+Math.sin(s.face+angle)*d,p.z+Math.cos(s.face+angle)*d,s.level);
     if(isWalkable(q)&&clear(p,q,ignore))candidates.push(q);
    }
    if(!candidates.length)continue;approach=candidates[0];
   }
  }
  const resource=s.water?'pool-ladder':s.act==='barbell'||s.act==='benchpress'?'gym-rack':exemption??`spot-${index}`;
  const list=byActivity.get(s.act)??[];
  // Limit each activity's options; don't build a path per dining chair or
  // bias all agents to the largest room. Actual routing is on demand.
  if(list.length<4){list.push({...p,id:`facility-${index}`,face:s.face,activity:s.act,approach,exemption,resource});byActivity.set(s.act,list)}
 }
 const preferred:IdleActivity[]=['swim','barbell','eat','racing','pool','dumbbell','bowling','coffee','recline','pullup','dart','sofa','bbq','benchpress','muscleup','garden','idle','read'];
 facilities=[];for(let i=0;i<4;i++)for(const act of preferred){const spot=byActivity.get(act)?.[i];if(spot)facilities.push(spot)}return facilities;
}
export function facilityWalkRoute(from:OfficePosition,to:OfficePosition,desk:Desk,held:readonly FacilitySpot[]=[],target?:FacilitySpot):OfficePosition[]|null{
 let start=from;const head:OfficePosition[]=[];
 // A change of actual work state can occur halfway through settling into
 // a bench, seat, or the water. Leave via that exact protected approach.
 if(!isWalkable(from))for(const spot of held){if(spot.exemption&&clear(from,spot.approach,new Set([spot.exemption]))){start=spot.approach;head.push(start);break}}
 // Ground section of the real stair is intentionally absent from the grid.
 // Finish that short section before changing destinations.
 if(start.y===0&&!isWalkable(start)&&Math.abs(start.x-STAIR_FOOT.x)<.03&&start.z>=Math.min(STAIRS.z2,lower.z)-.03&&start.z<=Math.max(STAIRS.z2,lower.z)+.03){start=lower;head.push(lower)}
 const dest=target?.approach??to;const path=roleRoute(start,dest,desk);if(!path)return null;
 return [...head,...path,...(target&&!same(target,target.approach)?[to]:[])];
}
/** Local steering may sidestep another avatar only on ordinary validated
 * floor. The static route remains the authority: never detour through a wall,
 * equipment, water or stair. A narrow passage simply yields. */
export function avoidOfficeBody(from:OfficePosition,next:OfficePosition,others:readonly OfficePosition[],right:boolean,waypoint:OfficePosition=next):OfficePosition|null{
 const safe=(p:OfficePosition)=>others.every(other=>Math.abs(p.y-other.y)>.6||Math.hypot(p.x-other.x,p.z-other.z)>=.54);
 if(safe(next))return next;
 if(from.y!==next.y||!isWalkable(from)||!isWalkable(next))return null;
 const dx=next.x-from.x,dz=next.z-from.z,d=Math.hypot(dx,dz);if(d<.001)return null;
 const dir=right?1:-1;
 for(const sign of [dir,-dir]){const p={x:from.x-dz*sign,y:from.y,z:from.z+dx*sign};if(safe(p)&&clear(from,p)&&clear(p,waypoint))return p;}
 return null;
}
export function facilityLocalSegment(a:OfficePosition,b:OfficePosition,spot:FacilitySpot){return clear(a,b,spot.exemption?new Set([spot.exemption]):undefined)}
export function inPoolWater(p:OfficePosition){return p.y===0&&Math.abs(p.x-POOL.x)<POOL.w/2&&Math.abs(p.z-POOL.z)<POOL.d/2}
export function leisureDwell(visit:number,role:number,activity:IdleActivity){const varied=((visit*17+role*31)%23+23)%23;return (activity==='swim'?22:activity==='eat'||activity==='recline'?27:activity==='idle'?9:15)*1000+varied*1000;}
export const OFFICE_DESK_ROLES={sam:9,mail:0,betalingen:1,route:3,nieuws:6,onderzoek:2,ontwerp:7,schrijven:4,kwaliteit:5} as const;
export type OfficeRole=keyof typeof OFFICE_DESK_ROLES;
export const roleIndex=(r:OfficeRole)=>Object.keys(OFFICE_DESK_ROLES).indexOf(r);
export function roleDesk(r:OfficeRole){return DESKS.find(d=>d.index===OFFICE_DESK_ROLES[r])!;}
