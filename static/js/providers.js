/**
 * Geospatial data providers:
 * - Geocoding & Autocomplete: Coordinate Parser + Photon + Nominatim
 * - Routing: Valhalla (primary, precision 6 + avoid flags) + OSRM (fallback, geojson)
 * - Elevation & Weather: Open-Meteo
 * - POIs & Transit: Overpass API
 * - Street-Level Imagery: Panoramax + Wikimedia Commons Geosearch
 */

import {
  decodePolyline,
  haversineMeters,
  parseCoordinates,
  validateRoute,
} from "./geo.js";

const PROXY_BASE = "/api/proxy?url=";
const KNOWN_STATIC_HOST_RE = /\.(github\.io|pages\.dev|netlify\.app|vercel\.app)$/i;
let _proxyAvailable =
  typeof location === "object" && KNOWN_STATIC_HOST_RE.test(location.hostname || "")
    ? false
    : null;

export function hasBackendProxy() {
  return _proxyAvailable !== false;
}

function isStaticFallbackResponse(resp) {
  if (!resp) return false;
  if (resp.status === 404 || resp.status === 405 || resp.status === 501) return true;
  const ct = (resp.headers.get("content-type") || "").toLowerCase();
  return ct.includes("text/html");
}

async function fetchJson(url, options = {}) {
  const { method = "GET", body = null, headers = {}, useProxy = true, signal = null, timeoutMs = 16000 } = options;
  const tryProxyFirst = Boolean(useProxy && _proxyAvailable !== false);

  const ctrl = new AbortController();
  const onParentAbort = () => ctrl.abort();
  if (signal) {
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    signal.addEventListener("abort", onParentAbort, { once: true });
  }
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);

  let resp;
  try {
    const fetchInit = { method, body, headers, signal: ctrl.signal };
    if (tryProxyFirst) {
      const proxyUrl = `${PROXY_BASE}${encodeURIComponent(url)}`;
      try {
        resp = await fetch(proxyUrl, fetchInit);
        if (isStaticFallbackResponse(resp)) {
          _proxyAvailable = false;
          resp = await fetch(url, fetchInit);
        } else {
          _proxyAvailable = true;
        }
      } catch (err) {
        if (err?.name === "AbortError") throw err;
        _proxyAvailable = false;
        resp = await fetch(url, fetchInit);
      }
    } else {
      resp = await fetch(url, fetchInit);
    }
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", onParentAbort);
  }

  if (!resp.ok) {
    const rawTxt = await resp.text().catch(() => "");
    const cleanTxt = rawTxt.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    throw new Error(`HTTP ${resp.status}: ${cleanTxt.slice(0, 120)}`);
  }
  return resp.json();
}

const OVERPASS_MIRRORS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];

async function fetchOverpassJson(query, options = {}) {
  const { signal = null, timeoutMs = 8500 } = options;
  let lastErr = null;
  for (const base of OVERPASS_MIRRORS) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    try {
      return await fetchJson(`${base}?data=${encodeURIComponent(query)}`, { signal, timeoutMs });
    } catch (err) {
      if (err?.name === "AbortError" && signal?.aborted) throw err;
      lastErr = err;
    }
  }
  throw lastErr || new Error("All Overpass mirrors unavailable");
}

function formatPhotonSubtitle(props) {
  const parts = [
    props.street ? `${props.housenumber ? props.housenumber + " " : ""}${props.street}` : null,
    props.city || props.town || props.village || props.county,
    props.state,
    props.country,
  ].filter(Boolean);
  return [...new Set(parts)].join(", ");
}

function normalizePhotonFeature(feat) {
  const [lng, lat] = feat.geometry?.coordinates || [];
  const p = feat.properties || {};
  const name = p.name || p.street || p.city || "Unnamed Place";
  return {
    id: `photon_${p.osm_id || `${lat}_${lng}`}`,
    name,
    subtitle: formatPhotonSubtitle(p),
    lat,
    lng,
    category: p.osm_value || p.osm_key || "place",
    bbox: feat.properties?.extent || null,
    source: "Photon",
    osmTags: {},
  };
}

