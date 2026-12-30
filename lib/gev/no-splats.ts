// Focus uses only Cesium's ellipsoid and map imagery. The optional SPZ
// Gaussian-splat decoder executes dynamic JavaScript at module load, which
// is not permitted by our existing strict Content Security Policy.
// This explicit adapter excludes that unsupported feature, not the globe.
export async function loadSpz(..._args:unknown[]):Promise<never>{
  throw new Error('Gaussian splat-modellen zijn niet beschikbaar in de Focus-kaart.');
}
