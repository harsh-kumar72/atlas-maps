/**
 * Atlas Maps application orchestrator: connects MapController, Providers,
 * persistent Store, and UI Drawer/Navigation/Measurement workflows.
 */

import {
  buildGeoJSON,
  buildGPX,
  formatArea,
  formatCoords,
  formatDistance,
  formatDuration,
  parseCoordinates,
  polygonAreaSqMeters,
  polylineLengthMeters,
} from "./geo.js";
import { MapController } from "./mapView.js";
import { Panorama360Viewer } from "./panorama360.js";
import {
  computeRoutes,
  fetchDestinationBuildings,
  fetchElevationProfile,
  fetchStreetPhotos,
  fetchTomTomRouteTraffic,
  fetchTrafficConditions,
  fetchWeather,
  hasBackendProxy,
  reverseGeocode,
  searchNearbyPOIs,
  searchPlaces,
} from "./providers.js";
import { getVisibleHorizonSummary } from "./starfield.js";
import {
  addRecentSearch,
  clearRecentSearches,
  encodeMapHash,
  isPlaceSaved,
  loadStore,
  parseMapHash,
  removeRecentSearch,
  savePlaceToList,
  saveStore,
} from "./store.js";
import {
  escapeHtml,
  formatRelativeTime,
  renderDirectionsHtml,
  renderPlaceDetailsHtml,
  renderSavedHtml,
  renderSearchResultsHtml,
} from "./ui.js";

const store = loadStore();

const appState = {
  drawerMode: null, // "search" | "place" | "directions" | "saved"
  lastSearchQuery: "",
  searchResults: [],
  selectedPlace: null,
  selectedWeather: null,
  directions: {
    mode: "driving",
    waypoints: [
      { label: "", lat: null, lng: null },
      { label: "", lat: null, lng: null },
    ],
    options: { avoidHighways: false, avoidTolls: false, avoidFerries: false },
    routes: [],
    selectedRouteIndex: 0,
    elevationSamples: [],
    isRouting: false,
    errorMsg: "",
    pickingWaypointIndex: null,
  },
  measure: {
    active: false,
    points: [],
  },
  navSim: {
    active: false,
    paused: false,
    voice: false,
    timer: null,
    pointIndex: 0,
  },
  contextLatLng: null,
  acTimer: null,
  searchEpoch: 0,
  streetCoverageActive: false,
  streetPhotos: [],
  activePhotoIndex: 0,
  streetAnchor: null,
  panoViewer: null,
};

const AC_ICON_CLOCK = `<span class="ac-icon-badge recent"><svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="10" r="7"/><path d="M10 6.5V10l2.5 1.5"/></svg></span>`;
const AC_ICON_SEARCH = `<span class="ac-icon-badge"><svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="9" r="5.5"/><path d="M16 16l-3.1-3.1"/></svg></span>`;
const AC_ICON_PIN = `<span class="ac-icon-badge pin"><svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10 17.5s5.5-4.8 5.5-9.2a5.5 5.5 0 10-11 0c0 4.4 5.5 9.2 5.5 9.2z"/><circle cx="10" cy="8.3" r="1.8"/></svg></span>`;
const AC_ICON_CLOSE = `<svg viewBox="0 0 20 20" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><path d="M14.5 5.5l-9 9M5.5 5.5l9 9"/></svg>`;

const els = {
  searchInput: document.getElementById("search-input"),
  searchClear: document.getElementById("btn-search-clear"),
  searchGo: document.getElementById("btn-search-go"),
  autocomplete: document.getElementById("autocomplete-list"),
  drawer: document.getElementById("side-drawer"),
  drawerTitle: document.getElementById("drawer-title"),
  drawerBody: document.getElementById("drawer-body"),
  toast: document.getElementById("toast"),
  contextMenu: document.getElementById("context-menu"),
  ctxCoordsLabel: document.getElementById("ctx-coords-label"),
  layersPopover: document.getElementById("layers-popover"),
  layersToggle: document.getElementById("btn-layers-toggle"),
  measureCard: document.getElementById("measure-card"),
  measureDist: document.getElementById("measure-distance"),
  measureArea: document.getElementById("measure-area"),
  measureCount: document.getElementById("measure-count"),
  navBanner: document.getElementById("nav-live-banner"),
  navIcon: document.getElementById("nav-banner-icon"),
  navInstr: document.getElementById("nav-banner-instruction"),
  navMeta: document.getElementById("nav-banner-meta"),
  streetModal: document.getElementById("street-modal"),
  streetModalBody: document.getElementById("street-modal-body"),
  streetModalTitle: document.getElementById("street-modal-title"),
  streetModeBadge: document.getElementById("street-mode-badge"),
  view3dBar: document.getElementById("view-3d-bar"),
  view3dReadout: document.getElementById("view-3d-readout"),
  cursorCoords: document.getElementById("cursor-coords"),
  zoomReadout: document.getElementById("zoom-readout"),
  horizonStarsPill: document.getElementById("horizon-stars-pill"),
  trafficCard: document.getElementById("traffic-card"),
  trafficSourceBadge: document.getElementById("traffic-source-badge"),
  trafficStatusNote: document.getElementById("traffic-status-note"),
};

function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => els.toast.classList.add("hidden"), 2800);
}