function normalizeNominatimItem(item) {
  const lat = Number(item.lat);
  const lng = Number(item.lon);
  const displayParts = (item.display_name || "").split(",").map((s) => s.trim());
  const name = item.name || displayParts[0] || "Unnamed Place";
  const subtitle = displayParts.slice(1).join(", ");
  let bbox = null;
  if (Array.isArray(item.boundingbox) && item.boundingbox.length === 4) {
    // Nominatim boundingbox is [south, north, west, east]
    const [s, n, w, e] = item.boundingbox.map(Number);
    bbox = [w, s, e, n];
  }
  return {
    id: `nom_${item.place_id || `${lat}_${lng}`}`,
    name,
    subtitle,
    lat,
    lng,
    category: item.type || item.class || "place",
    importance: Number(item.importance) || 0,
    bbox,
    source: "Nominatim",
    osmTags: item.extratags || {},
    address: item.address || {},
  };
}

function deduplicatePlaces(places) {
  const out = [];
  for (const cand of places) {
    if (!Number.isFinite(cand.lat) || !Number.isFinite(cand.lng)) continue;
    const dup = out.some(
      (existing) =>
        haversineMeters(existing, cand) < 120 &&
        existing.name.toLowerCase() === cand.name.toLowerCase()
    );
    if (!dup) out.push(cand);
  }
  return out;
}

