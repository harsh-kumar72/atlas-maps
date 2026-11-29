/**
 * Persistent client store (localStorage + URL hash sync) for saved places,
 * Home/Work shortcuts, search history, and user preferences.
 */

const STORAGE_KEY = "atlas_maps_state_v1";

const DEFAULT_STATE = {
  savedPlaces: [],
  recentSearches: [],
  home: null,
  work: null,
  settings: {
    units: "metric",
    mapStyle: "street",
    globe: true,
    buildings3D: true,
    terrain3D: true,
    transitOverlay: false,
    bikeOverlay: false,
    trafficOverlay: false,
    tomtomApiKey: "",
  },
};

export function loadStore() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_STATE);
    const parsed = JSON.parse(raw);
    return {
      ...structuredClone(DEFAULT_STATE),
      ...parsed,
      settings: {
        ...DEFAULT_STATE.settings,
        ...(parsed.settings || {}),
      },
    };
  } catch {
    return structuredClone(DEFAULT_STATE);
  }
}

export function saveStore(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function addRecentSearch(state, place) {
  if (!place) return state;
  const hasCoords = Number.isFinite(place.lat) && Number.isFinite(place.lng);
  const rawName = String(place.name || place.query || "").trim();
  if (!rawName) return state;

  const normName = rawName.toLowerCase();
  const existingResolved = !hasCoords
    ? state.recentSearches.find(
        (p) =>
          Number.isFinite(p.lat) &&
          Number.isFinite(p.lng) &&
          String(p.name || "").trim().toLowerCase() === normName
      )
    : null;

  const itemToSave = existingResolved
    ? { ...existingResolved, timestamp: Date.now() }
    : hasCoords
    ? {
        name: rawName,
        subtitle: place.subtitle || "",
        lat: place.lat,
        lng: place.lng,
        category: place.category || "place",
        kind: "place",
        timestamp: Date.now(),
      }
    : {
        name: rawName,
        query: String(place.query || rawName).trim(),
        subtitle: place.subtitle || "Recent search query",
        lat: null,
        lng: null,
        category: "search",
        kind: "query",
        timestamp: Date.now(),
      };

  const filtered = state.recentSearches.filter((p) => {
    const pName = String(p.name || p.query || "").trim().toLowerCase();
    if (hasCoords && Number.isFinite(p.lat) && Number.isFinite(p.lng)) {
      if (Math.abs(p.lat - place.lat) < 1e-4 && Math.abs(p.lng - place.lng) < 1e-4) {
        return false;
      }
    }
    if (pName === normName && (!Number.isFinite(p.lat) || Boolean(existingResolved))) {
      return false;
    }
    return true;
  });

  state.recentSearches = [itemToSave, ...filtered].slice(0, 25);
  saveStore(state);
  return state;
}

export function removeRecentSearch(state, index) {
  if (!Array.isArray(state.recentSearches)) return state;
  if (index >= 0 && index < state.recentSearches.length) {
    state.recentSearches.splice(index, 1);
    saveStore(state);
  }
  return state;
}

export function clearRecentSearches(state) {
  state.recentSearches = [];
  saveStore(state);
  return state;
}

export function savePlaceToList(state, place, listName = "Favorites") {
  const existingIdx = state.savedPlaces.findIndex(
    (p) =>
      Math.abs(p.lat - place.lat) < 1e-4 &&
      Math.abs(p.lng - place.lng) < 1e-4 &&
      p.list === listName
  );
  if (existingIdx >= 0) {
    state.savedPlaces.splice(existingIdx, 1);
  } else {
    state.savedPlaces.unshift({
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name: place.name,
      subtitle: place.subtitle || "",
      lat: place.lat,
      lng: place.lng,
      category: place.category || "place",
      list: listName,
      savedAt: Date.now(),
    });
  }
  saveStore(state);
  return existingIdx < 0;
}

export function isPlaceSaved(state, place) {
  if (!place) return false;
  return state.savedPlaces.some(
    (p) => Math.abs(p.lat - place.lat) < 1e-4 && Math.abs(p.lng - place.lng) < 1e-4
  );
}

export function encodeMapHash({ lat, lng, zoom, pitch = 0, bearing = 0, style = "street" }) {
  return `#map=${zoom.toFixed(2)}/${lat.toFixed(5)}/${lng.toFixed(5)}/${Math.round(pitch)}/${Math.round(bearing)}/${style}`;
}

export function parseMapHash(hashStr) {
  if (!hashStr || !hashStr.startsWith("#map=")) return null;
  const parts = hashStr.slice(5).split("/");
  if (parts.length < 3) return null;
  const zoom = Number(parts[0]);
  const lat = Number(parts[1]);
  const lng = Number(parts[2]);
  const pitch = parts[3] ? Number(parts[3]) : 0;
  const bearing = parts[4] ? Number(parts[4]) : 0;
  const style = parts[5] || "street";
  if (
    !Number.isFinite(zoom) ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return null;
  }
  return { zoom, lat, lng, pitch, bearing, style };
}
