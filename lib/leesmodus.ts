// Gedeeld door webpagina's en HTML in RSS/Atom, onafhankelijk van de uitgever.
export const randElementen="script,style,noscript,form,nav,aside,footer,button,iframe,figure,figcaption,[hidden],[aria-hidden=true],[role=navigation],[role=complementary],[role=contentinfo],[data-ad-slot],[data-test-id*=temptation]";
export const randKlasse=/(?:^|[\s_-])(?:abh_box|author[-_]?(?:box|bio|info)|widget|caption|beeld-ondertitel|byline|metadata|post-meta|tags|category-list|comments?|related|subscribe|subscription|newsletter|donatie|donation|teaser|addtoany|social-share|promo|recommendations|advertisement|ad|menu|sidebar|breadcrumb|share-buttons|read-more|photocredit|credits|taxonomy|post-navigation)(?:$|[\s_-])/i;

export function bijzaak(t:string) {
  return /^(?:(?:ai[- ]?)?(?:foto(?:grafie)?|beeld|afbeelding|illustratie|photo|image|bronvermelding)(?: credits?)?\s*[:©]|©|https?:\/\/\S+$)|^.{1,70}\s*\|\s*(?:datum|gepubliceerd)\s*:/i.test(t)
    || /^(?:gratis\. afmelden|ontvang (?:gratis|de beste)|steun (?:ons|onze)|maak .+ (?:jouw|je) voorkeursbron|lees meer van deze auteur|wat je alleen leest in|advertentie|lees (ook|meer)|bekijk ook|meer over dit onderwerp|meld je aan|abonneer je|deel dit artikel|luister ook|volg ons|schrijf je in|bekijk alle reacties)\b/i.test(t);
}

export const eindeTekst=/^(?:dossiers|tags|categorieën|meer van deze auteur|over de auteur|laatste berichten|related posts|about the author|ook interessant|reacties? ?spelregels|.{1,50} reactie spelregels|.{1,50} bestaat dankzij (u|jou)|geselecteerd door de redactie|gerelateerd|meer nieuws|reacties|lees verder|aanbevolen voor jou)[.!:]?$/i;
