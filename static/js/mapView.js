/**
 * MapLibre GL JS v5 map controller supporting:
 * - Native 3D Globe projection with transparent space sky + atmospheric limb (Google Earth style)
 * - Photorealistic Satellite Earth at globe zoom transitioning smoothly into HD Liberty vector streets
 * - HD Vector Styles: Default (Liberty + Earth Photo Globe), Night (Fiord), Satellite Hybrid, Terrain Hybrid
 * - Destination 3D Building extrusion highlight + automatic 3D perspective focus
 * - Live Traffic Flow (TomTom Traffic v4 tiles) + Traffic/Roadwork Incidents
 * - Route lines (primary + alternatives), active step highlight, live navigation puck, measure overlay
 */

import { HorizonStarfield } from "./starfield.js";

const LIBERTY_URL = "https://tiles.openfreemap.org/styles/liberty";
const FIORD_URL = "https://tiles.openfreemap.org/styles/fiord";
const ESRI_SATELLITE_TILES = [
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
];
const ESRI_HILLSHADE_TILES = [
  "https://services.arcgisonline.com/ArcGIS/rest/services/Elevation/World_Hillshade/MapServer/tile/{z}/{y}/{x}",
];

let _libertyTemplatePromise = null;

async function fetchLibertyTemplate() {
  if (!_libertyTemplatePromise) {
    _libertyTemplatePromise = fetch(LIBERTY_URL)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .catch((err) => {
        _libertyTemplatePromise = null;
        throw err;
      });
  }
  return structuredClone(await _libertyTemplatePromise);
}

function buildImmediateRasterFallback(styleName) {
  const isSat = styleName === "satellite" || styleName === "street";
  return {
    version: 8,
    sources: {
      base: {
        type: "raster",
        tiles: isSat ? ESRI_SATELLITE_TILES : ESRI_HILLSHADE_TILES,
        tileSize: 256,
        maxzoom: isSat ? 18 : 16,
      },
    },
    layers: [
      { id: "bg", type: "background", paint: { "background-color": isSat ? "#041226" : "#e2e8f0" } },
      { id: "base-layer", type: "raster", source: "base" },
    ],
  };
}

function applyAppleSymbolTypography(layer, isLightMap = true) {
  if (layer.type !== "symbol") return;
  const id = layer.id || "";
  const layout = { ...(layer.layout || {}) };
  const paint = { ...(layer.paint || {}) };

  const isWater = id.includes("water");
  const isTransit = id.includes("transit");
  const isHighwayName = id.startsWith("highway-name");
  const isCityOrCountry =
    id.startsWith("label_city") || id.startsWith("label_country");
  const isSettlementOrPoi =
    id.startsWith("poi_") ||
    id === "airport" ||
    id.startsWith("label_town") ||
    id.startsWith("label_village") ||
    id === "label_state" ||
    id === "label_other";

  // Apple Maps uses upright clean sans typography for POIs, transit, streets & regions
  if (isCityOrCountry) {
    layout["text-font"] = ["Noto Sans Bold"];
    if (id.startsWith("label_country") && layout["text-letter-spacing"] == null) {
      layout["text-letter-spacing"] = 0.04;
    }
  } else if (isSettlementOrPoi || isHighwayName || isTransit) {
    layout["text-font"] = ["Noto Sans Regular"];
    if (id === "label_state" && layout["text-letter-spacing"] == null) {
      layout["text-letter-spacing"] = 0.03;
    }
  }

  if (isLightMap) {
    if (isWater) {
      paint["text-color"] = "#3a6fa8";
      paint["text-halo-color"] = "rgba(255, 255, 255, 0.88)";
      paint["text-halo-width"] = 1.6;
    } else if (isTransit) {
      paint["text-color"] = "#0066cc";
      paint["text-halo-color"] = "rgba(255, 255, 255, 0.92)";
      paint["text-halo-width"] = 1.5;
    } else if (id.startsWith("poi_") || id === "airport") {
      paint["text-color"] = "#48484a";
      paint["text-halo-color"] = "rgba(255, 255, 255, 0.92)";
      paint["text-halo-width"] = 1.4;
    } else if (isHighwayName) {
      paint["text-color"] = id.includes("path") ? "#7c6f64" : "#3a3a3c";
      paint["text-halo-color"] = "rgba(255, 255, 255, 0.92)";
      paint["text-halo-width"] = 1.5;
    } else if (id.startsWith("label_")) {
      paint["text-color"] = id === "label_state" || id === "label_other" ? "#48484a" : "#1d1d1f";
      paint["text-halo-color"] = "rgba(255, 255, 255, 0.92)";
      paint["text-halo-width"] = 1.7;
    }
  }

  layer.layout = layout;
  layer.paint = paint;
}

