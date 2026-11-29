"""Accurate geospatial math, coordinate parsing, polyline decoding, and route validation."""

from __future__ import annotations

import math
import re
from dataclasses import dataclass, field
from typing import Iterable, List, Optional, Sequence, Tuple

EARTH_RADIUS_M = 6371008.8

_DECIMAL_PAIR_RE = re.compile(
    r"^\s*([+-]?\d+(?:\.\d+)?)\s*°?\s*([NSns])?\s*[,\s;]+\s*([+-]?\d+(?:\.\d+)?)\s*°?\s*([EWew])?\s*$"
)
_DMS_SINGLE_RE = re.compile(
    r"([+-]?\d+(?:\.\d+)?)\s*°\s*(?:(\d+(?:\.\d+)?)\s*[′']\s*)?(?:(\d+(?:\.\d+)?)\s*[″\"]\s*)?([NSEWnsew])?"
)


@dataclass(frozen=True)
class LatLng:
    """Validated geographic coordinate in WGS84 degrees."""

    lat: float
    lng: float

    def is_valid(self) -> bool:
        return (
            math.isfinite(self.lat)
            and math.isfinite(self.lng)
            and -90.0 <= self.lat <= 90.0
            and -180.0 <= self.lng <= 180.0
        )

    def to_dict(self) -> dict:
        return {"lat": self.lat, "lng": self.lng}


@dataclass
class RouteValidationResult:
    """Result of validating a decoded route against requested waypoints."""

    valid: bool
    warnings: List[str] = field(default_factory=list)
    errors: List[str] = field(default_factory=list)
    origin_snap_m: Optional[float] = None
    destination_snap_m: Optional[float] = None
    route_distance_m: Optional[float] = None
    straight_distance_m: Optional[float] = None

    def to_dict(self) -> dict:
        return {
            "valid": self.valid,
            "warnings": self.warnings,
            "errors": self.errors,
            "origin_snap_m": self.origin_snap_m,
            "destination_snap_m": self.destination_snap_m,
            "route_distance_m": self.route_distance_m,
            "straight_distance_m": self.straight_distance_m,
        }


def parse_coordinates(text: str) -> Optional[LatLng]:
    """Parse decimal or DMS coordinate strings into a validated LatLng, or None."""
    if not text or not isinstance(text, str):
        return None
    cleaned = text.strip()

    # 1. Try decimal pair (e.g. "28.6139, 77.2090", "28.6139° N, 77.2090° E")
    m = _DECIMAL_PAIR_RE.match(cleaned)
    if m:
        v1 = float(m.group(1))
        h1 = m.group(2).upper() if m.group(2) else None
        v2 = float(m.group(3))
        h2 = m.group(4).upper() if m.group(4) else None

        if h1 in ("S", "W"):
            v1 = -abs(v1)
        elif h1 in ("N", "E"):
            v1 = abs(v1)

        if h2 in ("S", "W"):
            v2 = -abs(v2)
        elif h2 in ("N", "E"):
            v2 = abs(v2)

        # Respect explicit E/W vs N/S labels if written lng-first
        if h1 in ("E", "W") and h2 in ("N", "S"):
            coord = LatLng(lat=v2, lng=v1)
        else:
            coord = LatLng(lat=v1, lng=v2)
        return coord if coord.is_valid() else None

    # 2. Try DMS pair (e.g. 28°36'50"N 77°12'32"E)
    parts = _DMS_SINGLE_RE.findall(cleaned)
    if len(parts) == 2:
        # Ensure the entire string is essentially covered by the two DMS tokens
        remainder = _DMS_SINGLE_RE.sub("", cleaned).replace(",", "").strip()
        if remainder == "":
            parsed: List[Tuple[float, Optional[str]]] = []
            for deg_s, min_s, sec_s, hemi_s in parts:
                deg = float(deg_s)
                mins = float(min_s) if min_s else 0.0
                secs = float(sec_s) if sec_s else 0.0
                if mins >= 60.0 or secs >= 60.0:
                    return None
                sign = -1.0 if deg < 0 else 1.0
                val = sign * (abs(deg) + mins / 60.0 + secs / 3600.0)
                hemi = hemi_s.upper() if hemi_s else None
                if hemi in ("S", "W"):
                    val = -abs(val)
                elif hemi in ("N", "E"):
                    val = abs(val)
                parsed.append((val, hemi))

            (v1, h1), (v2, h2) = parsed
            if h1 in ("E", "W") and h2 in ("N", "S"):
                coord = LatLng(lat=v2, lng=v1)
            else:
                coord = LatLng(lat=v1, lng=v2)
            return coord if coord.is_valid() else None

    return None


def haversine_meters(a: LatLng, b: LatLng) -> float:
    """Calculate great-circle distance in meters using the WGS84 mean radius."""
    lat1 = math.radians(a.lat)
    lat2 = math.radians(b.lat)
    dlat = lat2 - lat1
    dlng = math.radians(b.lng - a.lng)
    sin_dlat = math.sin(dlat / 2.0)
    sin_dlng = math.sin(dlng / 2.0)
    h = sin_dlat * sin_dlat + math.cos(lat1) * math.cos(lat2) * sin_dlng * sin_dlng
    c = 2.0 * math.atan2(math.sqrt(h), math.sqrt(max(0.0, 1.0 - h)))
    return EARTH_RADIUS_M * c


def polyline_length_meters(points: Sequence[LatLng]) -> float:
    """Sum geodesic segment lengths along a polyline."""
    if len(points) < 2:
        return 0.0
    return sum(haversine_meters(points[i], points[i + 1]) for i in range(len(points) - 1))