function downloadFile(filename, content, mime = "application/octet-stream") {
  const blob = new Blob([content], { type: mime });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const mapCtrl = new MapController("map", {
  onCursorMove(lat, lng) {
    els.cursorCoords.textContent = formatCoords(lat, lng);
  },
  onViewChange(view) {
    els.zoomReadout.textContent = `Z ${view.zoom.toFixed(1)}`;
    els.cursorCoords.textContent = formatCoords(view.lat, view.lng);
    history.replaceState(null, "", encodeMapHash(view));
    updateHorizonStarsReadout(view);
    sync3DControlsUI(view.pitch);
    if (!mapCtrl.isOrbiting3D()) {
      if (store.settings.trafficOverlay) {
        refreshTrafficOverlay();
      }
      if (appState.streetCoverageActive) {
        refreshStreetCoverageOverlay();
      }
    }
  },
  onPitchChange(pitch) {
    sync3DControlsUI(pitch);
  },
  onOrbitChange(orbiting) {
    document.getElementById("btn-orbit-3d")?.classList.toggle("active", orbiting);
    const btnOrbit = document.getElementById("btn-orbit-3d");
    if (btnOrbit) btnOrbit.textContent = orbiting ? "❚❚ Stop Orbit" : "↻ 360° Orbit";
    sync3DControlsUI(mapCtrl.map?.getPitch?.() ?? 0);
  },
  onBearingChange(bearing) {
    const needle = document.getElementById("compass-needle");
    if (needle) needle.style.transform = `rotate(${-bearing}deg)`;
  },
  async onMapClick(lat, lng) {
    hideContextMenu();
    hideAutocomplete();

    if (appState.measure.active) {
      appState.measure.points.push({ lat, lng });
      updateMeasureUI();
      return;
    }

    if (appState.directions.pickingWaypointIndex != null) {
      const idx = appState.directions.pickingWaypointIndex;
      appState.directions.pickingWaypointIndex = null;
      const rev = await reverseGeocode(lat, lng);
      appState.directions.waypoints[idx] = {
        label: rev.name || formatCoords(lat, lng),
        lat,
        lng,
      };
      renderDirectionsPanel();
      if (allWaypointsResolved()) runRouteCalculation();
      return;
    }

    const rev = await reverseGeocode(lat, lng);
    openPlaceDetails(rev, false);
  },
  onContextMenu(lat, lng, clientX, clientY) {
    appState.contextLatLng = { lat, lng };
    els.ctxCoordsLabel.textContent = formatCoords(lat, lng);
    els.contextMenu.style.left = `${Math.min(window.innerWidth - 236, clientX)}px`;
    els.contextMenu.style.top = `${Math.min(window.innerHeight - 280, clientY)}px`;
    els.contextMenu.classList.remove("hidden");
  },
});

function hideContextMenu() {
  els.contextMenu.classList.add("hidden");
}

function hideAutocomplete() {
  els.autocomplete.classList.add("hidden");
}

function openDrawer(mode, title, html) {
  appState.drawerMode = mode;
  els.drawerTitle.textContent = title;
  els.drawerBody.innerHTML = html;
  els.drawer.classList.remove("hidden");
  document.body.classList.add("drawer-open");
}

function closeDrawer() {
  els.drawer.classList.add("hidden");
  document.body.classList.remove("drawer-open");
  appState.drawerMode = null;
}

function updateHorizonStarsReadout(view) {
  if (!els.horizonStarsPill) return;
  const showStars =
    (store.settings.globe !== false && view.zoom <= 5.5) ||
    (view.pitch >= 40 && (view.style === "dark" || view.style === "satellite"));
  if (!showStars) {
    els.horizonStarsPill.classList.add("hidden");
    return;
  }
  const stars = getVisibleHorizonSummary(view.lat, view.lng);
  if (stars.length === 0) {
    els.horizonStarsPill.classList.add("hidden");
    return;
  }
  els.horizonStarsPill.textContent =
    "Horizon Sky: " + stars.map((s) => `${s.name} (${s.dir} ${s.altDeg}°)`).join(" · ");
  els.horizonStarsPill.classList.remove("hidden");
}

let _trafficFetchTimer = null;
let _trafficAbortCtrl = null;
let _destBuildingAbortCtrl = null;
async function refreshTrafficOverlay() {
  if (!store.settings.trafficOverlay) {
    els.trafficCard?.classList.add("hidden");
    _trafficAbortCtrl?.abort();
    mapCtrl.setTrafficIncidents([]);
    return;
  }
  els.trafficCard?.classList.remove("hidden");
  clearTimeout(_trafficFetchTimer);
  _trafficFetchTimer = setTimeout(async () => {
    _trafficAbortCtrl?.abort();
    _trafficAbortCtrl = new AbortController();
    const { signal } = _trafficAbortCtrl;
    const key = store.settings.tomtomApiKey || "";
    const bounds = mapCtrl.getBounds();
    els.trafficSourceBadge.textContent = key ? "TomTom Live" : "Corridor Baseline";
    els.trafficSourceBadge.className = key ? "badge ok" : "badge";
    els.trafficStatusNote.textContent = key
      ? "Checking TomTom live incidents…"
      : "Baseline corridors active · checking OSM roadworks…";
    try {
      const { source, incidents } = await fetchTrafficConditions(bounds, key, { signal });
      if (signal.aborted) return;
      mapCtrl.setTrafficIncidents(incidents);
      if (key) {
        els.trafficStatusNote.textContent = `${source}: ${incidents.length} live incident${incidents.length === 1 ? "" : "s"} in view`;
      } else {
        els.trafficStatusNote.textContent =
          mapCtrl.getZoom() < 10
            ? "Zoom in (Z≥10) for road corridors & OSM roadworks, or add a free TomTom key in Layers for live speeds."
            : `${incidents.length} OSM roadwork item${incidents.length === 1 ? "" : "s"} in view · Baseline corridors active (add TomTom key for live speeds).`;
      }
    } catch (err) {
      if (err?.name === "AbortError") return;
      mapCtrl.setTrafficIncidents([]);
      els.trafficStatusNote.textContent = key
        ? "Live flow tiles active · incident feed temporarily busy."
        : "Road corridor baseline active · OSM roadworks feed busy — add a free TomTom API key in Layers for live speed flow.";
    }
  }, 650);
}

async function loadDestination3DBuildings(lat, lng, focusCamera = false) {
  store.settings.buildings3D = true;
  saveStore(store);
  const cb = document.getElementById("toggle-3d-buildings");
  if (cb) cb.checked = true;
  if (focusCamera) {
    mapCtrl.focusDestination3D(lat, lng);
    sync3DControlsUI(60);
  } else {
    mapCtrl.setOverlay("buildings3D", true);
  }

  const tryVectorOrOverpass = async () => {
    const ok = mapCtrl.highlightNearestVectorBuilding(lat, lng);
    if (ok) return;
    _destBuildingAbortCtrl?.abort();
    _destBuildingAbortCtrl = new AbortController();
    try {
      const geojson = await fetchDestinationBuildings(lat, lng, {
        signal: _destBuildingAbortCtrl.signal,
      });
      mapCtrl.setDestinationBuildings(geojson);
    } catch {
      // Base 3D vector extrusions remain active
    }
  };

  if (mapCtrl.map) {
    mapCtrl.map.once("idle", () => {
      if (!mapCtrl.highlightNearestVectorBuilding(lat, lng)) {
        tryVectorOrOverpass();
      }
    });
  } else {
    await tryVectorOrOverpass();
  }
}

async function openPlaceDetails(place, shouldFly = true) {
  appState.selectedPlace = place;
  appState.selectedWeather = null;
  addRecentSearch(store, place);
  mapCtrl.setMarkers([{ ...place, color: "#ff3b30" }]);
  loadDestination3DBuildings(place.lat, place.lng, shouldFly);
  const render = () => {
    openDrawer(
      "place",
      place.name,
      renderPlaceDetailsHtml(
        place,
        appState.selectedWeather,
        isPlaceSaved(store, place),
        store.settings.units
      )
    );
    wirePlaceDetailsEvents();
  };
  render();

  try {
    appState.selectedWeather = await fetchWeather(place.lat, place.lng);
    if (appState.drawerMode === "place" && appState.selectedPlace?.id === place.id) {
      render();
    }
  } catch {
    // Weather optional
  }
}

function wirePlaceDetailsEvents() {
  const place = appState.selectedPlace;
  if (!place) return;
  document.getElementById("btn-place-directions")?.addEventListener("click", () => {
    setWaypoint(appState.directions.waypoints.length - 1, place);
    const originWp = appState.directions.waypoints[0];
    const needAutoOrigin = !Number.isFinite(originWp?.lat) || !Number.isFinite(originWp?.lng);
    openDirectionsPanel();
    if (needAutoOrigin) {
      const canAutoFillOrigin = () => {
        if (appState.drawerMode !== "directions") return false;
        const curWp = appState.directions.waypoints[0];
        const curInp = document.querySelector('[data-wp-input="0"]');
        return !(
          (curWp && (Number.isFinite(curWp.lat) || (curWp.label || "").trim())) ||
          (curInp?.value || "").trim()
        );
      };
      locateUser(
        (lat, lng, info) => {
          appState.directions.waypoints[0] = {
            label: info?.approximate ? `${formatCoords(lat, lng, 4)} (Approx)` : "Your location",
            lat,
            lng,
          };
          renderDirectionsPanel();
          if (allWaypointsResolved()) runRouteCalculation();
        },
        { recenter: false, shouldApply: canAutoFillOrigin }
      );
    }
  });
  document.getElementById("btn-place-3d")?.addEventListener("click", () => {
    loadDestination3DBuildings(place.lat, place.lng, true);
  });
  document.getElementById("btn-place-from")?.addEventListener("click", () => {
    setWaypoint(0, place);
    openDirectionsPanel();
  });
  document.getElementById("btn-place-save")?.addEventListener("click", () => {
    const listName = document.getElementById("select-save-list")?.value || "Favorites";
    const added = savePlaceToList(store, place, listName);
    showToast(added ? `Saved to ${listName}` : `Removed from ${listName}`);
    openPlaceDetails(place, false);
  });
  document.getElementById("btn-place-street")?.addEventListener("click", () => {
    openStreetPhotosModal(place.lat, place.lng, place.name);
  });
  document.getElementById("btn-place-nearby")?.addEventListener("click", () => {
    runCategorySearch("restaurant", place);
  });
  document.getElementById("btn-place-copy")?.addEventListener("click", async () => {
    const txt = formatCoords(place.lat, place.lng);
    await navigator.clipboard?.writeText(txt).catch(() => {});
    showToast(`Copied ${txt}`);
  });
  document.getElementById("btn-place-share")?.addEventListener("click", async () => {
    const url = `${location.origin}${location.pathname}${encodeMapHash({
      lat: place.lat,
      lng: place.lng,
      zoom: 16,
      style: mapCtrl.currentStyle,
    })}&q=${encodeURIComponent(place.name)}`;
    await navigator.clipboard?.writeText(url).catch(() => {});
    showToast("Share link copied to clipboard");
  });
  document.getElementById("btn-set-home")?.addEventListener("click", () => {
    store.home = place;
    saveStore(store);
    showToast(`Home set to ${place.name}`);
  });
  document.getElementById("btn-set-work")?.addEventListener("click", () => {
    store.work = place;
    saveStore(store);
    showToast(`Work set to ${place.name}`);
  });
}

function setWaypoint(index, place) {
  appState.directions.waypoints[index] = {
    label: place.name || formatCoords(place.lat, place.lng),
    lat: place.lat,
    lng: place.lng,
  };
}

function allWaypointsResolved() {
  return (
    appState.directions.waypoints.length >= 2 &&
    appState.directions.waypoints.every(
      (wp) => Number.isFinite(wp.lat) && Number.isFinite(wp.lng)
    )
  );
}

function openDirectionsPanel() {
  hideAutocomplete();
  renderDirectionsPanel();
  if (allWaypointsResolved()) {
    runRouteCalculation();
  }
}

function renderDirectionsPanel() {
  const html = renderDirectionsHtml({
    ...appState.directions,
    units: store.settings.units,
  });
  openDrawer("directions", "Directions", html);
  wireDirectionsEvents();
}

function wireDirectionsEvents() {
  document.querySelectorAll("[data-route-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      appState.directions.mode = btn.dataset.routeMode;
      renderDirectionsPanel();
      if (allWaypointsResolved()) runRouteCalculation();
    });
  });

  let wpAcTimer = null;
  document.querySelectorAll("[data-wp-input]").forEach((inp) => {
    const idx = Number(inp.dataset.wpInput);
    const showWpHistory = () => {
      const box = document.getElementById("wp-autocomplete");
      if (!box) return;
      const recents = (store.recentSearches || []).filter(
        (r) => Number.isFinite(r.lat) && Number.isFinite(r.lng)
      );
      if (recents.length === 0) {
        box.classList.add("hidden");
        return;
      }
      const shown = recents.slice(0, 5);
      box.innerHTML =
        `<div class="autocomplete-header"><span>Recents</span></div>` +
        shown
          .map(
            (item, i) => `
          <button class="autocomplete-item" data-wp-hist-idx="${i}">
            ${AC_ICON_CLOCK}
            <span>
              <div class="autocomplete-item-title">${escapeHtml(item.name)}</div>
              <div class="autocomplete-item-sub">${escapeHtml(item.subtitle || formatCoords(item.lat, item.lng))}</div>
            </span>
          </button>
        `
          )
          .join("");
      box.classList.remove("hidden");
      box.querySelectorAll("[data-wp-hist-idx]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const chosen = shown[Number(btn.dataset.wpHistIdx)];
          appState.directions.waypoints[idx] = {
            label: chosen.name,
            lat: chosen.lat,
            lng: chosen.lng,
          };
          box.classList.add("hidden");
          renderDirectionsPanel();
          if (allWaypointsResolved()) runRouteCalculation();
        });
      });
    };
    const onWpFocusOrClick = () => {
      if (!inp.value.trim()) showWpHistory();
    };
    inp.addEventListener("focus", onWpFocusOrClick);
    inp.addEventListener("click", onWpFocusOrClick);
    inp.addEventListener("input", () => {
      const val = inp.value.trim();
      clearTimeout(wpAcTimer);
      const box = document.getElementById("wp-autocomplete");
      if (!box) return;
      if (!val) {
        showWpHistory();
        return;
      }
      if (val.length < 2) {
        box.classList.add("hidden");
        return;
      }
      wpAcTimer = setTimeout(async () => {
        try {
          const items = await searchPlaces(val, mapCtrl.getCenter());
          if (inp.value.trim() !== val || items.length === 0) {
            box.classList.add("hidden");
            return;
          }
          box.innerHTML = items
            .slice(0, 5)
            .map(
              (item, i) => `
            <button class="autocomplete-item" data-wp-ac-idx="${i}">
              ${AC_ICON_PIN}
              <span>
                <div class="autocomplete-item-title">${escapeHtml(item.name)}</div>
                <div class="autocomplete-item-sub">${escapeHtml(item.subtitle || formatCoords(item.lat, item.lng))}</div>
              </span>
            </button>
          `
            )
            .join("");
          box.classList.remove("hidden");
          box.querySelectorAll("[data-wp-ac-idx]").forEach((btn) => {
            btn.addEventListener("click", () => {
              const chosen = items[Number(btn.dataset.wpAcIdx)];
              appState.directions.waypoints[idx] = {
                label: chosen.name,
                lat: chosen.lat,
                lng: chosen.lng,
              };
              box.classList.add("hidden");
              renderDirectionsPanel();
              if (allWaypointsResolved()) runRouteCalculation();
            });
          });
        } catch {
          box.classList.add("hidden");
        }
      }, 260);
    });
    inp.addEventListener("change", () => {
      const val = inp.value.trim();
      const parsed = parseCoordinates(val);
      if (parsed) {
        appState.directions.waypoints[idx] = { label: val, lat: parsed.lat, lng: parsed.lng };
      } else if (appState.directions.waypoints[idx]?.label !== val) {
        appState.directions.waypoints[idx] = { label: val, lat: null, lng: null };
      }
    });
    inp.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        clearTimeout(wpAcTimer);
        document.getElementById("wp-autocomplete")?.classList.add("hidden");
        resolveInputsAndRoute();
      } else if (e.key === "Escape") {
        const box = document.getElementById("wp-autocomplete");
        if (box && !box.classList.contains("hidden")) {
          box.classList.add("hidden");
          e.stopPropagation();
        }
      }
    });
  });

  document.querySelectorAll("[data-wp-pick]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.wpPick);
      appState.directions.pickingWaypointIndex =
        appState.directions.pickingWaypointIndex === idx ? null : idx;
      renderDirectionsPanel();
      showToast("Click anywhere on the map to set this point");
    });
  });

  document.querySelectorAll("[data-wp-remove]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.wpRemove);
      appState.directions.waypoints.splice(idx, 1);
      renderDirectionsPanel();
      if (allWaypointsResolved()) runRouteCalculation();
    });
  });

  document.getElementById("btn-wp-gps")?.addEventListener("click", () => {
    locateUser((lat, lng, info) => {
      appState.directions.waypoints[0] = {
        label: info?.approximate ? `${formatCoords(lat, lng, 4)} (Approx)` : "Your location",
        lat,
        lng,
      };
      renderDirectionsPanel();
      if (allWaypointsResolved()) runRouteCalculation();
    });
  });

  document.getElementById("btn-add-stop")?.addEventListener("click", () => {
    const len = appState.directions.waypoints.length;
    appState.directions.waypoints.splice(len - 1, 0, { label: "", lat: null, lng: null });
    renderDirectionsPanel();
  });

  document.getElementById("btn-swap-wp")?.addEventListener("click", () => {
    appState.directions.waypoints.reverse();
    renderDirectionsPanel();
    if (allWaypointsResolved()) runRouteCalculation();
  });

  document.getElementById("btn-calc-route")?.addEventListener("click", resolveInputsAndRoute);

  const bindOpt = (id, key) => {
    document.getElementById(id)?.addEventListener("change", (e) => {
      appState.directions.options[key] = e.target.checked;
      if (allWaypointsResolved()) runRouteCalculation();
    });
  };
  bindOpt("opt-avoid-highways", "avoidHighways");
  bindOpt("opt-avoid-tolls", "avoidTolls");
  bindOpt("opt-avoid-ferries", "avoidFerries");

  document.querySelectorAll("[data-route-idx]").forEach((card) => {
    card.addEventListener("click", () => {
      appState.directions.selectedRouteIndex = Number(card.dataset.routeIdx);
      const r = appState.directions.routes[appState.directions.selectedRouteIndex];
      const bubble = r
        ? `${formatDuration(r.trafficInfo?.travelTimeS || r.durationS)} · ${formatDistance(
            r.distanceM,
            store.settings.units
          )}`
        : "";
      mapCtrl.setRoutes(appState.directions.routes, appState.directions.selectedRouteIndex, bubble);
      renderDirectionsPanel();
      loadElevationForActiveRoute();
    });
  });

  document.getElementById("btn-enable-live-traffic")?.addEventListener("click", () => {
    store.settings.trafficOverlay = true;
    saveStore(store);
    const cb = document.getElementById("toggle-traffic-overlay");
    if (cb) cb.checked = true;
    mapCtrl.setOverlay("traffic", true);
    refreshTrafficOverlay();
    els.layersPopover.classList.remove("hidden");
    els.layersToggle.setAttribute("aria-expanded", "true");
  });

  document.querySelectorAll("[data-step-idx]").forEach((el) => {
    el.addEventListener("click", () => {
      const route = appState.directions.routes[appState.directions.selectedRouteIndex];
      const step = route?.steps?.[Number(el.dataset.stepIdx)];
      if (step) mapCtrl.highlightStep(step.lat, step.lng);
    });
  });

  document.getElementById("btn-start-nav")?.addEventListener("click", startNavSimulation);
  document.getElementById("btn-focus-dest-3d")?.addEventListener("click", () => {
    const dest = appState.directions.waypoints[appState.directions.waypoints.length - 1];
    if (dest && Number.isFinite(dest.lat) && Number.isFinite(dest.lng)) {
      loadDestination3DBuildings(dest.lat, dest.lng, true);
    }
  });
  document.getElementById("btn-export-gpx")?.addEventListener("click", () => {
    const r = appState.directions.routes[appState.directions.selectedRouteIndex];
    if (r) downloadFile("atlas-route.gpx", buildGPX(r.summary, r.geometry), "application/gpx+xml");
  });
  document.getElementById("btn-export-geojson")?.addEventListener("click", () => {
    const r = appState.directions.routes[appState.directions.selectedRouteIndex];
    if (r) downloadFile("atlas-route.geojson", buildGeoJSON([], r), "application/geo+json");
  });
  document.getElementById("btn-print-route")?.addEventListener("click", () => window.print());
}