export async function reverseGeocode(lat, lng) {
  const nomUrl = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat.toFixed(6)}&lon=${lng.toFixed(6)}&addressdetails=1&extratags=1`;
  try {
    const data = await fetchJson(nomUrl);
    if (data && !data.error) {
      return normalizeNominatimItem(data);
    }
  } catch {
    // Fall through to Photon reverse geocoding
  }
  try {
    const photonUrl = `https://photon.komoot.io/reverse?lat=${lat.toFixed(6)}&lon=${lng.toFixed(6)}`;
    const data = await fetchJson(photonUrl);
    if (Array.isArray(data?.features) && data.features.length > 0) {
      return normalizePhotonFeature(data.features[0]);
    }
  } catch {
    // Fallback cleanly to coordinate representation
  }
  return {
    id: `coord_${lat.toFixed(5)}_${lng.toFixed(5)}`,
    name: `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
    subtitle: "Pinned geographic coordinates",
    lat,
    lng,
    category: "coordinates",
    source: "Coordinates",
    osmTags: {},
  };
}

export async function searchPlaces(query, biasCenter = null) {
  const trimmed = (query || "").trim();
  if (!trimmed) return [];

  const exactCoord = parseCoordinates(trimmed);
  if (exactCoord) {
    const rev = await reverseGeocode(exactCoord.lat, exactCoord.lng);
    return [
      {
        ...rev,
        lat: exactCoord.lat,
        lng: exactCoord.lng,
        name: `${exactCoord.lat.toFixed(5)}, ${exactCoord.lng.toFixed(5)}`,
        subtitle: rev.subtitle ? `Exact coordinates · ${rev.name}, ${rev.subtitle}` : "Exact coordinates",
        source: "Exact Coordinates",
      },
    ];
  }

  let photonUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(trimmed)}&limit=7`;
  let nomUrl = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&extratags=1&limit=7&q=${encodeURIComponent(trimmed)}`;
  if (biasCenter && Number.isFinite(biasCenter.lat) && Number.isFinite(biasCenter.lng)) {
    photonUrl += `&lat=${biasCenter.lat.toFixed(4)}&lon=${biasCenter.lng.toFixed(4)}`;
    const minLon = Math.max(-180, biasCenter.lng - 1.5).toFixed(4);
    const maxLon = Math.min(180, biasCenter.lng + 1.5).toFixed(4);
    const minLat = Math.max(-90, biasCenter.lat - 1.5).toFixed(4);
    const maxLat = Math.min(90, biasCenter.lat + 1.5).toFixed(4);
    nomUrl += `&viewbox=${minLon},${maxLat},${maxLon},${minLat}`;
  }

  const [photonRes, nomRes] = await Promise.allSettled([
    fetchJson(photonUrl),
    fetchJson(nomUrl),
  ]);

  const combined = [];
  if (nomRes.status === "fulfilled" && Array.isArray(nomRes.value)) {
    combined.push(...nomRes.value.map(normalizeNominatimItem));
  }
  if (photonRes.status === "fulfilled" && Array.isArray(photonRes.value?.features)) {
    combined.push(...photonRes.value.features.map(normalizePhotonFeature));
  }

  const deduped = deduplicatePlaces(combined);
  const qLower = trimmed.toLowerCase();
  const scorePlace = (p) => {
    const cat = (p.category || "").toLowerCase();
    const nameL = (p.name || "").toLowerCase();
    let score = (p.importance || 0) * 1.5;
    if (nameL.startsWith(qLower)) score += 1.6;
    if (cat === "construction" || cat === "proposed") score -= 3.0;
    if (qLower.includes("airport") && (cat === "aerodrome" || cat === "terminal")) score += 2.6;
    if ((qLower.includes("junction") || qLower.includes("station")) && (cat === "station" || cat === "halt")) score += 1.8;
    if (biasCenter && Number.isFinite(biasCenter.lat) && Number.isFinite(biasCenter.lng) && !trimmed.includes(",")) {
      const d = haversineMeters(biasCenter, p);
      if (d < 120000) score += 1.5;
      score -= Math.min(d / 1e7, 1.0);
    }
    return score;
  };
  deduped.sort((a, b) => scorePlace(b) - scorePlace(a));
  return deduped.slice(0, 10);
}

const VALHALLA_MANEUVER_ICONS = {
  1: "↑", 2: "↑", 3: "↑", 4: "🏁", 5: "🏁", 6: "🏁",
  7: "→", 8: "↗", 9: "↗", 10: "→", 11: "↘", 12: "↶", 13: "↶",
  14: "↖", 15: "←", 16: "↙", 17: "↑", 18: "↗", 19: "↖",
  20: "↗", 21: "↖", 22: "↑", 23: "↗", 24: "↖", 25: "Merge",
  26: "⟳", 27: "⟳", 28: "⛴", 29: "⛴",
};

function parseValhallaTrip(trip, waypoints, mode, requestedAvoids) {
  const geometry = [];
  const steps = [];

  for (const leg of trip.legs || []) {
    const legPts = decodePolyline(leg.shape, 6);
    const offset = geometry.length;
    if (offset > 0 && legPts.length > 0) {
      geometry.push(...legPts.slice(1));
    } else {
      geometry.push(...legPts);
    }

    for (const man of leg.maneuvers || []) {
      const idx = Math.min(legPts.length - 1, Math.max(0, man.begin_shape_index || 0));
      const anchor = legPts[idx] || waypoints[0];
      steps.push({
        instruction: man.instruction || "Continue",
        streetNames: (man.street_names || []).join(" / "),
        distanceM: (man.length || 0) * 1000,
        durationS: man.time || 0,
        icon: VALHALLA_MANEUVER_ICONS[man.type] || "•",
        lat: anchor.lat,
        lng: anchor.lng,
      });
    }
  }

  const distanceM = (trip.summary?.length || 0) * 1000;
  const durationS = trip.summary?.time || 0;
  const validation = validateRoute(waypoints, geometry, distanceM);
  const warnings = [...validation.warnings];
  if (requestedAvoids.length > 0) {
    // Valhalla honors avoid flags natively
  }

  const firstRoad = steps.find((s) => s.streetNames)?.streetNames;
  return {
    engine: "Valhalla",
    mode,
    distanceM,
    durationS,
    summary: firstRoad ? `via ${firstRoad}` : "Recommended route",
    geometry,
    steps,
    validation: {
      ...validation,
      warnings,
    },
  };
}

async function routeWithValhalla(waypoints, mode, options) {
  const costingMap = {
    driving: "auto",
    walking: "pedestrian",
    cycling: "bicycle",
  };
  const costing = costingMap[mode] || "auto";
  const costingOptions = {};
  if (costing === "auto") {
    costingOptions.auto = {
      use_highways: options.avoidHighways ? 0.0 : 1.0,
      use_tolls: options.avoidTolls ? 0.0 : 1.0,
      use_ferry: options.avoidFerries ? 0.0 : 0.5,
    };
  } else {
    costingOptions[costing] = {
      use_ferry: options.avoidFerries ? 0.0 : 0.5,
    };
  }

  const payload = {
    locations: waypoints.map((wp, idx) => ({
      lat: wp.lat,
      lon: wp.lng,
      type: idx === 0 || idx === waypoints.length - 1 ? "break" : "break_through",
    })),
    costing,
    costing_options: costingOptions,
    alternates: waypoints.length === 2 ? 2 : 0,
    directions_options: { units: "kilometers" },
  };

  const data = await fetchJson("https://valhalla1.openstreetmap.de/route", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  const requestedAvoids = [
    options.avoidHighways && "highways",
    options.avoidTolls && "tolls",
    options.avoidFerries && "ferries",
  ].filter(Boolean);

  const routes = [];
  if (data.trip) {
    routes.push(parseValhallaTrip(data.trip, waypoints, mode, requestedAvoids));
  }
  if (Array.isArray(data.alternates)) {
    for (const alt of data.alternates) {
      if (alt.trip) {
        routes.push(parseValhallaTrip(alt.trip, waypoints, mode, requestedAvoids));
      }
    }
  }
  return routes;
}

async function routeWithOSRM(waypoints, mode, options) {
  const profileMap = {
    driving: "driving",
    walking: "foot",
    cycling: "bike",
  };
  const profile = profileMap[mode] || "driving";
  const coordStr = waypoints.map((wp) => `${wp.lng.toFixed(6)},${wp.lat.toFixed(6)}`).join(";");
  const url = `https://router.project-osrm.org/route/v1/${profile}/${coordStr}?overview=full&geometries=geojson&steps=true&alternatives=${waypoints.length === 2 ? "true" : "false"}`;

  const data = await fetchJson(url);
  if (data.code !== "Ok" || !Array.isArray(data.routes) || data.routes.length === 0) {
    throw new Error(data.message || "No road route found between waypoints.");
  }

  const hasAvoids = options.avoidHighways || options.avoidTolls || options.avoidFerries;
  return data.routes.map((r) => {
    const geometry = (r.geometry?.coordinates || []).map(([lng, lat]) => ({ lat, lng }));
    const steps = [];
    for (const leg of r.legs || []) {
      for (const st of leg.steps || []) {
        const [lng, lat] = st.maneuver?.location || [waypoints[0].lng, waypoints[0].lat];
        const mod = st.maneuver?.modifier || "";
        const type = st.maneuver?.type || "continue";
        const road = st.name ? ` onto ${st.name}` : "";
        const instruction =
          type === "arrive"
            ? "Arrive at destination"
            : type === "depart"
            ? `Head ${mod || "straight"}${road}`
            : `${type} ${mod}${road}`.replace(/\s+/g, " ").trim();
        steps.push({
          instruction: instruction.charAt(0).toUpperCase() + instruction.slice(1),
          streetNames: st.name || "",
          distanceM: st.distance || 0,
          durationS: st.duration || 0,
          icon: mod.includes("left") ? "←" : mod.includes("right") ? "→" : "↑",
          lat,
          lng,
        });
      }
    }
    const validation = validateRoute(waypoints, geometry, r.distance);
    const warnings = [...validation.warnings];
    if (hasAvoids) {
      warnings.push("OSRM fallback engine does not enforce avoid-highways/tolls/ferries preferences.");
    }
    return {
      engine: "OSRM (Fallback)",
      mode,
      distanceM: r.distance,
      durationS: r.duration,
      summary: r.legs?.[0]?.summary ? `via ${r.legs[0].summary}` : "Route via OSRM",
      geometry,
      steps,
      validation: { ...validation, warnings },
    };
  });
}