async function resolveStyleSpec(styleName) {
  if (styleName === "dark") {
    try {
      const resp = await fetch(FIORD_URL);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const fiord = await resp.json();
      for (const layer of fiord.layers || []) {
        const id = layer.id || "";
        if (layer.type === "background" || id === "background") {
          layer.paint = { ...(layer.paint || {}), "background-color": "#1b283b" };
        } else if (layer.type === "fill" && id.includes("water")) {
          layer.minzoom = 0;
          layer.paint = { ...(layer.paint || {}), "fill-color": "#061121" };
        } else if (id.includes("boundary") || id.includes("admin")) {
          layer.minzoom = 0;
          layer.paint = { ...(layer.paint || {}), "line-color": "rgba(148, 163, 184, 0.55)" };
        } else if (layer.type === "symbol") {
          applyAppleSymbolTypography(layer, false);
          if (
            id.includes("country") ||
            id.includes("continent") ||
            id.includes("ocean") ||
            id.includes("sea") ||
            id.includes("place")
          ) {
            layer.paint = {
              ...(layer.paint || {}),
              "text-color": "#e5e5ea",
              "text-halo-color": "rgba(6, 17, 33, 0.9)",
            };
          }
        }
      }
      return fiord;
    } catch {
      return FIORD_URL;
    }
  }

  try {
    const style = await fetchLibertyTemplate();

    if (styleName === "street") {
      // Photorealistic Earth photo globe at zoom 0..4, crossfading seamlessly into Liberty vector streets at zoom 5.4+
      style.sources = {
        ...style.sources,
        esriSatellite: {
          type: "raster",
          tiles: ESRI_SATELLITE_TILES,
          tileSize: 256,
          maxzoom: 18,
          attribution: "© Esri, © OpenFreeMap",
        },
      };

      const newLayers = [];
      let photoInserted = false;

      for (const layer of style.layers || []) {
        const id = layer.id || "";
        if (
          !photoInserted &&
          (id.includes("boundary") ||
            id.includes("admin") ||
            layer.type === "line" ||
            layer.type === "symbol")
        ) {
          newLayers.push({
            id: "earth-photo-layer",
            type: "raster",
            source: "esriSatellite",
            paint: {
              "raster-opacity": ["interpolate", ["linear"], ["zoom"], 0, 1, 3.8, 0.92, 5.4, 0],
              "raster-contrast": 0.14,
              "raster-saturation": 0.2,
              "raster-brightness-min": 0.03,
            },
          });
          photoInserted = true;
        }

        if (layer.type === "symbol") {
          applyAppleSymbolTypography(layer, true);
          const p = layer.paint || {};
          if (typeof p["text-color"] === "string" || p["text-color"] == null) {
            p["text-color"] = [
              "step",
              ["zoom"],
              "#ffffff",
              5.2,
              p["text-color"] || "#1d1d1f",
            ];
          }
          if (typeof p["text-halo-color"] === "string" || p["text-halo-color"] == null) {
            p["text-halo-color"] = [
              "step",
              ["zoom"],
              "rgba(2, 6, 23, 0.9)",
              5.2,
              p["text-halo-color"] || "rgba(255, 255, 255, 0.92)",
            ];
          }
          layer.paint = p;
        } else if (id.includes("boundary") || id.includes("admin")) {
          const p = layer.paint || {};
          if (typeof p["line-color"] === "string" || p["line-color"] == null) {
            p["line-color"] = [
              "step",
              ["zoom"],
              "rgba(248, 250, 252, 0.62)",
              5.2,
              p["line-color"] || "#94a3b8",
            ];
          }
          layer.paint = p;
        }
        newLayers.push(layer);
      }

      if (!photoInserted) {
        newLayers.unshift({
          id: "earth-photo-layer",
          type: "raster",
          source: "esriSatellite",
          paint: {
            "raster-opacity": ["interpolate", ["linear"], ["zoom"], 0, 1, 3.8, 0.92, 5.4, 0],
          },
        });
      }
      style.layers = newLayers;
      return style;
    }

    if (styleName === "satellite") {
      style.sources = {
        ...style.sources,
        esriSatellite: {
          type: "raster",
          tiles: ESRI_SATELLITE_TILES,
          tileSize: 256,
          maxzoom: 18,
          attribution: "© Esri, Maxar, Earthstar Geographics",
        },
      };

      const keptLayers = [
        { id: "bg", type: "background", paint: { "background-color": "#020617" } },
        {
          id: "satellite-layer",
          type: "raster",
          source: "esriSatellite",
          paint: {
            "raster-contrast": 0.12,
            "raster-saturation": 0.16,
            "raster-brightness-min": 0.03,
          },
        },
      ];

      for (const layer of style.layers || []) {
        const id = layer.id || "";
        if (layer.type === "symbol") {
          applyAppleSymbolTypography(layer, false);
          layer.paint = {
            ...(layer.paint || {}),
            "text-color": "#ffffff",
            "text-halo-color": "rgba(15, 23, 42, 0.92)",
            "text-halo-width": 1.6,
          };
          keptLayers.push(layer);
        } else if (id.includes("boundary") || id.includes("admin")) {
          layer.paint = {
            ...(layer.paint || {}),
            "line-color": "rgba(248, 250, 252, 0.72)",
          };
          keptLayers.push(layer);
        } else if (layer.type === "fill-extrusion") {
          layer.paint = {
            ...(layer.paint || {}),
            "fill-extrusion-opacity": 0.45,
          };
          keptLayers.push(layer);
        } else if (
          layer.type === "line" &&
          (id.includes("road") || id.includes("highway") || id.includes("bridge") || id.includes("tunnel")) &&
          !id.includes("casing")
        ) {
          layer.paint = {
            ...(layer.paint || {}),
            "line-opacity": 0.42,
          };
          keptLayers.push(layer);
        }
      }
      style.layers = keptLayers;
      return style;
    }

    if (styleName === "terrain") {
      style.sources = {
        ...style.sources,
        esriHillshade: {
          type: "raster",
          tiles: ESRI_HILLSHADE_TILES,
          tileSize: 256,
          maxzoom: 16,
          attribution: "© Esri World Hillshade, © OpenFreeMap",
        },
      };

      const newLayers = [];
      let hillshadeInserted = false;

      for (const layer of style.layers || []) {
        const id = layer.id || "";
        if (layer.type === "symbol") {
          applyAppleSymbolTypography(layer, true);
        }
        if (layer.type === "raster" && id.includes("natural_earth")) {
          layer.paint = { ...(layer.paint || {}), "raster-opacity": 0.42 };
        }
        if (
          layer.type === "fill" &&
          (id.includes("land") || id.includes("park") || id.includes("wood") || id.includes("grass"))
        ) {
          layer.paint = { ...(layer.paint || {}), "fill-opacity": 0.42 };
        }
        if (!hillshadeInserted && (id.includes("water") || layer.type === "line" || layer.type === "symbol")) {
          newLayers.push({
            id: "hillshade-layer",
            type: "raster",
            source: "esriHillshade",
            paint: { "raster-opacity": 0.52 },
          });
          hillshadeInserted = true;
        }
        newLayers.push(layer);
      }

      if (!hillshadeInserted) {
        newLayers.unshift({
          id: "hillshade-layer",
          type: "raster",
          source: "esriHillshade",
          paint: { "raster-opacity": 0.52 },
        });
      }
      style.layers = newLayers;
      return style;
    }
  } catch {
    return buildImmediateRasterFallback(styleName);
  }

  return LIBERTY_URL;
}

