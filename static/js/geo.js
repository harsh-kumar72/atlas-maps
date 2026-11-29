/**
 * Exact client-side geospatial primitives: coordinate parsing, Haversine,
 * spherical polygon area, polyline5/6 decoding, route integrity validation,
 * and GPX/GeoJSON serialization.
 */

export const EARTH_RADIUS_M = 6371008.8;

const DECIMAL_PAIR_RE =
  /^\s*([+-]?\d+(?:\.\d+)?)\s*°?\s*([NSns])?\s*[,\s;]+\s*([+-]?\d+(?:\.\d+)?)\s*°?\s*([EWew])?\s*$/;
const DMS_SINGLE_RE =
  /([+-]?\d+(?:\.\d+)?)\s*°\s*(?:(\d+(?:\.\d+)?)\s*[′']\s*)?(?:(\d+(?:\.\d+)?)\s*[″"]\s*)?([NSEWnsew])?/g;

export function isValidLatLng(pt) {
  return (
    pt != null &&
    Number.isFinite(pt.lat) &&
    Number.isFinite(pt.lng) &&
    pt.lat >= -90 &&
    pt.lat <= 90 &&
    pt.lng >= -180 &&
    pt.lng <= 180
  );
}

export function formatCoords(lat, lng, decimals = 5) {
  return `${Number(lat).toFixed(decimals)}, ${Number(lng).toFixed(decimals)}`;
}

export function formatDMS(lat, lng) {
  const toDMS = (val, pos, neg) => {
    const hemi = val >= 0 ? pos : neg;
    const abs = Math.abs(val);
    const deg = Math.floor(abs);
    const minFloat = (abs - deg) * 60;
    const min = Math.floor(minFloat);
    const sec = ((minFloat - min) * 60).toFixed(1);
    return `${deg}°${min}'${sec}"${hemi}`;
  };
  return `${toDMS(lat, "N", "S")} ${toDMS(lng, "E", "W")}`;
}

export function parseCoordinates(input) {
  if (!input || typeof input !== "string") return null;
  const cleaned = input.trim();

  const dec = DECIMAL_PAIR_RE.exec(cleaned);
  if (dec) {
    let v1 = Number(dec[1]);
    const h1 = dec[2] ? dec[2].toUpperCase() : null;
    let v2 = Number(dec[3]);
    const h2 = dec[4] ? dec[4].toUpperCase() : null;

    if (h1 === "S" || h1 === "W") v1 = -Math.abs(v1);
    if (h1 === "N" || h1 === "E") v1 = Math.abs(v1);
    if (h2 === "S" || h2 === "W") v2 = -Math.abs(v2);
    if (h2 === "N" || h2 === "E") v2 = Math.abs(v2);

    const pt =
      (h1 === "E" || h1 === "W") && (h2 === "N" || h2 === "S")
        ? { lat: v2, lng: v1 }
        : { lat: v1, lng: v2 };
    return isValidLatLng(pt) ? pt : null;
  }

  DMS_SINGLE_RE.lastIndex = 0;
  const parts = [...cleaned.matchAll(DMS_SINGLE_RE)];
  if (parts.length === 2) {
    DMS_SINGLE_RE.lastIndex = 0;
    const remainder = cleaned.replace(DMS_SINGLE_RE, "").replace(/,/g, "").trim();
    if (remainder === "") {
      const vals = [];
      for (const p of parts) {
        const deg = Number(p[1]);
        const mins = p[2] ? Number(p[2]) : 0;
        const secs = p[3] ? Number(p[3]) : 0;
        if (mins >= 60 || secs >= 60) return null;
        const sign = deg < 0 ? -1 : 1;
        let val = sign * (Math.abs(deg) + mins / 60 + secs / 3600);
        const hemi = p[4] ? p[4].toUpperCase() : null;
        if (hemi === "S" || hemi === "W") val = -Math.abs(val);
        if (hemi === "N" || hemi === "E") val = Math.abs(val);
        vals.push({ val, hemi });
      }
      const pt =
        (vals[0].hemi === "E" || vals[0].hemi === "W") &&
        (vals[1].hemi === "N" || vals[1].hemi === "S")
          ? { lat: vals[1].val, lng: vals[0].val }
          : { lat: vals[0].val, lng: vals[1].val };
      return isValidLatLng(pt) ? pt : null;
    }
  }
  return null;
}

export function haversineMeters(a, b) {
  const rad = Math.PI / 180;
  const lat1 = a.lat * rad;
  const lat2 = b.lat * rad;
  const dLat = lat2 - lat1;
  const dLng = (b.lng - a.lng) * rad;
  const s1 = Math.sin(dLat / 2);
  const s2 = Math.sin(dLng / 2);
  const h = s1 * s1 + Math.cos(lat1) * Math.cos(lat2) * s2 * s2;
  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
  return EARTH_RADIUS_M * c;
}

export function polylineLengthMeters(points) {
  if (!points || points.length < 2) return 0;
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) {
    total += haversineMeters(points[i], points[i + 1]);
  }
  return total;
}

export function polygonAreaSqMeters(points) {
  if (!points || points.length < 3) return 0;
  const rad = Math.PI / 180;
  const ring = [...points, points[0]];
  let total = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const p1 = ring[i];
    const p2 = ring[i + 1];
    total +=
      (p2.lng - p1.lng) *
      rad *
      (2 + Math.sin(p1.lat * rad) + Math.sin(p2.lat * rad));
  }
  return Math.abs((total * EARTH_RADIUS_M * EARTH_RADIUS_M) / 2);
}