async function resolveInputsAndRoute() {
  appState.directions.errorMsg = "";
  const inputs = [...document.querySelectorAll("[data-wp-input]")];
  for (const inp of inputs) {
    const idx = Number(inp.dataset.wpInput);
    const val = inp.value.trim();
    if (!val) {
      appState.directions.errorMsg = `Stop ${idx + 1} is empty.`;
      renderDirectionsPanel();
      return;
    }
    const wp = appState.directions.waypoints[idx];
    if (!Number.isFinite(wp.lat) || !Number.isFinite(wp.lng) || wp.label !== val) {
      const coord = parseCoordinates(val);
      if (coord) {
        appState.directions.waypoints[idx] = { label: val, lat: coord.lat, lng: coord.lng };
      } else {
        const matches = await searchPlaces(val, mapCtrl.getCenter());
        if (matches.length === 0) {
          appState.directions.errorMsg = `Could not resolve location: "${val}"`;
          renderDirectionsPanel();
          return;
        }
        appState.directions.waypoints[idx] = {
          label: matches[0].name,
          lat: matches[0].lat,
          lng: matches[0].lng,
        };
      }
    }
  }
  await runRouteCalculation();
}

async function runRouteCalculation() {
  appState.directions.isRouting = true;
  appState.directions.errorMsg = "";
  appState.directions.elevationSamples = [];
  renderDirectionsPanel();

  try {
    const routes = await computeRoutes(
      appState.directions.waypoints,
      appState.directions.mode,
      appState.directions.options
    );
    if (appState.directions.mode === "driving" && store.settings.tomtomApiKey && routes.length > 0) {
      try {
        const trafficInfo = await fetchTomTomRouteTraffic(
          appState.directions.waypoints,
          store.settings.tomtomApiKey
        );
        if (trafficInfo) routes[0].trafficInfo = trafficInfo;
      } catch {
        // Optional live traffic ETA enrichment
      }
    }
    appState.directions.routes = routes;
    appState.directions.selectedRouteIndex = 0;
    const destWp = appState.directions.waypoints[appState.directions.waypoints.length - 1];
    if (destWp && Number.isFinite(destWp.lat) && Number.isFinite(destWp.lng)) {
      loadDestination3DBuildings(destWp.lat, destWp.lng, false);
    }
    mapCtrl.setMarkers(
      appState.directions.waypoints.map((wp, i) => ({
        lat: wp.lat,
        lng: wp.lng,
        name: wp.label,
        color: i === 0 ? "#34c759" : i === appState.directions.waypoints.length - 1 ? "#ff3b30" : "#007aff",
      }))
    );
    const firstR = routes[0];
    const bubbleText = firstR
      ? `${formatDuration(firstR.trafficInfo?.travelTimeS || firstR.durationS)} · ${formatDistance(
          firstR.distanceM,
          store.settings.units
        )}`
      : "";
    mapCtrl.setRoutes(routes, 0, bubbleText);
  } catch (err) {
    appState.directions.routes = [];
    appState.directions.errorMsg = err.message || "Failed to calculate route.";
    mapCtrl.setRoutes([], 0);
  } finally {
    appState.directions.isRouting = false;
    renderDirectionsPanel();
    loadElevationForActiveRoute();
  }
}