export class MapController {
  constructor(containerId, callbacks = {}) {
    this.containerId = containerId;
    this.callbacks = callbacks;
    this.map = null;
    this.starfield = new HorizonStarfield("starfield-canvas");
    this.currentStyle = "street";
    this.styleSeq = 0;
    this.globeEnabled = true;
    this.tomtomKey = "";
    this.overlays = { buildings3D: true, terrain3D: true, transit: false, bike: false, traffic: false };
    this.markers = [];
    this.streetMarkers = [];
    this.navMarker = null;
    this.userMarker = null;
    this.routeBubbleMarker = null;
    this.routeData = { routes: [], selectedIndex: 0 };
    this.measurePoints = [];
    this.destBuildings = { type: "FeatureCollection", features: [] };
    this.trafficIncidents = [];
    this.userAccuracyData = { type: "FeatureCollection", features: [] };
    this._orbitActive = false;
    this._orbitStepTimer = null;
    this._orbitStepping = false;
    this._orbitTargetPitch = 58;
    this._terrainApplied = false;
    this._activeProjection = null;
    this._styleLoading = false;
    this.ready = false;
  }

  init({ lat = 28.6139, lng = 77.209, zoom = 11, pitch = 0, bearing = 0, style = "street" }) {
    this.currentStyle = style;
    const fallbackEl = document.getElementById("map-fallback");
    const fallbackMsg = document.getElementById("map-fallback-msg");

    if (typeof window.maplibregl === "undefined") {
      if (fallbackEl && fallbackMsg) {
        fallbackEl.classList.remove("hidden");
        fallbackMsg.textContent =
          "MapLibre GL JS could not load (offline or CDN blocked). Search, routing validation, and coordinates still run cleanly.";
      }
      return false;
    }

    try {
      this.map = new window.maplibregl.Map({
        container: this.containerId,
        style: buildImmediateRasterFallback(style),
        center: [lng, lat],
        zoom,
        minZoom: 0,
        maxZoom: 20,
        maxPitch: 70,
        pitch,
        bearing,
        attributionControl: false,
      });
    } catch (err) {
      if (fallbackEl && fallbackMsg) {
        fallbackEl.classList.remove("hidden");
        fallbackMsg.textContent = `WebGL map initialization unavailable: ${err.message}`;
      }
      return false;
    }

    this.map.addControl(
      new window.maplibregl.ScaleControl({ maxWidth: 110, unit: "metric" }),
      "bottom-right"
    );

    const getViewObj = () => {
      const c = this.map.getCenter();
      return {
        lat: c.lat,
        lng: c.lng,
        zoom: this.map.getZoom(),
        pitch: this.map.getPitch(),
        bearing: this.map.getBearing(),
        style: this.currentStyle,
      };
    };

    const emitView = () => {
      if (this._orbitActive) {
        if (this._orbitStepping) return;
        if (!this._orbitStepTimer) {
          this._orbitStepTimer = requestAnimationFrame(() => {
            this._orbitStepTimer = null;
            this._advanceOrbitLeg();
          });
        }
        return;
      }
      this._applyTerrain();
      const view = getViewObj();
      this.starfield.update(view, this.globeEnabled, this.currentStyle);
      this.callbacks.onViewChange?.(view);
    };

    const onStyleReady = () => {
      this._styleLoading = false;
      this.ready = true;
      this._terrainApplied = false;
      this._activeProjection = null;
      this._ensureCustomOverlays();
      this.applyOverlayVisibility();
      this._applyTerrain();
      this.redrawRoutes();
      this.redrawMeasure();
      this.redrawDestinationBuildings();
      this.redrawTrafficIncidents();
      this.redrawUserAccuracy();
      emitView();
    };

    this.map.on("style.load", onStyleReady);

    // Load full HD vector + Earth photo style cleanly
    this.setStyle(style);

    this.map.on("mousemove", (e) => {
      this.callbacks.onCursorMove?.(e.lngLat.lat, e.lngLat.lng);
    });

    this.map.on("move", () => {
      this.starfield.update(getViewObj(), this.globeEnabled, this.currentStyle);
    });

    this.map.on("moveend", emitView);

    this.map.on("pitch", () => {
      if (!this._orbitActive) {
        this.callbacks.onPitchChange?.(this.map.getPitch());
      }
    });

    this.map.on("rotate", () => {
      this.callbacks.onBearingChange?.(this.map.getBearing());
    });

    this.map.on("resize", () => {
      this.starfield.update(getViewObj(), this.globeEnabled, this.currentStyle);
    });

    this.map.on("click", (e) => {
      this.callbacks.onMapClick?.(e.lngLat.lat, e.lngLat.lng, e.originalEvent);
    });

    this.map.on("dragstart", () => this.stopOrbit3D());
    this.map.on("wheel", () => this.stopOrbit3D());
    this.map.on("touchstart", () => this.stopOrbit3D());

    this.map.on("contextmenu", (e) => {
      e.preventDefault();
      this.callbacks.onContextMenu?.(
        e.lngLat.lat,
        e.lngLat.lng,
        e.originalEvent.clientX,
        e.originalEvent.clientY
      );
    });

    return true;
  }