export async function computeRoutes(waypoints, mode = "driving", options = {}) {
  if (!waypoints || waypoints.length < 2) {
    throw new Error("Choose both an origin and a destination.");
  }

  if (mode === "transit") {
    const [originStops, destStops, walkFallback] = await Promise.allSettled([
      searchNearbyPOIs(waypoints[0], "transit", 1200),
      searchNearbyPOIs(waypoints[waypoints.length - 1], "transit", 1200),
      routeWithValhalla(waypoints, "walking", options).catch(() =>
        routeWithOSRM(waypoints, "walking", options)
      ),
    ]);

    const routes =
      walkFallback.status === "fulfilled" && walkFallback.value.length > 0
        ? walkFallback.value.map((r) => ({
            ...r,
            mode: "transit",
            summary: "Transit corridor & walking connector",
            transitStops: {
              origin: originStops.status === "fulfilled" ? originStops.value.slice(0, 5) : [],
              destination: destStops.status === "fulfilled" ? destStops.value.slice(0, 5) : [],
            },
            validation: {
              ...r.validation,
              warnings: [
                ...r.validation.warnings,
                "Live global GTFS transit timetables require a paid/local transit feed. Showing nearby transit stations and walking connector instead of fabricated bus/train times.",
              ],
            },
          }))
        : [];

    if (routes.length === 0) {
      throw new Error(
        "No transit timetable feed is configured and no pedestrian connector was found."
      );
    }
    return routes;
  }

  let routes;
  try {
    routes = await routeWithValhalla(waypoints, mode, options);
  } catch {
    routes = await routeWithOSRM(waypoints, mode, options);
  }

  const invalid = routes.find((r) => !r.validation.valid);
  if (invalid && routes.every((r) => !r.validation.valid)) {
    throw new Error(invalid.validation.errors.join(" "));
  }
  return routes.filter((r) => r.validation.valid);
}

