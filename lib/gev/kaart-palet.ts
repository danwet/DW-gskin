/** Explicit per-account street-map look. No network, server settings or automatic default change. */
export type KaartPaletId='01'|'02'|'03'|'04'|'05'|'06'|'08';
export type KaartPaletKleuren=Readonly<Record<'land'|'water'|'park'|'block'|'block2'|'minor'|'road'|'artery'|'place',string>>;
export type KaartPalet=Readonly<{id:KaartPaletId;naam:string;omschrijving:string;licht:KaartPaletKleuren;donker:KaartPaletKleuren}>;
export const KAART_PALETTEN:readonly KaartPalet[]=[
  {
    "id": "01",
    "naam": "Noordzee",
    "omschrijving": "Koel grijs, zacht zeeblauw en gedempt groen",
    "licht": {
      "land": "#dfe4e2",
      "water": "#98b2c1",
      "park": "#b8cbb8",
      "block": "#d0d8d4",
      "block2": "#c8d0ce",
      "minor": "#edf0ed",
      "road": "#faf9f5",
      "artery": "#e6d5bd",
      "place": "#596b73"
    },
    "donker": {
      "land": "#343d41",
      "water": "#2d4d5b",
      "park": "#354e46",
      "block": "#424e50",
      "block2": "#3a4648",
      "minor": "#53636a",
      "road": "#76868b",
      "artery": "#9b9e91",
      "place": "#bdc9cb"
    }
  },
  {
    "id": "02",
    "naam": "Lavendelmist",
    "omschrijving": "Zacht steenlila, blauw water en natuurlijk groen",
    "licht": {
      "land": "#e6e3e7",
      "water": "#a0b7cb",
      "park": "#c1cfbc",
      "block": "#d9d5df",
      "block2": "#cfccd6",
      "minor": "#f0edf1",
      "road": "#faf9fb",
      "artery": "#e1d3c6",
      "place": "#656479"
    },
    "donker": {
      "land": "#35343f",
      "water": "#344b61",
      "park": "#3d5047",
      "block": "#44414f",
      "block2": "#3c3948",
      "minor": "#5a5869",
      "road": "#79798a",
      "artery": "#a09b9a",
      "place": "#c7c4d5"
    }
  },
  {
    "id": "03",
    "naam": "Duingras",
    "omschrijving": "Warm zand, duingroen en verweerd zeegroen",
    "licht": {
      "land": "#e7e4d9",
      "water": "#a0b6b5",
      "park": "#b6c6a5",
      "block": "#d7d4c6",
      "block2": "#cfccbe",
      "minor": "#f0ede4",
      "road": "#fffdf4",
      "artery": "#e8c99e",
      "place": "#66695e"
    },
    "donker": {
      "land": "#3d3b35",
      "water": "#354b4e",
      "park": "#43533b",
      "block": "#494840",
      "block2": "#414239",
      "minor": "#625f54",
      "road": "#898476",
      "artery": "#a99b7c",
      "place": "#c6c7b5"
    }
  },
  {
    "id": "04",
    "naam": "Grafiet & petrol",
    "omschrijving": "Mineraal grijs, koel petrol en heldere straatlijnen",
    "licht": {
      "land": "#e0e3e4",
      "water": "#82adb6",
      "park": "#a9c1b2",
      "block": "#cfd5d6",
      "block2": "#c3cdce",
      "minor": "#edf1f1",
      "road": "#fcfdfc",
      "artery": "#cbd5d3",
      "place": "#50656d"
    },
    "donker": {
      "land": "#2b3439",
      "water": "#244d55",
      "park": "#334e44",
      "block": "#3c484e",
      "block2": "#344148",
      "minor": "#4d626a",
      "road": "#778a92",
      "artery": "#96aaaa",
      "place": "#bacfd3"
    }
  },
  {
    "id": "05",
    "naam": "Porselein & avondblauw",
    "omschrijving": "Warm porselein, gedempt kobaltblauw en olijfgroen",
    "licht": {
      "land": "#ece7e1",
      "water": "#94adc7",
      "park": "#c4cfb9",
      "block": "#dfd7d0",
      "block2": "#d7cec9",
      "minor": "#f5efea",
      "road": "#fffefa",
      "artery": "#e8c9b7",
      "place": "#6b6470"
    },
    "donker": {
      "land": "#39343b",
      "water": "#333f59",
      "park": "#414c41",
      "block": "#4a444d",
      "block2": "#413d47",
      "minor": "#605862",
      "road": "#857e8d",
      "artery": "#a38f87",
      "place": "#cbc1cf"
    }
  },
  {
    "id": "06",
    "naam": "Grijs & paarse hoofdwegen",
    "omschrijving": "Volledig neutrale basis, inktpaarse hoofdwegen en lavendel in donker",
    "licht": {
      "land": "#e3e3e4",
      "water": "#bdbec1",
      "park": "#d0d1d2",
      "block": "#d7d7d9",
      "block2": "#c9cacc",
      "minor": "#ededef",
      "road": "#fafafa",
      "artery": "#8783a5",
      "place": "#676773"
    },
    "donker": {
      "land": "#333338",
      "water": "#222329",
      "park": "#414147",
      "block": "#3e3e44",
      "block2": "#36363c",
      "minor": "#505057",
      "road": "#72727c",
      "artery": "#a5a0ca",
      "place": "#b9b9c3"
    }
  },
  {
    "id": "08",
    "naam": "Monochroom",
    "omschrijving": "Neutrale grijswaarden; alleen plaatsnamen en wegnummers dragen paars",
    "licht": {
      "land": "#e5e5e5",
      "water": "#b9b9bb",
      "park": "#cfcfd0",
      "block": "#d8d8d9",
      "block2": "#ccccce",
      "minor": "#ededee",
      "road": "#fafafa",
      "artery": "#b5b4ba",
      "place": "#555383"
    },
    "donker": {
      "land": "#323236",
      "water": "#212124",
      "park": "#3d3d42",
      "block": "#3a3a40",
      "block2": "#36363c",
      "minor": "#4d4d53",
      "road": "#707079",
      "artery": "#92929c",
      "place": "#c2c7ee"
    }
  }
];
export const KAART_PALET_EVENT='gskin:kaart-palet';
export type KaartPaletEvent={account:string;id:KaartPaletId|null};
export const geldigKaartPalet=(v:unknown):v is KaartPaletId=>typeof v==='string'&&KAART_PALETTEN.some(p=>p.id===v);
export const zoekKaartPalet=(v:KaartPaletId|null)=>KAART_PALETTEN.find(p=>p.id===v);
/** Lichter neutraal water in de twee gekozen lichte stratenpaletten. De
 * landkleur is zelf al #e3/#e5; #d7d7d9 houdt de kustlijn zichtbaar. */
export const lichterStraatWater=(id:KaartPaletId|null,donker:boolean,actief:boolean)=>actief&&!donker&&(id==='06'||id==='08');
export function kaartPaletKleurenVoorModus(p:KaartPalet,donker:boolean,actief:boolean):KaartPaletKleuren{const basis=donker?p.donker:p.licht;return lichterStraatWater(p.id,donker,actief)?{...basis,water:'#d7d7d9'}:basis;}

const key=(account:string)=>'focus:kaart-palet:v1:'+account.trim().toLowerCase();
export function leesKaartPalet(account:string):KaartPaletId|null{if(!account)return null;try{const id=localStorage.getItem(key(account));return geldigKaartPalet(id)?id:null;}catch{return null;}}
export function bewaarKaartPalet(account:string,id:KaartPaletId|null):void{if(!account||(id!==null&&!geldigKaartPalet(id)))return;try{if(id===null)localStorage.removeItem(key(account));else localStorage.setItem(key(account),id);}catch{/* Current view can still update even without persistence. */}if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent<KaartPaletEvent>(KAART_PALET_EVENT,{detail:{account,id}}));}