async function loadElevationForActiveRoute() {
  const active = appState.directions.routes?.[appState.directions.selectedRouteIndex];
  if (!active?.geometry?.length) return;
  try {
    const elev = await fetchElevationProfile(active.geometry);
    appState.directions.elevationSamples = elev;
    if (appState.drawerMode === "directions") renderDirectionsPanel();
  } catch {
    // Elevation optional
  }
}

function speakInstruction(text) {
  if (!appState.navSim.voice || !("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(text));
  } catch {
    // Ignore speech errors
  }
}

function startNavSimulation() {
  const route = appState.directions.routes?.[appState.directions.selectedRouteIndex];
  if (!route?.geometry?.length) return;
  stopNavSimulation();
  appState.navSim.active = true;
  appState.navSim.paused = false;
  appState.navSim.pointIndex = 0;
  els.navBanner.classList.remove("hidden");

  let lastSpokenIdx = -1;
  const stepPoints = route.steps || [];

  const tick = () => {
    if (!appState.navSim.active || appState.navSim.paused) return;
    const pts = route.geometry;
    if (appState.navSim.pointIndex >= pts.length) {
      els.navInstr.textContent = "Arrived at destination";
      els.navMeta.textContent = "Navigation complete";
      speakInstruction("You have arrived at your destination.");
      clearInterval(appState.navSim.timer);
      return;
    }

    const pt = pts[appState.navSim.pointIndex];
    mapCtrl.setNavPuck(pt.lat, pt.lng);
    mapCtrl.flyTo(pt.lat, pt.lng, 16);

    const stepIdx = Math.min(
      stepPoints.length - 1,
      Math.floor((appState.navSim.pointIndex / pts.length) * stepPoints.length)
    );
    const step = stepPoints[stepIdx];
    if (step) {
      els.navIcon.textContent = step.icon || "↑";
      els.navInstr.textContent = step.instruction;
      const pct = Math.round((appState.navSim.pointIndex / pts.length) * 100);
      els.navMeta.textContent = `${formatDistance(route.distanceM * (1 - pct / 100), store.settings.units)} remaining (${pct}%)`;
      if (stepIdx !== lastSpokenIdx) {
        lastSpokenIdx = stepIdx;
        speakInstruction(step.instruction);
      }
    }
    appState.navSim.pointIndex += Math.max(1, Math.floor(pts.length / 45));
  };

  tick();
  appState.navSim.timer = setInterval(tick, 900);
}

function stopNavSimulation() {
  clearInterval(appState.navSim.timer);
  appState.navSim.active = false;
  appState.navSim.paused = false;
  els.navBanner.classList.add("hidden");
  mapCtrl.setNavPuck(null, null);
}

async function runTextSearch(query) {
  const q = query.trim();
  if (!q) return;
  clearTimeout(appState.acTimer);
  appState.searchEpoch++;
  hideAutocomplete();
  appState.lastSearchQuery = q;
  openDrawer("search", `Search: ${q}`, `<p class="place-subtitle">Searching OpenStreetMap…</p>`);
  try {
    const results = await searchPlaces(q, mapCtrl.getCenter());
    appState.searchResults = results;
    if (results.length === 1) {
      openPlaceDetails(results[0], true);
      return;
    }
    if (results.length > 0) {
      addRecentSearch(store, { kind: "query", name: q, query: q, subtitle: "Search query" });
    }
    openDrawer(
      "search",
      `Results for "${q}"`,
      renderSearchResultsHtml(results, q, store.settings.units)
    );
    mapCtrl.setMarkers(
      results.map((r) => ({ ...r, color: "#ff3b30" })),
      (item) => openPlaceDetails(item, true)
    );
    if (results.length > 0) mapCtrl.fitPoints(results);
    wireSearchResultEvents();
  } catch (err) {
    openDrawer("search", "Search Error", `<div class="badge err">${escapeHtml(err.message)}</div>`);
  }
}

async function runCategorySearch(category, centerOverride = null) {
  hideAutocomplete();
  const center = centerOverride || mapCtrl.getCenter();
  openDrawer("search", `Nearby: ${category}`, `<p class="place-subtitle">Searching nearby ${escapeHtml(category)}…</p>`);
  try {
    const results = await searchNearbyPOIs(center, category, 2500);
    appState.searchResults = results;
    openDrawer(
      "search",
      `Nearby ${category.replace(/_/g, " ")}`,
      renderSearchResultsHtml(results, category, store.settings.units)
    );
    mapCtrl.setMarkers(
      results.map((r) => ({ ...r, color: "#007aff" })),
      (item) => openPlaceDetails(item, true)
    );
    if (results.length > 0) mapCtrl.fitPoints(results);
    wireSearchResultEvents();
  } catch (err) {
    openDrawer("search", "Nearby Error", `<div class="badge err">${escapeHtml(err.message)}</div>`);
  }
}

function wireSearchResultEvents() {
  document.querySelectorAll("[data-result-idx]").forEach((card) => {
    card.addEventListener("click", () => {
      const item = appState.searchResults[Number(card.dataset.resultIdx)];
      if (item) openPlaceDetails(item, true);
    });
  });
}

function openSavedPanel() {
  openDrawer("saved", "Saved & History", renderSavedHtml(store));
  document.querySelectorAll("[data-saved-idx]").forEach((el) => {
    el.addEventListener("click", () => {
      const p = store.savedPlaces[Number(el.dataset.savedIdx)];
      if (p) openPlaceDetails(p, true);
    });
  });
  document.querySelectorAll("[data-recent-idx]").forEach((el) => {
    el.addEventListener("click", () => {
      const p = store.recentSearches[Number(el.dataset.recentIdx)];
      if (!p) return;
      if (Number.isFinite(p.lat) && Number.isFinite(p.lng)) {
        openPlaceDetails(p, true);
      } else {
        els.searchInput.value = p.query || p.name;
        els.searchClear.classList.toggle("hidden", !els.searchInput.value.trim());
        runTextSearch(p.query || p.name);
      }
    });
  });
  document.querySelectorAll("[data-remove-recent]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      removeRecentSearch(store, Number(btn.dataset.removeRecent));
      openSavedPanel();
    });
  });
  document.getElementById("btn-clear-recent-history")?.addEventListener("click", () => {
    clearRecentSearches(store);
    showToast("Search history cleared");
    openSavedPanel();
  });
  document.querySelectorAll("[data-shortcut]").forEach((el) => {
    el.addEventListener("click", () => {
      const key = el.dataset.shortcut;
      if (store[key]) openPlaceDetails(store[key], true);
      else showToast(`Select any place first and click "Set as ${key}"`);
    });
  });
  document.getElementById("btn-export-saved-geojson")?.addEventListener("click", () => {
    downloadFile("atlas-saved.geojson", buildGeoJSON(store.savedPlaces), "application/geo+json");
  });
  document.getElementById("input-import-geojson")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const json = JSON.parse(await file.text());
      let added = 0;
      for (const f of json.features || []) {
        if (f.geometry?.type === "Point" && Array.isArray(f.geometry.coordinates)) {
          const [lng, lat] = f.geometry.coordinates;
          savePlaceToList(
            store,
            {
              name: f.properties?.name || "Imported Pin",
              subtitle: f.properties?.address || "",
              lat,
              lng,
              category: f.properties?.category || "imported",
            },
            f.properties?.list || "Favorites"
          );
          added++;
        }
      }
      showToast(`Imported ${added} places`);
      openSavedPanel();
    } catch {
      showToast("Invalid GeoJSON file");
    }
  });
}