export async function fetchElevationProfile(geometry) {
  if (!geometry || geometry.length < 2) return [];
  const sampleCount = Math.min(24, geometry.length);
  const sampled = [];
  let cumDist = 0;
  const cumDistances = [0];
  for (let i = 1; i < geometry.length; i++) {
    cumDist += haversineMeters(geometry[i - 1], geometry[i]);
    cumDistances.push(cumDist);
  }

  for (let s = 0; s < sampleCount; s++) {
    const idx = Math.min(
      geometry.length - 1,
      Math.round((s / Math.max(1, sampleCount - 1)) * (geometry.length - 1))
    );
    sampled.push({ pt: geometry[idx], distM: cumDistances[idx] });
  }

  const lats = sampled.map((s) => s.pt.lat.toFixed(5)).join(",");
  const lngs = sampled.map((s) => s.pt.lng.toFixed(5)).join(",");
  const url = `https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lngs}`;
  const data = await fetchJson(url);
  if (!Array.isArray(data.elevation)) return [];
  return sampled.map((s, i) => ({
    distM: s.distM,
    elevationM: data.elevation[i],
  }));
}

const OVERPASS_CATEGORY_QUERIES = {
  restaurant: '["amenity"~"restaurant|fast_food|food_court"]',
  cafe: '["amenity"="cafe"]',
  hotel: '["tourism"~"hotel|motel|hostel|guest_house"]',
  fuel: '["amenity"="fuel"]',
  supermarket: '["shop"~"supermarket|convenience|grocery"]',
  hospital: '["amenity"~"hospital|clinic|pharmacy"]',
  parking: '["amenity"="parking"]',
  charging_station: '["amenity"="charging_station"]',
  atm: '["amenity"~"atm|bank"]',
  transit: '["public_transport"~"station|stop_position|platform"]',
};

const CATEGORY_FALLBACK_TERMS = {
  restaurant: "restaurant",
  cafe: "cafe",
  hotel: "hotel",
  fuel: "fuel station",
  supermarket: "supermarket",
  hospital: "hospital",
  parking: "parking",
  charging_station: "charging station",
  atm: "atm",
  transit: "station",
};