  _isStyleLoaded() {
    return Boolean(this.map && !this._styleLoading && this.map.style?._loaded);
  }

  _readySource(sourceId) {
    if (!this._isStyleLoaded()) return null;
    return this.map.getSource(sourceId) || null;
  }

  applyProjectionAndSky(forceProj = null) {
    if (!this._isStyleLoaded()) return;
    try {
      const wantTerrain =
        Boolean(this.overlays.terrain3D) &&
        Boolean(this.map.getSource("terrainDem")) &&
        this.map.getZoom() >= 5.5;
      const desiredProj = forceProj || (!this.globeEnabled || wantTerrain ? "mercator" : "globe");
      if (desiredProj === "globe" && this._terrainApplied && typeof this.map.setTerrain === "function") {
        this.map.setTerrain(null);
        this._terrainApplied = false;
      }
      if (typeof this.map.setProjection === "function" && this._activeProjection !== desiredProj) {
        this.map.setProjection({ type: desiredProj });
        this._activeProjection = desiredProj;
      }
      if (typeof this.map.setSky === "function") {
        if (desiredProj === "globe") {
          this.map.setSky({
            "sky-color": "rgba(2, 6, 23, 0)",
            "horizon-color": "rgba(56, 189, 248, 0.94)",
            "sky-horizon-blend": 0.36,
            "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 1, 5.4, 0],
          });
        } else {
          const isNight = this.currentStyle === "dark" || this.currentStyle === "satellite";
          this.map.setSky({
            "sky-color": isNight ? "rgba(2, 6, 23, 0)" : "#c7dcf5",
            "horizon-color": isNight ? "rgba(56, 189, 248, 0.72)" : "#e2eefb",
            "sky-horizon-blend": isNight ? 0.35 : 0.55,
            "atmosphere-blend": isNight ? 0.25 : 0.12,
          });
        }
      }
    } catch {
      // Gracefully ignore if unsupported
    }
  }

  setGlobe(enabled) {
    this.globeEnabled = Boolean(enabled);
    this._applyTerrain();
    if (this.map) {
      this.starfield.update(
        {
          lat: this.map.getCenter().lat,
          lng: this.map.getCenter().lng,
          zoom: this.map.getZoom(),
          pitch: this.map.getPitch(),
          bearing: this.map.getBearing(),
          style: this.currentStyle,
        },
        this.globeEnabled,
        this.currentStyle
      );
    }
  }

  zoomToGlobe() {
    if (!this.map) return;
    this.stopOrbit3D();
    if (!this.globeEnabled) {
      this.globeEnabled = true;
    }
    this.applyProjectionAndSky("globe");
    const c = this.map.getCenter();
    this.map.flyTo({
      center: [c.lng, 18],
      zoom: 1.4,
      pitch: 0,
      bearing: 0,
      duration: 1400,
      essential: true,
    });
  }

  _firstSymbolLayerId() {
    const layers = this.map?.getStyle()?.layers || [];
    const sym = layers.find((l) => l.type === "symbol");
    return sym?.id;
  }

  _ensureTrafficTileLayer() {
    if (!this._isStyleLoaded()) return;
    const beforeLabels = this._firstSymbolLayerId();
    if (this.map.getLayer("traffic-flow-layer")) this.map.removeLayer("traffic-flow-layer");
    if (this.map.getLayer("traffic-baseline-layer")) this.map.removeLayer("traffic-baseline-layer");
    if (this.map.getSource("tomtomTraffic")) this.map.removeSource("tomtomTraffic");

    if (this.overlays.traffic && this.tomtomKey) {
      this.map.addSource("tomtomTraffic", {
        type: "raster",
        tiles: [
          `https://api.tomtom.com/traffic/map/4/tile/flow/relative/{z}/{x}/{y}.png?key=${encodeURIComponent(
            this.tomtomKey
          )}`,
        ],
        tileSize: 256,
        maxzoom: 22,
      });
      this.map.addLayer(
        {
          id: "traffic-flow-layer",
          type: "raster",
          source: "tomtomTraffic",
          paint: { "raster-opacity": 0.85 },
        },
        beforeLabels
      );
    } else if (this.overlays.traffic && this.map.getSource("openmaptiles")) {
      this.map.addLayer(
        {
          id: "traffic-baseline-layer",
          type: "line",
          source: "openmaptiles",
          "source-layer": "transportation",
          minzoom: 9,
          filter: ["in", ["get", "class"], ["literal", ["motorway", "trunk", "primary", "secondary"]]],
          paint: {
            "line-color": [
              "match",
              ["get", "class"],
              "motorway",
              "#16a34a",
              "trunk",
              "#22c55e",
              "primary",
              "#10b981",
              "#34d399",
            ],
            "line-width": ["interpolate", ["linear"], ["zoom"], 9, 1.5, 14, 4.2, 17, 7],
            "line-opacity": 0.72,
          },
          layout: { "line-cap": "round", "line-join": "round" },
        },
        beforeLabels
      );
    }
  }