function sync3DControlsUI(pitch = mapCtrl.map?.getPitch?.() ?? 0) {
  const is3d = pitch > 18 || mapCtrl.isOrbiting3D();
  document.getElementById("btn-toggle-3d")?.classList.toggle("active", is3d);
  if (els.view3dBar) {
    els.view3dBar.classList.toggle("hidden", !is3d || appState.measure.active);
  }
  if (els.view3dReadout) {
    els.view3dReadout.textContent = `3D · ${Math.round(pitch)}°`;
  }
  const terrainBtn = document.getElementById("btn-quick-terrain");
  if (terrainBtn) {
    terrainBtn.classList.toggle("active", store.settings.terrain3D !== false);
  }
}

function closeStreetModal() {
  if (appState.panoViewer) {
    appState.panoViewer.destroy();
    appState.panoViewer = null;
  }
  els.streetModal.classList.add("hidden");
  document.getElementById("btn-view-360")?.classList.remove("active");
}

function refreshStreetCoverageOverlay() {
  clearTimeout(refreshStreetCoverageOverlay._t);
  if (!appState.streetCoverageActive) {
    mapCtrl.clearStreetMarkers();
    return;
  }
  refreshStreetCoverageOverlay._t = setTimeout(async () => {
    try {
      const c = mapCtrl.getCenter();
      const photos = await fetchStreetPhotos(c.lat, c.lng);
      if (!appState.streetCoverageActive) return;
      mapCtrl.setStreetMarkers(photos, (clicked) => {
        const idx = Math.max(0, photos.findIndex((p) => p.id === clicked.id));
        openStreetPhotosModal(c.lat, c.lng, clicked.caption || "Selected Scene", idx, photos);
      });
    } catch {
      // Non-fatal overlay fetch
    }
  }, 300);
}

async function openStreetPhotosModal(lat, lng, label = "", initialIndex = 0, preloadedPhotos = null) {
  if (appState.panoViewer) {
    appState.panoViewer.destroy();
    appState.panoViewer = null;
  }
  appState.streetAnchor = { lat, lng, label };
  els.streetModal.classList.remove("hidden");
  document.getElementById("btn-view-360")?.classList.add("active");
  if (els.streetModalTitle) {
    els.streetModalTitle.textContent = label ? `Look Around · ${label}` : "Look Around · 360° View";
  }
  if (els.streetModeBadge) {
    els.streetModeBadge.textContent = "Loading…";
    els.streetModeBadge.className = "badge";
  }
  els.streetModalBody.innerHTML = `<p class="place-subtitle">Searching Panoramax 360° panoramas &amp; geotagged street imagery near ${formatCoords(lat, lng)}…</p>`;

  try {
    const photos = Array.isArray(preloadedPhotos) ? preloadedPhotos : await fetchStreetPhotos(lat, lng);
    appState.streetPhotos = photos;
    if (photos.length === 0) {
      if (els.streetModeBadge) {
        els.streetModeBadge.textContent = "3D Orbit Fallback";
        els.streetModeBadge.className = "badge";
      }
      els.streetModalBody.innerHTML = `
        <div class="section-block" style="padding:18px 8px;">
          <p class="place-subtitle" style="margin-bottom:14px;">
            No Panoramax 360° street capture or geotagged Wikimedia imagery was found within 2.5 km of
            <strong>${escapeHtml(label || formatCoords(lat, lng))}</strong>.
          </p>
          <div class="action-row">
            <button class="pill-btn primary" id="btn-empty-launch-orbit">Launch 360° 3D Aerial Orbit Here</button>
            <button class="pill-btn" id="btn-empty-enable-3d">Switch to 3D Terrain View</button>
          </div>
        </div>
      `;
      document.getElementById("btn-empty-launch-orbit")?.addEventListener("click", () => {
        closeStreetModal();
        mapCtrl.startOrbit3D(lat, lng, 16.2);
        sync3DControlsUI(62);
      });
      document.getElementById("btn-empty-enable-3d")?.addEventListener("click", () => {
        closeStreetModal();
        loadDestination3DBuildings(lat, lng, true);
      });
      return;
    }

    els.streetModalBody.innerHTML = `
      <div class="pano-viewer-shell">
        <div class="pano-stage-wrap">
          <div id="pano-stage" class="pano-stage" aria-label="Interactive 360° panorama viewport"></div>
          <div class="pano-hud-top">
            <div class="pano-hud-pill">
              <span id="pano-hud-heading">Compass: 0° N</span>
              <span id="pano-hud-zoom">FOV 76°</span>
            </div>
            <div class="pano-hud-controls">
              <button class="pano-hud-btn" id="btn-pano-zoom-in" title="Zoom in">+</button>
              <button class="pano-hud-btn" id="btn-pano-zoom-out" title="Zoom out">−</button>
              <button class="pano-hud-btn" id="btn-pano-spin" title="Toggle 360° auto-rotation">Spin 360°</button>
              <button class="pano-hud-btn" id="btn-pano-reset" title="Reset viewing angle">Reset</button>
            </div>
          </div>
          <button class="pano-nav-arrow prev" id="btn-pano-prev" title="Previous scene">‹</button>
          <button class="pano-nav-arrow next" id="btn-pano-next" title="Next scene">›</button>
        </div>
        <div class="pano-caption-bar">
          <span id="pano-caption-text">Loading scene…</span>
          <a id="pano-open-full" class="pill-btn small" target="_blank" rel="noopener noreferrer">Open Full Image ↗</a>
        </div>
        <div id="pano-strip" class="pano-strip" role="listbox" aria-label="Nearby street scenes"></div>
      </div>
    `;

    const stageEl = document.getElementById("pano-stage");
    const hudHeading = document.getElementById("pano-hud-heading");
    const hudZoom = document.getElementById("pano-hud-zoom");
    const spinBtn = document.getElementById("btn-pano-spin");
    const captionEl = document.getElementById("pano-caption-text");
    const fullLink = document.getElementById("pano-open-full");
    const prevBtn = document.getElementById("btn-pano-prev");
    const nextBtn = document.getElementById("btn-pano-next");
    const stripEl = document.getElementById("pano-strip");

    const viewer = new Panorama360Viewer(stageEl, {
      onHudUpdate({ is360, headingText, fovDeg, zoomFactor }) {
        if (hudHeading) hudHeading.textContent = is360 ? `Heading: ${headingText}` : headingText;
        if (hudZoom) hudZoom.textContent = is360 ? `FOV ${fovDeg}°` : `${zoomFactor}× Zoom`;
      },
      onAutoRotateChange(active) {
        spinBtn?.classList.toggle("active", active);
      },
      onLoaded({ is360, webgl }) {
        if (els.streetModeBadge) {
          els.streetModeBadge.textContent = is360
            ? (webgl ? "360° Interactive Sphere" : "360° Panorama")
            : "Geotagged Street Photo";
          els.streetModeBadge.className = is360 ? "badge ok" : "badge";
        }
        if (spinBtn) {
          spinBtn.disabled = !is360;
        }
      },
      onError(err) {
        if (captionEl) captionEl.textContent = `Could not load image: ${err.message}`;
      },
    });
    appState.panoViewer = viewer;

    const selectScene = (idx) => {
      const clamped = Math.max(0, Math.min(photos.length - 1, idx));
      appState.activePhotoIndex = clamped;
      const item = photos[clamped];
      viewer.loadScene(item);
      if (captionEl) {
        const distPart = Number.isFinite(item.distanceM) ? `${item.distanceM} m away · ` : "";
        const hint = item.is360 ? "Drag 360° to look around" : "Drag to pan · Scroll to zoom";
        captionEl.textContent = `${item.source} · ${distPart}${item.caption} (${hint})`;
      }
      if (fullLink) fullLink.href = item.fullUrl || item.url;
      if (prevBtn) prevBtn.disabled = clamped === 0;
      if (nextBtn) nextBtn.disabled = clamped === photos.length - 1;
      stripEl.querySelectorAll(".pano-thumb").forEach((b, i) => {
        b.classList.toggle("active", i === clamped);
      });
    };

    stripEl.innerHTML = photos
      .map(
        (p, i) => `
      <button type="button" class="pano-thumb ${i === initialIndex ? "active" : ""}" data-pano-idx="${i}">
        ${p.is360 ? `<span class="pano-thumb-badge">360°</span>` : ""}
        <img src="${escapeHtml(p.thumbUrl || p.url)}" alt="${escapeHtml(p.caption)}" loading="lazy" />
        <div class="pano-thumb-meta">${escapeHtml(p.source)}${Number.isFinite(p.distanceM) ? ` · ${p.distanceM} m` : ""}</div>
      </button>
    `
      )
      .join("");

    stripEl.querySelectorAll("[data-pano-idx]").forEach((btn) => {
      btn.addEventListener("click", () => selectScene(Number(btn.dataset.panoIdx)));
    });
    prevBtn?.addEventListener("click", () => selectScene(appState.activePhotoIndex - 1));
    nextBtn?.addEventListener("click", () => selectScene(appState.activePhotoIndex + 1));
    document.getElementById("btn-pano-zoom-in")?.addEventListener("click", () => viewer.zoomBy(-10));
    document.getElementById("btn-pano-zoom-out")?.addEventListener("click", () => viewer.zoomBy(10));
    document.getElementById("btn-pano-reset")?.addEventListener("click", () => viewer.resetView());
    spinBtn?.addEventListener("click", () => viewer.setAutoRotate(!viewer.autoRotate));

    selectScene(initialIndex);
  } catch (err) {
    els.streetModalBody.innerHTML = `<div class="badge err">${escapeHtml(err.message)}</div>`;
  }
}

