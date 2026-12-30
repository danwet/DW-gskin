/** Keep the Cesium credit dialog outside the background map stacking context. */
export function maakBronnenViewport(){
 const viewport=document.createElement('div');viewport.className='focus-kaart-bronnen-viewport';viewport.inert=true;document.body.append(viewport);return viewport;
}
export function bedienKaartbronnen(credit:HTMLElement,viewport:HTMLElement){
 const link=credit.querySelector<HTMLElement>('.cesium-credit-expand-link');
 const overlay=viewport.querySelector<HTMLElement>('.cesium-credit-lightbox-overlay');
 const dialog=viewport.querySelector<HTMLElement>('.cesium-credit-lightbox');
 const sluit=viewport.querySelector<HTMLElement>('.cesium-credit-lightbox-close');
 let actief=false;
 const geopend=()=>!!overlay&&overlay.style.display==='block';
 const dicht=()=>{if(geopend())sluit?.click();};
 const toetsKlik=(e:KeyboardEvent)=>{if(actief&&(e.key==='Enter'||e.key===' ')){e.preventDefault();(e.currentTarget as HTMLElement).click();}};
 const tegenhouden=(e:Event)=>{if(!actief){e.preventDefault();e.stopImmediatePropagation();}};
 const focusSluit=()=>{if(actief&&geopend())sluit?.focus();};
 const focusBron=()=>{if(actief&&!geopend())link?.focus();};
 // The close button calls Cesium's own hideLightbox callback, clearing both
 // its DOM visibility and internal expanded flag (no CSS-only hide).
 const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'&&geopend()){e.preventDefault();e.stopImmediatePropagation();dicht();}};
 if(link){link.textContent='Bronnen';link.setAttribute('aria-label','Kaartbronnen');link.setAttribute('role','button');link.addEventListener('keydown',toetsKlik);link.addEventListener('click',focusSluit);}
 if(sluit){sluit.setAttribute('role','button');sluit.setAttribute('aria-label','Sluit kaartbronnen');sluit.tabIndex=0;sluit.addEventListener('keydown',toetsKlik);sluit.addEventListener('click',focusBron);}
 if(dialog){dialog.setAttribute('role','dialog');dialog.setAttribute('aria-modal','true');dialog.setAttribute('aria-label','Kaartbronnen');const titel=dialog.querySelector('.cesium-credit-lightbox-title');if(titel)titel.textContent='Kaartgegevens geleverd door:';}
 credit.addEventListener('click',tegenhouden,true);credit.addEventListener('keydown',tegenhouden,true);
 window.addEventListener('keydown',escape,true);
 const zetActief=(aan:boolean)=>{actief=aan;if(!aan)dicht();credit.inert=!aan;viewport.inert=!aan;if(link)link.tabIndex=aan?0:-1;};
 zetActief(false);
 return {zetActief,stop:()=>{zetActief(false);link?.removeEventListener('keydown',toetsKlik);link?.removeEventListener('click',focusSluit);sluit?.removeEventListener('keydown',toetsKlik);sluit?.removeEventListener('click',focusBron);credit.removeEventListener('click',tegenhouden,true);credit.removeEventListener('keydown',tegenhouden,true);window.removeEventListener('keydown',escape,true);}};
}