  _ensureCustomOverlays() {
    if (!this.map) return;
    const beforeLabels = this._firstSymbolLayerId();

    if (!this.map.getSource("transitTiles")) {
      this.map.addSource("transitTiles", {
        type: "raster",
        tiles: ["https://tileserver.memomaps.de/tilegen/{z}/{x}/{y}.png"],
        tileSize: 256,
        maxzoom: 18,
      });
    }
    if (!this.map.getLayer("transit-overlay-layer")) {
      this.map.addLayer(
        {
          id: "transit-overlay-layer",
          type: "raster",
          source: "transitTiles",
          layout: { visibility: "none" },
          paint: { "raster-opacity": 0.72 },
        },
        beforeLabels
      );
    }

    if (!this.map.getSource("bikeTiles")) {
      this.map.addSource("bikeTiles", {
        type: "raster",
        tiles: ["https://tile.waymarkedtrails.org/cycling/{z}/{x}/{y}.png"],
        tileSize: 256,
        maxzoom: 18,
      });
    }
    if (!this.map.getLayer("bike-overlay-layer")) {
      this.map.addLayer(
        {
          id: "bike-overlay-layer",
          type: "raster",
          source: "bikeTiles",
          layout: { visibility: "none" },
          paint: { "raster-opacity": 0.85 },
        },
        beforeLabels
      );
    }

    this._ensureTrafficTileLayer();

    if (!this.map.getSource("terrainDem")) {
      try {
        this.map.addSource("terrainDem", {
          type: "raster-dem",
          tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"],
          tileSize: 256,
          maxzoom: 15,
          encoding: "terrarium",
          attribution: "© Mapzen / AWS Open Data Terrain",
        });
      } catch {
        // Ignore if unsupported
      }
    }

    if (!this.map.getSource("dest-buildings-src")) {
      this.map.addSource("dest-buildings-src", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      this.map.addLayer(
        {
          id: "dest-buildings-layer",
          type: "fill-extrusion",
          source: "dest-buildings-src",
          paint: {
            "fill-extrusion-color": [
              "case",
              ["boolean", ["get", "isTarget"], false],
              "#007aff",
              "#c7c7cc",
            ],
            "fill-extrusion-height": ["coalesce", ["get", "height"], 16],
            "fill-extrusion-base": 0,
            "fill-extrusion-opacity": 0.85,
          },
        },
        beforeLabels
      );
    }

    if (!this.map.getSource("routes-src")) {
      this.map.addSource("routes-src", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      this.map.addLayer({
        id: "routes-alt-layer",
        type: "line",
        source: "routes-src",
        filter: ["==", ["get", "selected"], false],
        paint: {
          "line-color": "#8e8e93",
          "line-width": 5,
          "line-opacity": 0.78,
        },
        layout: { "line-cap": "round", "line-join": "round" },
      });
      this.map.addLayer({
        id: "routes-active-casing",
        type: "line",
        source: "routes-src",
        filter: ["==", ["get", "selected"], true],
        paint: {
          "line-color": "#0051b3",
          "line-width": 9,
          "line-opacity": 0.94,
        },
        layout: { "line-cap": "round", "line-join": "round" },
      });
      this.map.addLayer({
        id: "routes-active-layer",
        type: "line",
        source: "routes-src",
        filter: ["==", ["get", "selected"], true],
        paint: {
          "line-color": "#007aff",
          "line-width": 6,
        },
        layout: { "line-cap": "round", "line-join": "round" },
      });
    }

    if (!this.map.getSource("traffic-incidents-src")) {
      this.map.addSource("traffic-incidents-src", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      this.map.addLayer({
        id: "traffic-incidents-layer",
        type: "circle",
        source: "traffic-incidents-src",
        paint: {
          "circle-radius": 7,
          "circle-color": [
            "match",
            ["get", "severity"],
            3,
            "#ff3b30",
            4,
            "#af52de",
            "#ff9500",
          ],
          "circle-stroke-width": 2,
          "circle-stroke-color": "#ffffff",
        },
      });
    }

    if (!this.map.getSource("step-highlight-src")) {
      this.map.addSource("step-highlight-src", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      this.map.addLayer({
        id: "step-highlight-layer",
        type: "circle",
        source: "step-highlight-src",
        paint: {
          "circle-radius": 8,
          "circle-color": "#ff9500",
          "circle-stroke-width": 3,
          "circle-stroke-color": "#ffffff",
        },
      });
    }

    if (!this.map.getSource("measure-src")) {
      this.map.addSource("measure-src", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      this.map.addLayer({
        id: "measure-fill",
        type: "fill",
        source: "measure-src",
        filter: ["==", ["geometry-type"], "Polygon"],
        paint: { "fill-color": "#007aff", "fill-opacity": 0.16 },
      });
      this.map.addLayer({
        id: "measure-line",
        type: "line",
        source: "measure-src",
        paint: {
          "line-color": "#1d1d1f",
          "line-width": 3,
          "line-dasharray": [2, 2],
        },
      });
      this.map.addLayer({
        id: "measure-pts",
        type: "circle",
        source: "measure-src",
        filter: ["==", ["geometry-type"], "Point"],
        paint: {
          "circle-radius": 5,
          "circle-color": "#ffffff",
          "circle-stroke-width": 2.5,
          "circle-stroke-color": "#007aff",
        },
      });
    }

    if (!this.map.getSource("user-accuracy-src")) {
      this.map.addSource("user-accuracy-src", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      this.map.addLayer({
        id: "user-accuracy-fill",
        type: "fill",
        source: "user-accuracy-src",
        paint: { "fill-color": "#007aff", "fill-opacity": 0.14 },
      });
      this.map.addLayer({
        id: "user-accuracy-ring",
        type: "line",
        source: "user-accuracy-src",
        paint: { "line-color": "#007aff", "line-width": 1.8, "line-opacity": 0.6 },
      });
    }
  }

  async setStyle(styleName) {
    this.currentStyle = styleName;
    if (!this.map) return;
    const seq = ++this.styleSeq;
    const spec = await resolveStyleSpec(styleName);
    if (seq !== this.styleSeq || !this.map) return;
    this._styleLoading = true;
    this._terrainApplied = false;
    this._activeProjection = null;
    try {
      // Clear terrain & RTT synchronously before replacing Style so MapLibre's
      // async loadJSON frame never renders terrain against an unloaded projection.
      if (typeof this.map.setTerrain === "function" && this.map.getTerrain?.()) {
        this.map.setTerrain(null);
      }
    } catch {
      // Ignore if current style is already torn down
    }
    this.map.setStyle(spec, { diff: false });
  }

  setOverlay(name, enabled) {
    this.overlays[name] = Boolean(enabled);
    if (!this._isStyleLoaded()) return;
    if (name === "traffic") {
      this._ensureTrafficTileLayer();
    }
    if (name === "terrain3D") {
      this._applyTerrain();
    }
    this.applyOverlayVisibility();
  }

  _applyTerrain() {
    if (!this._isStyleLoaded() || typeof this.map.setTerrain !== "function") return;
    const hasDem = Boolean(this.map.getSource("terrainDem"));
    const wantTerrain =
      Boolean(this.overlays.terrain3D) &&
      hasDem &&
      this.map.getZoom() >= 5.5;
    this.applyProjectionAndSky();
    if (wantTerrain === this._terrainApplied) return;
    try {
      if (wantTerrain) {
        if (this._activeProjection === "globe" && typeof this.map.setProjection === "function") {
          this.map.setProjection({ type: "mercator" });
          this._activeProjection = "mercator";
        }
        this.map.setTerrain({ source: "terrainDem", exaggeration: 1.25 });
      } else {
        this.map.setTerrain(null);
      }
      this._terrainApplied = wantTerrain;
    } catch {
      this._terrainApplied = false;
    }
  }

  setTomTomKey(key) {
    this.tomtomKey = (key || "").trim();
    this._ensureTrafficTileLayer();
  }

  applyOverlayVisibility() {
    if (!this._isStyleLoaded()) return;
    const setVis = (layerId, visible) => {
      if (this.map.getLayer(layerId)) {
        this.map.setLayoutProperty(layerId, "visibility", visible ? "visible" : "none");
      }
    };
    const styleLayers = this.map.getStyle()?.layers || [];
    for (const layer of styleLayers) {
      if (layer.type === "fill-extrusion") {
        setVis(layer.id, this.overlays.buildings3D);
      }
    }
    setVis("transit-overlay-layer", this.overlays.transit);
    setVis("bike-overlay-layer", this.overlays.bike);
    setVis("traffic-incidents-layer", this.overlays.traffic);
  }

  setDestinationBuildings(geojson) {
    this.destBuildings = geojson || { type: "FeatureCollection", features: [] };
    this.redrawDestinationBuildings();
  }

  redrawDestinationBuildings() {
    this._readySource("dest-buildings-src")?.setData(this.destBuildings);
  }

  focusDestination3D(lat, lng) {
    this.setOverlay("buildings3D", true);
    this.setOverlay("terrain3D", true);
    if (!this.map) return;
    this.stopOrbit3D();
    this.map.flyTo({
      center: [lng, lat],
      zoom: 16.6,
      pitch: 60,
      bearing: -24,
      duration: 1300,
      essential: true,
    });
  }

  highlightNearestVectorBuilding(lat, lng) {
    if (!this._isStyleLoaded()) return false;
    const styleLayers = this.map.getStyle()?.layers || [];
    const bldgLayers = styleLayers
      .filter(
        (l) =>
          (l.type === "fill-extrusion" || (l.type === "fill" && l["source-layer"] === "building")) &&
          l.id !== "dest-buildings-layer"
      )
      .map((l) => l.id);
    if (bldgLayers.length === 0) return false;

    const pt = this.map.project([lng, lat]);
    const bbox = [
      [pt.x - 50, pt.y - 50],
      [pt.x + 50, pt.y + 50],
    ];
    let features = [];
    try {
      features = this.map.queryRenderedFeatures(bbox, { layers: bldgLayers });
    } catch {
      return false;
    }
    if (!features || features.length === 0) return false;

    let bestIdx = 0;
    let bestDist = Infinity;
    const out = [];
    for (let i = 0; i < features.length && out.length < 40; i++) {
      const f = features[i];
      if (!f.geometry || (f.geometry.type !== "Polygon" && f.geometry.type !== "MultiPolygon")) continue;
      const ring = f.geometry.type === "Polygon" ? f.geometry.coordinates[0] : f.geometry.coordinates[0]?.[0];
      if (!ring || ring.length < 3) continue;
      let sLat = 0;
      let sLng = 0;
      for (const [bLng, bLat] of ring) {
        sLat += bLat;
        sLng += bLng;
      }
      const d = Math.hypot(sLat / ring.length - lat, sLng / ring.length - lng);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = out.length;
      }
      const h = Number(f.properties?.render_height ?? f.properties?.height ?? 18);
      out.push({
        type: "Feature",
        properties: {
          height: Number.isFinite(h) ? Math.max(8, h) : 18,
          isTarget: false,
        },
        geometry: f.geometry,
      });
    }
    if (out.length === 0) return false;
    out[bestIdx].properties.isTarget = true;
    out[bestIdx].properties.height = Math.max(26, out[bestIdx].properties.height);
    this.setDestinationBuildings({ type: "FeatureCollection", features: out });
    return true;
  }

  setTrafficIncidents(items) {
    this.trafficIncidents = items || [];
    this.redrawTrafficIncidents();
  }

  redrawTrafficIncidents() {
    const src = this._readySource("traffic-incidents-src");
    if (!src) return;
    src.setData({
      type: "FeatureCollection",
      features: this.trafficIncidents.map((inc) => ({
        type: "Feature",
        properties: { title: inc.title, severity: inc.severity || 2 },
        geometry: { type: "Point", coordinates: [inc.lng, inc.lat] },
      })),
    });
  }

  getBounds() {
    if (!this.map) return null;
    const b = this.map.getBounds();
    return {
      west: b.getWest(),
      south: b.getSouth(),
      east: b.getEast(),
      north: b.getNorth(),
    };
  }

  getCenter() {
    if (!this.map) return { lat: 28.6139, lng: 77.209 };
    const c = this.map.getCenter();
    return { lat: c.lat, lng: c.lng };
  }

  getZoom() {
    return this.map ? this.map.getZoom() : 11;
  }

  flyTo(lat, lng, zoom = 15) {
    if (!this.map) return;
    this.map.flyTo({ center: [lng, lat], zoom, essential: true });
  }

  fitPoints(points) {
    if (!this.map || !points || points.length === 0) return;
    if (points.length === 1) {
      this.flyTo(points[0].lat, points[0].lng, 15);
      return;
    }
    const bounds = new window.maplibregl.LngLatBounds();
    for (const p of points) bounds.extend([p.lng, p.lat]);
    this.map.fitBounds(bounds, {
      padding: { top: 90, bottom: 90, left: 420, right: 70 },
      maxZoom: 16,
    });
  }

  clearMarkers() {
    for (const m of this.markers) m.remove();
    this.markers = [];
  }

  setMarkers(items, onMarkerClick) {
    this.clearMarkers();
    if (!this.map) return;
    for (const item of items) {
      const el = document.createElement("div");
      el.style.cssText =
        "width:18px;height:18px;border-radius:50%;background:" +
        (item.color || "#ff3b30") +
        ";border:3px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.35);cursor:pointer;";
      el.title = item.name || "";
      const marker = new window.maplibregl.Marker({ element: el })
        .setLngLat([item.lng, item.lat])
        .addTo(this.map);
      if (onMarkerClick) {
        el.addEventListener("click", (ev) => {
          ev.stopPropagation();
          onMarkerClick(item);
        });
      }
      this.markers.push(marker);
    }
  }

  setRoutes(routes, selectedIndex = 0, labelText = "") {
    this.routeData = { routes: routes || [], selectedIndex };
    this.redrawRoutes();
    const active = routes?.[selectedIndex];
    this.routeBubbleMarker?.remove();
    this.routeBubbleMarker = null;
    if (active?.geometry?.length) {
      const mid = active.geometry[Math.floor(active.geometry.length / 2)];
      if (mid && labelText) {
        const el = document.createElement("div");
        el.className = "route-map-bubble";
        el.textContent = labelText;
        this.routeBubbleMarker = new window.maplibregl.Marker({ element: el, anchor: "bottom" })
          .setLngLat([mid.lng, mid.lat])
          .addTo(this.map);
      }
      this.fitPoints(active.geometry);
    }
  }

  redrawRoutes() {
    const src = this._readySource("routes-src");
    if (!src) return;
    const features = (this.routeData.routes || []).map((r, idx) => ({
      type: "Feature",
      properties: { selected: idx === this.routeData.selectedIndex },
      geometry: {
        type: "LineString",
        coordinates: r.geometry.map((p) => [p.lng, p.lat]),
      },
    }));
    src.setData({
      type: "FeatureCollection",
      features,
    });
  }

  highlightStep(lat, lng) {
    const src = this._readySource("step-highlight-src");
    if (!src) return;
    src.setData({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          geometry: { type: "Point", coordinates: [lng, lat] },
        },
      ],
    });
    this.flyTo(lat, lng, Math.max(this.getZoom(), 15));
  }

  setNavPuck(lat, lng) {
    if (!this.map) return;
    if (lat == null || lng == null) {
      this.navMarker?.remove();
      this.navMarker = null;
      return;
    }
    if (!this.navMarker) {
      const el = document.createElement("div");
      el.style.cssText =
        "width:20px;height:20px;border-radius:50%;background:#007aff;border:3px solid #fff;box-shadow:0 0 0 6px rgba(0,122,255,0.28);";
      this.navMarker = new window.maplibregl.Marker({ element: el })
        .setLngLat([lng, lat])
        .addTo(this.map);
    } else {
      this.navMarker.setLngLat([lng, lat]);
    }
  }

  redrawUserAccuracy() {
    this._readySource("user-accuracy-src")?.setData(this.userAccuracyData);
  }

  _buildAccuracyPolygon(lat, lng, radiusM) {
    const earthR = 6371008.8;
    const rad = Math.PI / 180;
    const d = Math.max(15, Math.min(radiusM, 50000)) / earthR;
    const lat1 = lat * rad;
    const lng1 = lng * rad;
    const ring = [];
    for (let i = 0; i <= 48; i++) {
      const brng = (i / 48) * Math.PI * 2;
      const lat2 = Math.asin(
        Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(brng)
      );
      const lng2 =
        lng1 +
        Math.atan2(
          Math.sin(brng) * Math.sin(d) * Math.cos(lat1),
          Math.cos(d) - Math.sin(lat1) * Math.sin(lat2)
        );
      ring.push([lng2 / rad, lat2 / rad]);
    }
    return {
      type: "FeatureCollection",
      features: [{ type: "Feature", geometry: { type: "Polygon", coordinates: [ring] } }],
    };
  }

  setUserLocation(lat, lng, accuracyM = 50, isApprox = false, fly = true) {
    if (!this.map) return;
    if (!this.userMarker) {
      const el = document.createElement("div");
      el.style.cssText =
        "width:16px;height:16px;border-radius:50%;background:#007aff;border:3px solid #fff;box-shadow:0 0 0 8px rgba(0,122,255,0.24);";
      this.userMarker = new window.maplibregl.Marker({ element: el })
        .setLngLat([lng, lat])
        .addTo(this.map);
    } else {
      this.userMarker.setLngLat([lng, lat]);
    }
    this.userAccuracyData = this._buildAccuracyPolygon(lat, lng, accuracyM);
    this.redrawUserAccuracy();
    if (fly) {
      this.map.flyTo({
        center: [lng, lat],
        zoom: isApprox ? 12.2 : 15.8,
        pitch: 0,
        essential: true,
      });
    }
  }

  setMeasurePoints(points) {
    this.measurePoints = points || [];
    this.redrawMeasure();
  }

  redrawMeasure() {
    const src = this._readySource("measure-src");
    if (!src) return;
    const pts = this.measurePoints;
    const features = pts.map((p) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [p.lng, p.lat] },
    }));
    if (pts.length >= 2) {
      features.push({
        type: "Feature",
        geometry: {
          type: "LineString",
          coordinates: pts.map((p) => [p.lng, p.lat]),
        },
      });
    }
    if (pts.length >= 3) {
      features.push({
        type: "Feature",
        geometry: {
          type: "Polygon",
          coordinates: [[...pts.map((p) => [p.lng, p.lat]), [pts[0].lng, pts[0].lat]]],
        },
      });
    }
    src.setData({
      type: "FeatureCollection",
      features,
    });
  }