function toggleMeasureTool(forceState = null) {
  appState.measure.active = forceState !== null ? forceState : !appState.measure.active;
  document.getElementById("btn-measure-tool").classList.toggle("active", appState.measure.active);
  els.measureCard.classList.toggle("hidden", !appState.measure.active);
  if (!appState.measure.active) {
    appState.measure.points = [];
  }
  sync3DControlsUI();
  updateMeasureUI();
}

function updateMeasureUI() {
  const pts = appState.measure.points;
  mapCtrl.setMeasurePoints(pts);
  const dist = polylineLengthMeters(pts);
  const area = polygonAreaSqMeters(pts);
  els.measureDist.textContent = formatDistance(dist, store.settings.units);
  els.measureArea.textContent = formatArea(area, store.settings.units);
  els.measureCount.textContent = String(pts.length);
}

function getBrowserPosition(options) {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("Geolocation API unavailable"));
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, reject, options);
  });
}

function getAndroidNativeLocation() {
  return new Promise((resolve, reject) => {
    if (!window.AtlasAndroid || typeof window.AtlasAndroid.requestLocation !== "function") {
      reject(new Error("Android bridge unavailable"));
      return;
    }
    const timer = setTimeout(() => {
      delete window.__onAtlasAndroidLocation;
      reject(new Error("Android GPS timeout"));
    }, 8500);
    window.__onAtlasAndroidLocation = (payload) => {
      clearTimeout(timer);
      delete window.__onAtlasAndroidLocation;
      if (payload && payload.ok && Number.isFinite(payload.lat) && Number.isFinite(payload.lng)) {
        resolve(payload);
      } else {
        reject(new Error(payload?.reason || "Android location unavailable"));
      }
    };
    try {
      window.AtlasAndroid.requestLocation();
    } catch (err) {
      clearTimeout(timer);
      delete window.__onAtlasAndroidLocation;
      reject(err);
    }
  });
}

let _locateBackendAvailable = null;
async function getServerOrIpLocation() {
  if (_locateBackendAvailable !== false && hasBackendProxy()) {
    try {
      const resp = await fetch("/api/locate");
      const ct = (resp.headers.get("content-type") || "").toLowerCase();
      if (resp.ok && ct.includes("application/json")) {
        _locateBackendAvailable = true;
        const data = await resp.json();
        if (Number.isFinite(data.lat) && Number.isFinite(data.lng)) {
          return data;
        }
      } else if (resp.status === 404 || resp.status === 405 || ct.includes("text/html")) {
        _locateBackendAvailable = false;
      }
    } catch {
      // Try direct browser IP fallback below
    }
  }
  const resp = await fetch("https://ipwho.is/");
  if (!resp.ok) throw new Error("IP location lookup failed");
  const data = await resp.json();
  if (!data.success || !Number.isFinite(data.latitude) || !Number.isFinite(data.longitude)) {
    throw new Error("IP geolocation unavailable");
  }
  return {
    lat: data.latitude,
    lng: data.longitude,
    accuracy_m: 5000,
    city: data.city || "",
    region: data.region || "",
    country: data.country || "",
    source: "Approximate IP Location",
    approximate: true,
  };
}

let _locatingInFlight = false;
async function locateUser(onFound = null, opts = {}) {
  const { recenter = true, shouldApply = null } = opts;
  if (_locatingInFlight) return;
  _locatingInFlight = true;
  const locateBtn = document.getElementById("btn-locate-me");
  locateBtn?.classList.add("active");
  showToast("Finding your current location…");

  let result = null;
  let androidDeniedMsg = "";

  try {
    // 1. Native Android GPS/Network bridge when running inside the APK
    if (window.AtlasAndroid && typeof window.AtlasAndroid.requestLocation === "function") {
      try {
        const nat = await getAndroidNativeLocation();
        result = {
          lat: nat.lat,
          lng: nat.lng,
          accuracyM: nat.accuracy || 25,
          approximate: false,
          source: nat.provider || "Android GPS",
        };
      } catch (err) {
        androidDeniedMsg = err?.message || "";
      }
    }

    // 2. Browser high-accuracy GPS / Wi-Fi
    if (!result && navigator.geolocation) {
      try {
        const pos = await getBrowserPosition({
          enableHighAccuracy: true,
          timeout: 6000,
          maximumAge: 30000,
        });
        result = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracyM: pos.coords.accuracy || 30,
          approximate: (pos.coords.accuracy || 0) > 1500,
          source: "Device GPS/Wi-Fi",
        };
      } catch {
        // 3. Retry with network/low-accuracy mode (much faster indoors / desktop)
        try {
          const pos2 = await getBrowserPosition({
            enableHighAccuracy: false,
            timeout: 6000,
            maximumAge: 120000,
          });
          result = {
            lat: pos2.coords.latitude,
            lng: pos2.coords.longitude,
            accuracyM: pos2.coords.accuracy || 150,
            approximate: (pos2.coords.accuracy || 0) > 1500,
            source: "Network Location",
          };
        } catch {
          // Fall through to OS/IP location
        }
      }
    }

    // 4. Windows OS Location / Approximate IP fallback
    if (!result) {
      try {
        const srv = await getServerOrIpLocation();
        result = {
          lat: srv.lat,
          lng: srv.lng,
          accuracyM: srv.accuracy_m || 5000,
          approximate: Boolean(srv.approximate),
          cityLabel: [srv.city, srv.region, srv.country].filter(Boolean).join(", "),
          source: srv.source || "Server Location",
        };
      } catch (err) {
        showToast(androidDeniedMsg || `Could not determine location: ${err.message}`);
        return;
      }
    }

    if (typeof shouldApply === "function" && !shouldApply()) {
      return;
    }

    mapCtrl.setUserLocation(result.lat, result.lng, result.accuracyM, result.approximate, recenter);
    if (recenter) {
      els.cursorCoords.textContent = formatCoords(result.lat, result.lng);
    }
    onFound?.(result.lat, result.lng, result);

    if (result.approximate) {
      const area = result.cityLabel || formatCoords(result.lat, result.lng, 3);
      const km = Math.max(1, Math.round(result.accuracyM / 1000));
      showToast(
        `${androidDeniedMsg ? androidDeniedMsg + " · " : ""}Approximate area: ${area} (±${km} km)`
      );
    } else {
      const acc = Math.round(result.accuracyM);
      reverseGeocode(result.lat, result.lng)
        .then((rev) => {
          showToast(`Centered on ${rev.name || formatCoords(result.lat, result.lng)} (±${acc} m)`);
        })
        .catch(() => {
          showToast(`Centered on ${formatCoords(result.lat, result.lng)} (±${acc} m)`);
        });
    }
  } finally {
    _locatingInFlight = false;
    locateBtn?.classList.remove("active");
  }
}

function renderSearchHistoryDropdown(filterText = "") {
  const recents = store.recentSearches || [];
  const q = filterText.trim().toLowerCase();
  const indexed = recents.map((item, idx) => ({ item, idx }));
  const matched = q
    ? indexed.filter(
        ({ item }) =>
          String(item.name || "").toLowerCase().includes(q) ||
          String(item.subtitle || "").toLowerCase().includes(q)
      )
    : indexed.slice(0, 8);

  if (matched.length === 0) {
    if (q) {
      hideAutocomplete();
      return;
    }
    els.autocomplete.innerHTML = `
      <div class="autocomplete-header"><span>Recents</span></div>
      <div class="autocomplete-empty">No recent searches yet. Search any place, address, or coordinates above.</div>
    `;
    els.autocomplete.classList.remove("hidden");
    return;
  }

  els.autocomplete.innerHTML =
    `<div class="autocomplete-header"><span>Recents</span><button type="button" class="text-link-btn" id="btn-clear-search-history">Clear</button></div>` +
    matched
      .map(
        ({ item, idx }) => `
      <div class="autocomplete-row">
        <button type="button" class="autocomplete-item" data-hist-pick="${idx}">
          ${Number.isFinite(item.lat) ? AC_ICON_CLOCK : AC_ICON_SEARCH}
          <span>
            <div class="autocomplete-item-title">${escapeHtml(item.name)}</div>
            <div class="autocomplete-item-sub">${escapeHtml(
              item.subtitle || (Number.isFinite(item.lat) ? formatCoords(item.lat, item.lng) : "Search query")
            )}${item.timestamp ? ` · ${escapeHtml(formatRelativeTime(item.timestamp))}` : ""}</div>
          </span>
        </button>
        <button type="button" class="icon-btn small autocomplete-remove-btn" data-hist-del="${idx}" title="Remove from Recents" aria-label="Remove ${escapeHtml(item.name)} from history">${AC_ICON_CLOSE}</button>
      </div>
    `
      )
      .join("");

  els.autocomplete.classList.remove("hidden");

  document.getElementById("btn-clear-search-history")?.addEventListener("click", (e) => {
    e.stopPropagation();
    clearRecentSearches(store);
    showToast("Search history cleared");
    renderSearchHistoryDropdown(els.searchInput.value);
    if (appState.drawerMode === "saved") openSavedPanel();
  });

  els.autocomplete.querySelectorAll("[data-hist-pick]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const chosen = store.recentSearches[Number(btn.dataset.histPick)];
      if (!chosen) return;
      els.searchInput.value = chosen.name;
      els.searchClear.classList.toggle("hidden", !chosen.name);
      hideAutocomplete();
      if (Number.isFinite(chosen.lat) && Number.isFinite(chosen.lng)) {
        openPlaceDetails(chosen, true);
      } else {
        runTextSearch(chosen.query || chosen.name);
      }
    });
  });

  els.autocomplete.querySelectorAll("[data-hist-del]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      removeRecentSearch(store, Number(btn.dataset.histDel));
      renderSearchHistoryDropdown(els.searchInput.value);
      if (appState.drawerMode === "saved") openSavedPanel();
    });
  });
}