export async function searchNearbyPOIs(center, category, radiusM = 2500) {
  const filter = OVERPASS_CATEGORY_QUERIES[category] || `["amenity"="${category}"]`;
  const query = `[out:json][timeout:12];(node${filter}(around:${radiusM},${center.lat.toFixed(5)},${center.lng.toFixed(5)});way${filter}(around:${radiusM},${center.lat.toFixed(5)},${center.lng.toFixed(5)}););out center 25;`;
  try {
    const data = await fetchOverpassJson(query);
    const elements = data.elements || [];
    const items = [];
    for (const el of elements) {
      const lat = el.lat ?? el.center?.lat;
      const lng = el.lon ?? el.center?.lon;
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const tags = el.tags || {};
      const name = tags.name || tags.brand || `${category.replace(/_/g, " ")} (OSM)`;
      const addr = [tags["addr:housenumber"], tags["addr:street"], tags["addr:city"]]
        .filter(Boolean)
        .join(" ");
      items.push({
        id: `osm_${el.type}_${el.id}`,
        name,
        subtitle: addr || tags.operator || category.replace(/_/g, " "),
        lat,
        lng,
        category,
        distanceM: haversineMeters(center, { lat, lng }),
        osmTags: tags,
        source: "Overpass OSM",
      });
    }
    items.sort((a, b) => a.distanceM - b.distanceM);
    return items.slice(0, 20);
  } catch {
    // Bounded Nominatim + Photon fallback when Overpass servers are overloaded
    const term = CATEGORY_FALLBACK_TERMS[category] || category.replace(/_/g, " ");
    const degPad = Math.max(0.03, radiusM / 111000);
    const minLon = (center.lng - degPad * 1.4).toFixed(4);
    const maxLon = (center.lng + degPad * 1.4).toFixed(4);
    const minLat = (center.lat - degPad * 1.4).toFixed(4);
    const maxLat = (center.lat + degPad * 1.4).toFixed(4);
    const nomUrl = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&extratags=1&limit=20&bounded=1&viewbox=${minLon},${maxLat},${maxLon},${minLat}&q=${encodeURIComponent(term)}`;
    const photonUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(term)}&lat=${center.lat.toFixed(4)}&lon=${center.lng.toFixed(4)}&limit=15`;

    const [nomRes, photonRes] = await Promise.allSettled([
      fetchJson(nomUrl),
      fetchJson(photonUrl),
    ]);

    const combined = [];
    if (nomRes.status === "fulfilled" && Array.isArray(nomRes.value)) {
      combined.push(...nomRes.value.map(normalizeNominatimItem));
    }
    if (photonRes.status === "fulfilled" && Array.isArray(photonRes.value?.features)) {
      combined.push(...photonRes.value.features.map(normalizePhotonFeature));
    }

    const maxDist = Math.max(radiusM * 2.5, 6500);
    const filtered = deduplicatePlaces(combined)
      .map((p) => ({ ...p, distanceM: haversineMeters(center, p) }))
      .filter((p) => p.distanceM <= maxDist);
    filtered.sort((a, b) => a.distanceM - b.distanceM);
    if (filtered.length > 0) return filtered.slice(0, 20);
    throw new Error("Nearby search providers temporarily unavailable");
  }
}

const WEATHER_CODES = {
  0: "Clear sky",
  1: "Mainly clear",
  2: "Partly cloudy",
  3: "Overcast",
  45: "Foggy",
  51: "Light drizzle",
  61: "Light rain",
  63: "Moderate rain",
  65: "Heavy rain",
  71: "Light snow",
  80: "Rain showers",
  95: "Thunderstorm",
};