def polygon_area_sq_meters(points: Sequence[LatLng]) -> float:
    """Compute geodesic polygon area in square meters using spherical excess."""
    if len(points) < 3:
        return 0.0
    ring = list(points)
    if ring[0] != ring[-1]:
        ring.append(ring[0])

    total = 0.0
    for i in range(len(ring) - 1):
        p1 = ring[i]
        p2 = ring[i + 1]
        total += math.radians(p2.lng - p1.lng) * (
            2.0 + math.sin(math.radians(p1.lat)) + math.sin(math.radians(p2.lat))
        )
    return abs(total * (EARTH_RADIUS_M ** 2) / 2.0)


def decode_polyline(encoded: str, precision: int = 6) -> List[LatLng]:
    """Decode an encoded polyline string (precision=6 for Valhalla, 5 for OSRM)."""
    if not encoded:
        return []
    factor = 10 ** precision
    index = 0
    lat = 0
    lng = 0
    coords: List[LatLng] = []
    length = len(encoded)

    while index < length:
        for is_lng in (False, True):
            shift = 0
            result = 0
            while True:
                if index >= length:
                    raise ValueError("Truncated encoded polyline")
                b = ord(encoded[index]) - 63
                index += 1
                result |= (b & 0x1F) << shift
                shift += 5
                if b < 0x20:
                    break
            delta = ~(result >> 1) if (result & 1) else (result >> 1)
            if is_lng:
                lng += delta
            else:
                lat += delta
        coords.append(LatLng(lat=lat / factor, lng=lng / factor))
    return coords


def validate_route(
    waypoints: Sequence[LatLng],
    geometry: Sequence[LatLng],
    reported_distance_m: Optional[float] = None,
    warn_snap_m: float = 500.0,
    max_snap_m: float = 25000.0,
) -> RouteValidationResult:
    """Verify route geometry integrity, bounds, snap distance, and distance consistency."""
    errors: List[str] = []
    warnings: List[str] = []

    if len(waypoints) < 2:
        errors.append("At least two waypoints (origin and destination) are required.")
    for idx, wp in enumerate(waypoints):
        if not wp.is_valid():
            errors.append(f"Waypoint {idx + 1} has out-of-range coordinates: {wp}")

    if len(geometry) < 2:
        errors.append("Route geometry must contain at least 2 points.")
    else:
        for idx, pt in enumerate(geometry):
            if not pt.is_valid():
                errors.append(
                    f"Decoded geometry point {idx} out of bounds ({pt.lat}, {pt.lng}) "
                    "-- possible polyline precision mismatch."
                )
                break

    if errors:
        return RouteValidationResult(valid=False, warnings=warnings, errors=errors)

    origin_snap = haversine_meters(waypoints[0], geometry[0])
    dest_snap = haversine_meters(waypoints[-1], geometry[-1])
    geom_dist = polyline_length_meters(geometry)
    straight_dist = sum(
        haversine_meters(waypoints[i], waypoints[i + 1]) for i in range(len(waypoints) - 1)
    )

    if origin_snap > max_snap_m:
        errors.append(
            f"Origin is {origin_snap / 1000:.1f} km from the nearest routable road/path."
        )
    elif origin_snap > warn_snap_m:
        warnings.append(
            f"Origin snapped {round(origin_snap)} m to nearest routable road/path."
        )

    if dest_snap > max_snap_m:
        errors.append(
            f"Destination is {dest_snap / 1000:.1f} km from the nearest routable road/path."
        )
    elif dest_snap > warn_snap_m:
        warnings.append(
            f"Destination snapped {round(dest_snap)} m to nearest routable road/path."
        )

    # Check geometry distance against straight-line lower bound (accounting for snap offset)
    min_expected = max(0.0, straight_dist - origin_snap - dest_snap) * 0.95
    if straight_dist > 100.0 and geom_dist < min_expected:
        errors.append(
            f"Route length ({geom_dist:.0f} m) is impossibly shorter than endpoint separation ({straight_dist:.0f} m)."
        )

    if reported_distance_m is not None and geom_dist > 100.0:
        ratio = reported_distance_m / geom_dist
        if ratio < 0.7 or ratio > 1.35:
            warnings.append(
                f"Provider reported distance ({reported_distance_m:.0f} m) differs from geometry length ({geom_dist:.0f} m)."
            )

    return RouteValidationResult(
        valid=len(errors) == 0,
        warnings=warnings,
        errors=errors,
        origin_snap_m=round(origin_snap, 2),
        destination_snap_m=round(dest_snap, 2),
        route_distance_m=round(geom_dist, 2),
        straight_distance_m=round(straight_dist, 2),
    )


def build_gpx(name: str, points: Iterable[LatLng]) -> str:
    """Serialize a route or track into a valid GPX 1.1 XML document."""
    safe_name = (
        (name or "Atlas Maps Route")
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
    )
    trkpts = "\n".join(
        f'      <trkpt lat="{pt.lat:.6f}" lon="{pt.lng:.6f}"></trkpt>'
        for pt in points
        if pt.is_valid()
    )
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<gpx version="1.1" creator="Atlas Maps" xmlns="http://www.topografix.com/GPX/1/1">\n'
        "  <trk>\n"
        f"    <name>{safe_name}</name>\n"
        "    <trkseg>\n"
        f"{trkpts}\n"
        "    </trkseg>\n"
        "  </trk>\n"
        "</gpx>\n"
    )