  clearStreetMarkers() {
    for (const m of this.streetMarkers) m.remove();
    this.streetMarkers = [];
  }

  setStreetMarkers(photos, onPhotoClick) {
    this.clearStreetMarkers();
    if (!this.map || !Array.isArray(photos)) return;
    for (const item of photos) {
      if (!Number.isFinite(item.lat) || !Number.isFinite(item.lng)) continue;
      const el = document.createElement("button");
      el.type = "button";
      el.className = item.is360 ? "street-cov-dot is-360" : "street-cov-dot";
      el.title = item.caption || "Open 360° / Street View";
      el.setAttribute("aria-label", item.is360 ? "Open 360 panorama" : "Open street photo");
      el.textContent = item.is360 ? "360" : "";
      const marker = new window.maplibregl.Marker({ element: el })
        .setLngLat([item.lng, item.lat])
        .addTo(this.map);
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        onPhotoClick?.(item);
      });
      this.streetMarkers.push(marker);
    }
  }

  zoomIn() { this.map?.zoomIn(); }
  zoomOut() { this.map?.zoomOut(); }
  resetNorth() {
    this.stopOrbit3D();
    this.map?.easeTo({ bearing: 0 });
  }
  setPitch(pitchDeg) {
    if (!this.map) return;
    const clamped = Math.max(0, Math.min(70, Number(pitchDeg) || 0));
    if (this._orbitActive) {
      this._orbitTargetPitch = clamped;
      this._orbitStepping = true;
      this.map.easeTo({
        pitch: clamped,
        bearing: this.map.getBearing() + 5,
        duration: 420,
        easing: (t) => t,
        essential: true,
      });
      this._orbitStepping = false;
    } else {
      this.map.easeTo({ pitch: clamped, duration: 420 });
    }
  }
  toggle3DTilt(explicit3D = null) {
    if (!this.map) return false;
    const currently3D = this.map.getPitch() > 18;
    const enable = explicit3D !== null ? Boolean(explicit3D) : !currently3D;
    if (!enable) this.stopOrbit3D();
    const nextPitch = enable ? 60 : 0;
    this.map.easeTo({
      pitch: nextPitch,
      bearing: enable && Math.abs(this.map.getBearing()) < 1 ? -18 : this.map.getBearing(),
      duration: 600,
    });
    return enable;
  }
  isOrbiting3D() {
    return Boolean(this._orbitActive);
  }
  _advanceOrbitLeg() {
    if (!this._orbitActive || !this.map) return;
    if (this._orbitStepTimer) {
      cancelAnimationFrame(this._orbitStepTimer);
      this._orbitStepTimer = null;
    }
    this._orbitStepping = true;
    this.map.easeTo({
      bearing: this.map.getBearing() + 120,
      pitch: this._orbitTargetPitch,
      duration: 10000,
      easing: (t) => t,
      essential: true,
    });
    this._orbitStepping = false;
  }
  startOrbit3D(lat = null, lng = null, targetZoom = null) {
    if (!this.map) return false;
    this.stopOrbit3D();
    this.setOverlay("buildings3D", true);
    this.setOverlay("terrain3D", true);
    const curCenter = this.map.getCenter();
    const cLat = Number.isFinite(lat) ? lat : curCenter.lat;
    const cLng = Number.isFinite(lng) ? lng : curCenter.lng;
    const zoom = Number.isFinite(targetZoom) ? targetZoom : Math.max(this.map.getZoom(), 15.6);
    const targetPitch = Math.max(this.map.getPitch(), 58);

    this._orbitTargetPitch = targetPitch;
    this._orbitActive = true;
    this.callbacks.onOrbitChange?.(true);

    const distDelta = Math.hypot(cLat - curCenter.lat, cLng - curCenter.lng);
    const needsEntryEase =
      distDelta > 0.0005 || Math.abs(this.map.getZoom() - zoom) > 0.25 || this.map.getPitch() < 52;

    this._applyTerrain();
    if (needsEntryEase) {
      this._orbitStepping = true;
      this.map.easeTo({
        center: [cLng, cLat],
        zoom,
        pitch: targetPitch,
        bearing: this.map.getBearing() + 10,
        duration: 650,
        essential: true,
      });
      this._orbitStepping = false;
    } else {
      this._advanceOrbitLeg();
    }
    return true;
  }
  stopOrbit3D() {
    if (this._orbitActive) {
      this._orbitActive = false;
      if (this._orbitStepTimer) {
        cancelAnimationFrame(this._orbitStepTimer);
        this._orbitStepTimer = null;
      }
      this.map?.stop?.();
      this.callbacks.onOrbitChange?.(false);
      if (this.map) {
        const c = this.map.getCenter();
        this.callbacks.onViewChange?.({
          lat: c.lat,
          lng: c.lng,
          zoom: this.map.getZoom(),
          pitch: this.map.getPitch(),
          bearing: this.map.getBearing(),
          style: this.currentStyle,
        });
      }
    }
  }
  toggleOrbit3D() {
    if (this._orbitActive) {
      this.stopOrbit3D();
      return false;
    }
    return this.startOrbit3D();
  }
}