export async function fetchWeather(lat, lng) {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m&timezone=auto`;
  const data = await fetchJson(url);
  if (!data.current) return null;
  return {
    tempC: data.current.temperature_2m,
    feelsLikeC: data.current.apparent_temperature,
    windKmh: data.current.wind_speed_10m,
    condition: WEATHER_CODES[data.current.weather_code] || `Code ${data.current.weather_code}`,
    timezone: data.timezone || "",
  };
}

const _streetPhotoCache = new Map();

export async function fetchStreetPhotos(lat, lng) {
  const cacheKey = `${lat.toFixed(3)},${lng.toFixed(3)}`;
  const cached = _streetPhotoCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < 90_000) {
    return cached.photos;
  }

  const panoramaxUrl = `https://api.panoramax.xyz/api/search?place_position=${lng.toFixed(5)},${lat.toFixed(5)}&place_distance=0-600&limit=16`;
  const buildWikiUrl = (radiusM, limit) =>
    `https://commons.wikimedia.org/w/api.php?action=query&generator=geosearch&ggscoord=${lat.toFixed(5)}|${lng.toFixed(5)}&ggsradius=${radiusM}&ggslimit=${limit}&ggsnamespace=6&prop=imageinfo|coordinates&iiprop=url|size|extmetadata&iiurlwidth=1280&format=json&origin=*`;

  const [panoRes, wikiRes] = await Promise.allSettled([
    fetchJson(panoramaxUrl),
    fetchJson(buildWikiUrl(600, 10), { useProxy: false }),
  ]);

  const photos = [];
  const seenUrls = new Set();

  if (panoRes.status === "fulfilled" && Array.isArray(panoRes.value?.features)) {
    for (const f of panoRes.value.features) {
      const sd = f.assets?.sd?.href || f.assets?.thumb?.href;
      const hd = f.assets?.hd?.href || sd;
      if (!sd || seenUrls.has(sd)) continue;
      seenUrls.add(sd);

      const props = f.properties || {};
      const fov = Number(props["pers:interior_orientation"]?.field_of_view);
      const projType = String(props.exif?.["Xmp.GPano.ProjectionType"] || "").toLowerCase();
      const is360 = fov >= 300 || projType === "equirectangular";
      const [pLng, pLat] = Array.isArray(f.geometry?.coordinates) ? f.geometry.coordinates : [lng, lat];
      const azimuth = Number.isFinite(Number(props["view:azimuth"])) ? Number(props["view:azimuth"]) : null;
      const dateStr = props.datetime?.slice(0, 10) || "street-level";

      photos.push({
        id: f.id || sd,
        url: sd,
        fullUrl: hd,
        thumbUrl: f.assets?.thumb?.href || sd,
        caption: is360 ? `360° Panoramax (${dateStr})` : `Panoramax street view (${dateStr})`,
        source: "Panoramax",
        lat: Number(pLat),
        lng: Number(pLng),
        azimuth,
        is360,
        distanceM: Math.round(haversineMeters({ lat, lng }, { lat: Number(pLat), lng: Number(pLng) })),
      });
    }
  }

  const pushWikiPages = (wikiVal) => {
    const pages = wikiVal?.query?.pages;
    if (!pages) return;
    for (const page of Object.values(pages)) {
      const info = page.imageinfo?.[0];
      const thumb = info?.thumburl || info?.url;
      const full = info?.url || thumb;
      if (!thumb || seenUrls.has(full)) continue;
      seenUrls.add(full);

      const title = (page.title || "").replace(/^File:/, "");
      const coord = page.coordinates?.[0];
      const pLat = Number.isFinite(Number(coord?.lat)) ? Number(coord.lat) : lat;
      const pLng = Number.isFinite(Number(coord?.lon)) ? Number(coord.lon) : lng;
      const is360 =
        Number(info?.width) >= Number(info?.height) * 1.92 &&
        /360|equirectangular|panoram/i.test(title);

      photos.push({
        id: `wiki-${page.pageid || title}`,
        url: thumb,
        fullUrl: full,
        thumbUrl: thumb,
        caption: title,
        source: "Wikimedia Commons",
        lat: pLat,
        lng: pLng,
        azimuth: null,
        is360,
        distanceM: Math.round(haversineMeters({ lat, lng }, { lat: pLat, lng: pLng })),
      });
    }
  };

  if (wikiRes.status === "fulfilled") {
    pushWikiPages(wikiRes.value);
  }

  if (photos.length < 3) {
    try {
      const wideWiki = await fetchJson(buildWikiUrl(2500, 12), { useProxy: false });
      pushWikiPages(wideWiki);
    } catch {
      // Optional wider Wikimedia search
    }
  }

  photos.sort((a, b) => {
    if (a.is360 !== b.is360) return a.is360 ? -1 : 1;
    return (a.distanceM ?? 99999) - (b.distanceM ?? 99999);
  });

  if (photos.length > 0) {
    _streetPhotoCache.set(cacheKey, { ts: Date.now(), photos });
  }
  return photos;
}

export async function fetchDestinationBuildings(lat, lng, options = {}) {
  const query = `[out:json][timeout:8];(way["building"](around:170,${lat.toFixed(5)},${lng.toFixed(5)}););out geom 60;`;
  const data = await fetchOverpassJson(query, { signal: options.signal, timeoutMs: 8000 });
  const elements = data.elements || [];
  const features = [];
  let closestIdx = -1;
  let closestDist = Infinity;

  for (const el of elements) {
    if (!Array.isArray(el.geometry) || el.geometry.length < 3) continue;
    const ring = el.geometry.map((pt) => [pt.lon, pt.lat]);
    const first = ring[0];
    const last = ring[ring.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) {
      ring.push(first);
    }
    const tags = el.tags || {};
    const parsedH = parseFloat(tags.height);
    const parsedLv = parseFloat(tags["building:levels"]);
    const height = Number.isFinite(parsedH)
      ? parsedH
      : Number.isFinite(parsedLv)
      ? Math.max(4, parsedLv * 3.5)
      : 16;

    // Centroid approximation for target matching
    let sumLat = 0;
    let sumLng = 0;
    for (const [bLng, bLat] of ring) {
      sumLat += bLat;
      sumLng += bLng;
    }
    const cLat = sumLat / ring.length;
    const cLng = sumLng / ring.length;
    const d = haversineMeters({ lat, lng }, { lat: cLat, lng: cLng });
    if (d < closestDist) {
      closestDist = d;
      closestIdx = features.length;
    }

    features.push({
      type: "Feature",
      properties: {
        id: el.id,
        name: tags.name || "Building",
        height,
        isTarget: false,
      },
      geometry: {
        type: "Polygon",
        coordinates: [ring],
      },
    });
  }

  if (closestIdx >= 0) {
    features[closestIdx].properties.isTarget = true;
    features[closestIdx].properties.height = Math.max(
      24,
      features[closestIdx].properties.height
    );
  }

  return { type: "FeatureCollection", features };
}

