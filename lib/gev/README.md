# Focus kaart

The two upstream imagery/attribution modules are taken from the MIT-licensed
God's Eye View by Bilawal Sidhu, commit `2da6ae0`; relative imports and the direct dependency on the Cesium engine (rather than the full Cesium widgets entry) are changed. This avoids dynamic evaluation in the optional legacy controls; the unused SPZ splat loader is explicitly excluded in Vite. See LICENSE.upstream for the MIT notice and data-provider terms.
The Focus-specific viewer uses the stripped-down application viewer options and
camera easing convention from `src/render/cesium/applicationViewer.js` and
`src/render/cesium/camera.js` of the same upstream revision. No bundled GEV data,
voice, telemetry or paid provider is enabled. Imagery provider terms still apply.

Live data layer adapters reuse `src/data/gtfsRealtime.js` and
`src/layers/earthquakes/records.js` from the same MIT-licensed GEV revision.
Focus reads fixed public upstream endpoints locally; access terms and visible
provider credits apply independently of the bundled source-code licence.