function wireGlobalControls() {
  const onSearchFocusOrEmpty = () => {
    const val = els.searchInput.value.trim();
    if (val.length < 2) {
      renderSearchHistoryDropdown(val);
    }
  };
  els.searchInput.addEventListener("focus", onSearchFocusOrEmpty);
  els.searchInput.addEventListener("click", onSearchFocusOrEmpty);

  els.searchInput.addEventListener("input", () => {
    const val = els.searchInput.value.trim();
    els.searchClear.classList.toggle("hidden", !val);
    clearTimeout(appState.acTimer);
    const epoch = ++appState.searchEpoch;
    if (val.length < 2) {
      renderSearchHistoryDropdown(val);
      return;
    }
    appState.acTimer = setTimeout(async () => {
      try {
        const items = await searchPlaces(val, mapCtrl.getCenter());
        if (epoch !== appState.searchEpoch || els.searchInput.value.trim() !== val) {
          return;
        }
        const ql = val.toLowerCase();
        const histMatches = (store.recentSearches || [])
          .map((item, idx) => ({ item, idx }))
          .filter(({ item }) => String(item.name || "").toLowerCase().includes(ql))
          .slice(0, 2);

        const histKeys = new Set(
          histMatches.map(({ item }) => String(item.name || "").trim().toLowerCase())
        );
        const liveItems = items
          .filter((it) => !histKeys.has(String(it.name || "").trim().toLowerCase()))
          .slice(0, 6 - histMatches.length);

        if (histMatches.length === 0 && liveItems.length === 0) {
          hideAutocomplete();
          return;
        }

        const histHtml = histMatches
          .map(
            ({ item, idx }) => `
          <div class="autocomplete-row">
            <button type="button" class="autocomplete-item" data-ac-hist="${idx}">
              ${Number.isFinite(item.lat) ? AC_ICON_CLOCK : AC_ICON_SEARCH}
              <span>
                <div class="autocomplete-item-title">${escapeHtml(item.name)}</div>
                <div class="autocomplete-item-sub">Recent · ${escapeHtml(
                  item.subtitle || (Number.isFinite(item.lat) ? formatCoords(item.lat, item.lng) : "Search query")
                )}</div>
              </span>
            </button>
          </div>
        `
          )
          .join("");

        const liveHtml = liveItems
          .map(
            (item, i) => `
          <button type="button" class="autocomplete-item" data-ac-idx="${i}">
            ${AC_ICON_PIN}
            <span>
              <div class="autocomplete-item-title">${escapeHtml(item.name)}</div>
              <div class="autocomplete-item-sub">${escapeHtml(item.subtitle || formatCoords(item.lat, item.lng))}</div>
            </span>
          </button>
        `
          )
          .join("");

        els.autocomplete.innerHTML = histHtml + liveHtml;
        els.autocomplete.classList.remove("hidden");

        els.autocomplete.querySelectorAll("[data-ac-hist]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const chosen = store.recentSearches[Number(btn.dataset.acHist)];
            if (!chosen) return;
            els.searchInput.value = chosen.name;
            els.searchClear.classList.toggle("hidden", !chosen.name);
            hideAutocomplete();
            if (Number.isFinite(chosen.lat) && Number.isFinite(chosen.lng)) {
              openPlaceDetails(chosen, true);
            } else {
              runTextSearch(chosen.query || chosen.name);
            }
          });
        });

        els.autocomplete.querySelectorAll("[data-ac-idx]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const chosen = liveItems[Number(btn.dataset.acIdx)];
            els.searchInput.value = chosen.name;
            els.searchClear.classList.toggle("hidden", !chosen.name);
            hideAutocomplete();
            openPlaceDetails(chosen, true);
          });
        });
      } catch {
        hideAutocomplete();
      }
    }, 260);
  });

  els.searchInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      runTextSearch(els.searchInput.value);
    } else if (e.key === "Escape") {
      if (!els.autocomplete.classList.contains("hidden")) {
        hideAutocomplete();
        e.stopPropagation();
      } else {
        els.searchInput.blur();
      }
    }
  });

  els.searchGo.addEventListener("click", () => runTextSearch(els.searchInput.value));
  els.searchClear.addEventListener("click", () => {
    els.searchInput.value = "";
    els.searchClear.classList.add("hidden");
    mapCtrl.clearMarkers();
    closeDrawer();
    els.searchInput.focus();
  });

  document.addEventListener("click", (e) => {
    if (
      !els.autocomplete.classList.contains("hidden") &&
      !e.target.closest(".search-omni-wrap") &&
      !e.target.closest("#autocomplete-list")
    ) {
      hideAutocomplete();
    }
    const wpAc = document.getElementById("wp-autocomplete");
    if (
      wpAc &&
      !wpAc.classList.contains("hidden") &&
      !e.target.closest("#wp-autocomplete") &&
      !e.target.closest("[data-wp-input]")
    ) {
      wpAc.classList.add("hidden");
    }
  });

  document.getElementById("btn-open-directions").addEventListener("click", openDirectionsPanel);
  document.getElementById("btn-menu-saved").addEventListener("click", () => {
    hideAutocomplete();
    openSavedPanel();
  });
  document.getElementById("btn-drawer-collapse").addEventListener("click", closeDrawer);

  document.querySelectorAll(".chip-btn").forEach((chip) => {
    chip.addEventListener("click", () => {
      document.querySelectorAll(".chip-btn").forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      runCategorySearch(chip.dataset.category);
    });
  });

  // Layers Popover
  els.layersToggle.addEventListener("click", (e) => {
    e.stopPropagation();
    const open = els.layersPopover.classList.toggle("hidden");
    els.layersToggle.setAttribute("aria-expanded", String(!open));
  });

  document.addEventListener("click", (e) => {
    if (
      !els.layersPopover.classList.contains("hidden") &&
      !e.target.closest(".layers-widget")
    ) {
      els.layersPopover.classList.add("hidden");
      els.layersToggle.setAttribute("aria-expanded", "false");
    }
  });

  document.querySelectorAll(".style-card").forEach((card) => {
    card.addEventListener("click", () => {
      document.querySelectorAll(".style-card").forEach((c) => c.classList.remove("active"));
      card.classList.add("active");
      store.settings.mapStyle = card.dataset.style;
      saveStore(store);
      mapCtrl.setStyle(card.dataset.style);
    });
  });

  document.getElementById("toggle-globe").addEventListener("change", (e) => {
    store.settings.globe = e.target.checked;
    saveStore(store);
    mapCtrl.setGlobe(e.target.checked);
  });
  document.getElementById("toggle-3d-buildings").addEventListener("change", (e) => {
    store.settings.buildings3D = e.target.checked;
    saveStore(store);
    mapCtrl.setOverlay("buildings3D", e.target.checked);
  });
  document.getElementById("toggle-3d-terrain").addEventListener("change", (e) => {
    store.settings.terrain3D = e.target.checked;
    saveStore(store);
    mapCtrl.setOverlay("terrain3D", e.target.checked);
    sync3DControlsUI();
  });
  document.getElementById("toggle-traffic-overlay").addEventListener("change", (e) => {
    store.settings.trafficOverlay = e.target.checked;
    saveStore(store);
    mapCtrl.setOverlay("traffic", e.target.checked);
    refreshTrafficOverlay();
  });
  document.getElementById("btn-save-tomtom-key").addEventListener("click", () => {
    const val = document.getElementById("input-tomtom-key").value.trim();
    store.settings.tomtomApiKey = val;
    saveStore(store);
    mapCtrl.setTomTomKey(val);
    if (val) {
      store.settings.trafficOverlay = true;
      document.getElementById("toggle-traffic-overlay").checked = true;
      saveStore(store);
      mapCtrl.setOverlay("traffic", true);
      showToast("TomTom live traffic key saved");
    } else {
      showToast("Cleared TomTom key; using OSM roadworks");
    }
    refreshTrafficOverlay();
  });
  document.getElementById("toggle-transit-overlay").addEventListener("change", (e) => {
    store.settings.transitOverlay = e.target.checked;
    saveStore(store);
    mapCtrl.setOverlay("transit", e.target.checked);
  });
  document.getElementById("toggle-bike-overlay").addEventListener("change", (e) => {
    store.settings.bikeOverlay = e.target.checked;
    saveStore(store);
    mapCtrl.setOverlay("bike", e.target.checked);
  });
  document.getElementById("toggle-street-photos").addEventListener("change", (e) => {
    appState.streetCoverageActive = e.target.checked;
    refreshStreetCoverageOverlay();
    if (e.target.checked) {
      showToast("Showing clickable 360° & street photo pins in view");
    }
  });
  document.getElementById("select-units").addEventListener("change", (e) => {
    store.settings.units = e.target.value;
    saveStore(store);
    updateMeasureUI();
    if (appState.drawerMode === "directions") renderDirectionsPanel();
    if (appState.drawerMode === "place" && appState.selectedPlace) openPlaceDetails(appState.selectedPlace, false);
  });

  // Map right controls
  document.getElementById("btn-world-view").addEventListener("click", () => {
    document.getElementById("toggle-globe").checked = true;
    store.settings.globe = true;
    saveStore(store);
    mapCtrl.zoomToGlobe();
  });
  document.getElementById("btn-zoom-in").addEventListener("click", () => mapCtrl.zoomIn());
  document.getElementById("btn-zoom-out").addEventListener("click", () => mapCtrl.zoomOut());
  document.getElementById("btn-compass-reset").addEventListener("click", () => mapCtrl.resetNorth());
  document.getElementById("btn-toggle-3d").addEventListener("click", () => {
    const is3d = mapCtrl.toggle3DTilt();
    sync3DControlsUI(is3d ? 60 : 0);
  });
  document.getElementById("btn-view-360").addEventListener("click", () => {
    if (appState.selectedPlace) {
      openStreetPhotosModal(appState.selectedPlace.lat, appState.selectedPlace.lng, appState.selectedPlace.name);
    } else {
      const c = mapCtrl.getCenter();
      openStreetPhotosModal(c.lat, c.lng, "Map Center");
    }
  });
  document.getElementById("btn-tilt-less")?.addEventListener("click", () => {
    const next = Math.max(0, (mapCtrl.map?.getPitch?.() ?? 60) - 15);
    mapCtrl.setPitch(next);
    sync3DControlsUI(next);
  });
  document.getElementById("btn-tilt-more")?.addEventListener("click", () => {
    const next = Math.min(70, Math.max(30, (mapCtrl.map?.getPitch?.() ?? 0) + 15));
    mapCtrl.setPitch(next);
    sync3DControlsUI(next);
  });
  document.getElementById("btn-orbit-3d")?.addEventListener("click", () => {
    mapCtrl.toggleOrbit3D();
  });
  document.getElementById("btn-quick-terrain")?.addEventListener("click", () => {
    const next = !(store.settings.terrain3D !== false);
    store.settings.terrain3D = next;
    saveStore(store);
    const cb = document.getElementById("toggle-3d-terrain");
    if (cb) cb.checked = next;
    mapCtrl.setOverlay("terrain3D", next);
    sync3DControlsUI();
  });
  document.getElementById("btn-exit-3d")?.addEventListener("click", () => {
    mapCtrl.toggle3DTilt(false);
    sync3DControlsUI(0);
  });
  document.getElementById("btn-pano-orbit-fallback")?.addEventListener("click", () => {
    const pt = appState.streetAnchor || mapCtrl.getCenter();
    closeStreetModal();
    mapCtrl.startOrbit3D(pt.lat, pt.lng, 16.0);
    sync3DControlsUI(62);
  });
  document.getElementById("btn-locate-me").addEventListener("click", () => locateUser());
  document.getElementById("btn-measure-tool").addEventListener("click", () => toggleMeasureTool());
  document.getElementById("btn-measure-close").addEventListener("click", () => toggleMeasureTool(false));
  document.getElementById("btn-measure-undo").addEventListener("click", () => {
    appState.measure.points.pop();
    updateMeasureUI();
  });
  document.getElementById("btn-measure-clear").addEventListener("click", () => {
    appState.measure.points = [];
    updateMeasureUI();
  });

  // Navigation Banner controls
  document.getElementById("btn-nav-voice").addEventListener("click", (e) => {
    appState.navSim.voice = !appState.navSim.voice;
    e.currentTarget.textContent = `Voice: ${appState.navSim.voice ? "On" : "Off"}`;
  });
  document.getElementById("btn-nav-pause").addEventListener("click", (e) => {
    appState.navSim.paused = !appState.navSim.paused;
    e.currentTarget.textContent = appState.navSim.paused ? "Resume" : "Pause";
  });
  document.getElementById("btn-nav-stop").addEventListener("click", stopNavSimulation);

  // Context Menu Actions
  document.querySelectorAll(".ctx-item").forEach((item) => {
    item.addEventListener("click", async () => {
      const pt = appState.contextLatLng;
      hideContextMenu();
      if (!pt) return;
      const action = item.dataset.action;
      if (action === "whats-here") {
        const rev = await reverseGeocode(pt.lat, pt.lng);
        openPlaceDetails(rev, false);
      } else if (action === "dir-from") {
        const rev = await reverseGeocode(pt.lat, pt.lng);
        setWaypoint(0, rev);
        openDirectionsPanel();
      } else if (action === "dir-to") {
        const rev = await reverseGeocode(pt.lat, pt.lng);
        setWaypoint(appState.directions.waypoints.length - 1, rev);
        openDirectionsPanel();
      } else if (action === "add-stop") {
        const rev = await reverseGeocode(pt.lat, pt.lng);
        const len = appState.directions.waypoints.length;
        appState.directions.waypoints.splice(len - 1, 0, {
          label: rev.name,
          lat: rev.lat,
          lng: rev.lng,
        });
        openDirectionsPanel();
      } else if (action === "measure-from") {
        toggleMeasureTool(true);
        appState.measure.points = [pt];
        updateMeasureUI();
      } else if (action === "nearby") {
        runCategorySearch("restaurant", pt);
      } else if (action === "street-photos") {
        openStreetPhotosModal(pt.lat, pt.lng, formatCoords(pt.lat, pt.lng));
      } else if (action === "copy-coords") {
        const txt = formatCoords(pt.lat, pt.lng);
        await navigator.clipboard?.writeText(txt).catch(() => {});
        showToast(`Copied ${txt}`);
      }
    });
  });

  document.getElementById("btn-street-modal-close").addEventListener("click", () => {
    closeStreetModal();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      hideContextMenu();
      hideAutocomplete();
      closeStreetModal();
      els.layersPopover.classList.add("hidden");
    }
  });
}