export function decodePolyline(encoded, precision = 6) {
  if (!encoded) return [];
  const factor = Math.pow(10, precision);
  let index = 0;
  let lat = 0;
  let lng = 0;
  const coords = [];

  while (index < encoded.length) {
    for (const isLng of [false, true]) {
      let shift = 0;
      let result = 0;
      while (true) {
        if (index >= encoded.length) throw new Error("Truncated encoded polyline");
        const b = encoded.charCodeAt(index++) - 63;
        result |= (b & 0x1f) << shift;
        shift += 5;
        if (b < 0x20) break;
      }
      const delta = result & 1 ? ~(result >> 1) : result >> 1;
      if (isLng) lng += delta;
      else lat += delta;
    }
    coords.push({ lat: lat / factor, lng: lng / factor });
  }
  return coords;
}

export function validateRoute(waypoints, geometry, reportedDistanceM = null) {
  const errors = [];
  const warnings = [];

  if (!waypoints || waypoints.length < 2) {
    errors.push("At least two waypoints (origin and destination) are required.");
  } else {
    waypoints.forEach((wp, i) => {
      if (!isValidLatLng(wp)) errors.push(`Waypoint ${i + 1} has invalid coordinates.`);
    });
  }

  if (!geometry || geometry.length < 2) {
    errors.push("Route geometry has fewer than 2 points.");
  } else {
    for (let i = 0; i < geometry.length; i++) {
      if (!isValidLatLng(geometry[i])) {
        errors.push(`Decoded point ${i} out of bounds (precision mismatch).`);
        break;
      }
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors, warnings };
  }

  const originSnapM = haversineMeters(waypoints[0], geometry[0]);
  const destSnapM = haversineMeters(waypoints[waypoints.length - 1], geometry[geometry.length - 1]);
  const geomDist = polylineLengthMeters(geometry);
  let straightDist = 0;
  for (let i = 0; i < waypoints.length - 1; i++) {
    straightDist += haversineMeters(waypoints[i], waypoints[i + 1]);
  }

  if (originSnapM > 25000) {
    errors.push(`Origin is ${(originSnapM / 1000).toFixed(1)} km from nearest routable road.`);
  } else if (originSnapM > 500) {
    warnings.push(`Origin snapped ${Math.round(originSnapM)} m to nearest road/path.`);
  }

  if (destSnapM > 25000) {
    errors.push(`Destination is ${(destSnapM / 1000).toFixed(1)} km from nearest routable road.`);
  } else if (destSnapM > 500) {
    warnings.push(`Destination snapped ${Math.round(destSnapM)} m to nearest road/path.`);
  }

  const minExpected = Math.max(0, straightDist - originSnapM - destSnapM) * 0.95;
  if (straightDist > 100 && geomDist < minExpected) {
    errors.push(`Route length (${Math.round(geomDist)} m) violates geodesic minimum.`);
  }

  if (reportedDistanceM != null && geomDist > 100) {
    const ratio = reportedDistanceM / geomDist;
    if (ratio < 0.7 || ratio > 1.35) {
      warnings.push(
        `Provider distance (${Math.round(reportedDistanceM)} m) differs from geometry (${Math.round(geomDist)} m).`
      );
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    originSnapM: Math.round(originSnapM),
    destSnapM: Math.round(destSnapM),
    routeDistanceM: Math.round(geomDist),
  };
}

export function formatDistance(meters, units = "metric") {
  if (!Number.isFinite(meters)) return "—";
  if (units === "imperial") {
    const feet = meters * 3.28084;
    if (feet < 1000) return `${Math.round(feet)} ft`;
    return `${(meters / 1609.344).toFixed(meters >= 16093 ? 1 : 2)} mi`;
  }
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(meters >= 10000 ? 1 : 2)} km`;
}

export function formatArea(sqMeters, units = "metric") {
  if (!Number.isFinite(sqMeters)) return "—";
  if (units === "imperial") {
    const sqFt = sqMeters * 10.76391;
    if (sqFt < 43560) return `${Math.round(sqFt).toLocaleString()} ft²`;
    const sqMi = sqMeters / 2589988.11;
    return `${sqMi.toFixed(2)} mi²`;
  }
  if (sqMeters < 10000) return `${Math.round(sqMeters).toLocaleString()} m²`;
  return `${(sqMeters / 1e6).toFixed(3)} km²`;
}

export function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${Math.max(1, mins)} min`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hrs} hr ${rem} min` : `${hrs} hr`;
}

export function formatArrivalTime(seconds, now = new Date()) {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  const arrival = new Date(now.getTime() + seconds * 1000);
  const timeStr = arrival.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const dayDiff = Math.floor(
    (Date.UTC(arrival.getFullYear(), arrival.getMonth(), arrival.getDate()) -
      Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) /
      86400000
  );
  return dayDiff > 0 ? `${timeStr} (+${dayDiff}d)` : timeStr;
}

export function buildGPX(name, points) {
  const safe = String(name || "Atlas Maps Route")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  const trkpts = points
    .filter(isValidLatLng)
    .map((p) => `      <trkpt lat="${p.lat.toFixed(6)}" lon="${p.lng.toFixed(6)}"></trkpt>`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Atlas Maps" xmlns="http://www.topografix.com/GPX/1/1">
  <trk>
    <name>${safe}</name>
    <trkseg>
${trkpts}
    </trkseg>
  </trk>
</gpx>
`;
}

export function buildGeoJSON(savedPlaces, route = null) {
  const features = savedPlaces.map((p) => ({
    type: "Feature",
    properties: {
      name: p.name,
      category: p.category || "saved",
      list: p.list || "Starred",
      address: p.subtitle || "",
    },
    geometry: {
      type: "Point",
      coordinates: [p.lng, p.lat],
    },
  }));

  if (route && route.geometry && route.geometry.length >= 2) {
    features.push({
      type: "Feature",
      properties: {
        name: route.summary || "Route",
        mode: route.mode,
        distance_m: route.distanceM,
        duration_s: route.durationS,
      },
      geometry: {
        type: "LineString",
        coordinates: route.geometry.map((p) => [p.lng, p.lat]),
      },
    });
  }

  return JSON.stringify({ type: "FeatureCollection", features }, null, 2);
}