export async function fetchTrafficConditions(bounds, tomtomKey = "", options = {}) {
  const { signal = null } = options;
  const incidents = [];
  let source = "OSM Roadworks";

  if (tomtomKey && bounds) {
    // Clamp bbox span to stay comfortably within TomTom's 10,000 km² limit
    const midLat = (bounds.south + bounds.north) / 2;
    const midLng = (bounds.west + bounds.east) / 2;
    const halfLat = Math.min(0.35, Math.max(0.02, (bounds.north - bounds.south) / 2));
    const halfLng = Math.min(0.35, Math.max(0.02, (bounds.east - bounds.west) / 2));
    const bbox = `${(midLng - halfLng).toFixed(4)},${(midLat - halfLat).toFixed(4)},${(midLng + halfLng).toFixed(4)},${(midLat + halfLat).toFixed(4)}`;
    const fields =
      "{incidents{type,geometry{type,coordinates},properties{iconCategory,magnitudeOfDelay,events{description}}}}";
    const url = `https://api.tomtom.com/traffic/services/5/incidentDetails?key=${encodeURIComponent(
      tomtomKey
    )}&bbox=${bbox}&fields=${encodeURIComponent(fields)}&language=en-US&t=-1&timeValidityFilter=present`;
    const data = await fetchJson(url);
    source = "TomTom Live Traffic";
    for (const inc of data.incidents || []) {
      const coords = inc.geometry?.coordinates;
      const pt =
        inc.geometry?.type === "Point"
          ? coords
          : Array.isArray(coords?.[0])
          ? coords[0]
          : null;
      if (!pt || pt.length < 2) continue;
      const desc =
        inc.properties?.events?.[0]?.description ||
        `Traffic Incident (severity ${inc.properties?.magnitudeOfDelay ?? "?"})`;
      incidents.push({
        lat: pt[1],
        lng: pt[0],
        title: desc,
        severity: inc.properties?.magnitudeOfDelay || 2,
        source: "TomTom",
      });
    }
    return { source, incidents };
  }

  // Free live OpenStreetMap roadworks & road-closure query
  if (bounds) {
    const latSpan = bounds.north - bounds.south;
    const lngSpan = bounds.east - bounds.west;
    if (latSpan <= 0.6 && lngSpan <= 0.6) {
      const q = `[out:json][timeout:10];(way["highway"="construction"](${bounds.south.toFixed(
        4
      )},${bounds.west.toFixed(4)},${bounds.north.toFixed(4)},${bounds.east.toFixed(
        4
      )});node["highway"="construction"](${bounds.south.toFixed(4)},${bounds.west.toFixed(
        4
      )},${bounds.north.toFixed(4)},${bounds.east.toFixed(4)}););out center 25;`;
      const data = await fetchOverpassJson(q, { signal, timeoutMs: 8000 });
      for (const el of data.elements || []) {
        const lat = el.lat ?? el.center?.lat;
        const lng = el.lon ?? el.center?.lon;
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        const tags = el.tags || {};
        incidents.push({
          lat,
          lng,
          title: tags.name ? `Construction: ${tags.name}` : "Road construction / closure (OSM)",
          severity: 2,
          source: "Overpass OSM",
        });
      }
    }
  }

  return { source, incidents };
}

export async function fetchTomTomRouteTraffic(waypoints, tomtomKey) {
  if (!tomtomKey || !waypoints || waypoints.length < 2) return null;
  const path = waypoints.map((wp) => `${wp.lat.toFixed(5)},${wp.lng.toFixed(5)}`).join(":");
  const url = `https://api.tomtom.com/routing/1/calculateRoute/${path}/json?traffic=true&key=${encodeURIComponent(
    tomtomKey
  )}`;
  const data = await fetchJson(url);
  const summary = data.routes?.[0]?.summary;
  if (!summary) return null;
  return {
    travelTimeS: summary.travelTimeInSeconds,
    trafficDelayS: summary.trafficDelayInSeconds || 0,
    lengthM: summary.lengthInMeters,
  };
}