function bootstrap() {
  const hashView = parseMapHash(location.hash);
  const initialView = hashView || {
    lat: 28.6139,
    lng: 77.209,
    zoom: 11,
    pitch: 0,
    bearing: 0,
    style: store.settings.mapStyle || "street",
  };

  document.getElementById("select-units").value = store.settings.units;
  document.getElementById("toggle-globe").checked = store.settings.globe !== false;
  document.getElementById("toggle-3d-buildings").checked = store.settings.buildings3D;
  document.getElementById("toggle-3d-terrain").checked = store.settings.terrain3D !== false;
  document.getElementById("toggle-traffic-overlay").checked = Boolean(store.settings.trafficOverlay);
  document.getElementById("input-tomtom-key").value = store.settings.tomtomApiKey || "";
  document.getElementById("toggle-transit-overlay").checked = store.settings.transitOverlay;
  document.getElementById("toggle-bike-overlay").checked = store.settings.bikeOverlay;
  document.querySelectorAll(".style-card").forEach((c) => {
    c.classList.toggle("active", c.dataset.style === initialView.style);
  });

  mapCtrl.setGlobe(store.settings.globe !== false);
  mapCtrl.setTomTomKey(store.settings.tomtomApiKey || "");
  mapCtrl.setOverlay("buildings3D", store.settings.buildings3D);
  mapCtrl.setOverlay("terrain3D", store.settings.terrain3D !== false);
  mapCtrl.setOverlay("traffic", Boolean(store.settings.trafficOverlay));
  mapCtrl.setOverlay("transit", store.settings.transitOverlay);
  mapCtrl.setOverlay("bike", store.settings.bikeOverlay);
  mapCtrl.init(initialView);
  els.cursorCoords.textContent = formatCoords(initialView.lat, initialView.lng);
  els.zoomReadout.textContent = `Z ${initialView.zoom.toFixed(1)}`;
  updateHorizonStarsReadout(initialView);
  sync3DControlsUI(initialView.pitch);
  if (store.settings.trafficOverlay) {
    refreshTrafficOverlay();
  }

  wireGlobalControls();
}

bootstrap();
