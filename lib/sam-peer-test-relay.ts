// Ephemeral, owner-authenticated diagnostic only. Never persist or log frames.
export type PeerSocket={send:(s:string)=>void;close:(code?:number,reason?:string)=>void};
type Peer={socket:PeerSocket;role:'mac'|'phone';sent:boolean};
type Room={owner:string;id:string;peers:Peer[]};
const MAX=24000;
export function createPeerTestRelay(ttl=90000){
 let room:Room|null=null;let open=0;
 return function attach(owner:string,socket:PeerSocket){
  if(open>=2){socket.close(1008,'Test bezet');return {message:()=>{},close:()=>{}}}
  open++;let joined:Peer|null=null,closed=false;
  const close=()=>{if(closed)return;closed=true;clearTimeout(timer);open--;if(room&&joined&&room.peers.includes(joined)){const other=room.peers.find(p=>p!==joined);room=null;if(other)try{other.socket.close(1000,'Test afgelopen')}catch{}}};
  const reject=()=>{try{socket.close(1008,'Ongeldige test')}finally{close()}};
  const timer=setTimeout(()=>{try{socket.close(1000,'Test verlopen')}finally{close()}},ttl);
  return {close,message(raw:string){
   if(closed)return;if(raw.length>MAX)return reject();let m:any;try{m=JSON.parse(raw)}catch{return reject()}
   if(!joined){
    if(m?.type!=='join'||!['mac','phone'].includes(m.role)||typeof m.room!=='string'||!/^([A-Za-z0-9_-]{43})$/.test(m.room)||Object.keys(m).length!==3)return reject();
    if(room&&(room.owner!==owner||room.id!==m.room||room.peers.some(p=>p.role===m.role)))return reject();
    if(!room)room={owner,id:m.room,peers:[]};joined={socket,role:m.role,sent:false};room.peers.push(joined);
    if(room.peers.length===2)for(const p of room.peers)p.socket.send('{"type":"ready"}');return;
   }
   if(!room||room.peers.length!==2||joined.sent||m?.type!=='signal'||Object.keys(m).length!==2||typeof m.box!=='string'||!/^[-_A-Za-z0-9]+$/.test(m.box)||m.box.length<40||m.box.length>MAX-100)return reject();
   const other=room.peers.find(p=>p!==joined);if(!other||(joined.role==='phone'&&!other.sent))return reject();joined.sent=true;other.socket.send(JSON.stringify({type:'signal',box:m.box}));
  }};
 };
}
