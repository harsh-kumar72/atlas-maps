"""Unit tests for atlas_core.geo."""

import unittest

from atlas_core.geo import (
    LatLng,
    build_gpx,
    decode_polyline,
    haversine_meters,
    parse_coordinates,
    polygon_area_sq_meters,
    polyline_length_meters,
    validate_route,
)


class TestGeoCore(unittest.TestCase):
    def test_parse_decimal_coordinates(self):
        pt = parse_coordinates("28.6139, 77.2090")
        self.assertIsNotNone(pt)
        self.assertAlmostEqual(pt.lat, 28.6139, places=4)
        self.assertAlmostEqual(pt.lng, 77.2090, places=4)

        pt_hem = parse_coordinates("33.8688° S, 151.2093° E")
        self.assertIsNotNone(pt_hem)
        self.assertAlmostEqual(pt_hem.lat, -33.8688, places=4)
        self.assertAlmostEqual(pt_hem.lng, 151.2093, places=4)

        # Explicit E/W before N/S must swap correctly
        pt_swapped = parse_coordinates("77.2090° E, 28.6139° N")
        self.assertIsNotNone(pt_swapped)
        self.assertAlmostEqual(pt_swapped.lat, 28.6139, places=4)
        self.assertAlmostEqual(pt_swapped.lng, 77.2090, places=4)

    def test_parse_dms_coordinates(self):
        pt = parse_coordinates("""28°36'50"N 77°12'32"E""")
        self.assertIsNotNone(pt)
        self.assertAlmostEqual(pt.lat, 28 + 36 / 60 + 50 / 3600, places=5)
        self.assertAlmostEqual(pt.lng, 77 + 12 / 60 + 32 / 3600, places=5)

    def test_parse_invalid_coordinates(self):
        self.assertIsNone(parse_coordinates("New Delhi, India"))
        self.assertIsNone(parse_coordinates("95.0, 77.2"))
        self.assertIsNone(parse_coordinates("28.6, 185.0"))
        self.assertIsNone(parse_coordinates("""28°75'10"N 77°12'32"E"""))

    def test_haversine_and_area(self):
        # 1 degree longitude at equator ~ 111.195 km on mean WGS84 sphere
        d = haversine_meters(LatLng(0.0, 0.0), LatLng(0.0, 1.0))
        self.assertTrue(111000 < d < 111400, f"Unexpected distance: {d}")

        # 1x1 deg box near equator
        sq = [
            LatLng(0.0, 0.0),
            LatLng(0.0, 1.0),
            LatLng(1.0, 1.0),
            LatLng(1.0, 0.0),
        ]
        area = polygon_area_sq_meters(sq)
        self.assertTrue(1.22e10 < area < 1.25e10, f"Unexpected area: {area}")
        self.assertEqual(polygon_area_sq_meters([LatLng(0, 0), LatLng(0, 1)]), 0.0)

    def test_decode_polyline_5_and_6(self):
        # Standard Google/OSRM precision=5 example: (38.5, -120.2), (40.7, -120.95), (43.252, -126.453)
        pts5 = decode_polyline("_p~iF~ps|U_ulLnnqC_mqNvxq`@", precision=5)
        self.assertEqual(len(pts5), 3)
        self.assertAlmostEqual(pts5[0].lat, 38.5, places=4)
        self.assertAlmostEqual(pts5[0].lng, -120.2, places=4)
        self.assertAlmostEqual(pts5[2].lat, 43.252, places=3)

        # Valhalla precision=6 encoder helper inline check
        def encode6(points):
            out = []
            prev_lat = 0
            prev_lng = 0
            for p in points:
                ilat = round(p.lat * 1e6)
                ilng = round(p.lng * 1e6)
                for val in (ilat - prev_lat, ilng - prev_lng):
                    v = ~(val << 1) if val < 0 else (val << 1)
                    while v >= 0x20:
                        out.append(chr((0x20 | (v & 0x1F)) + 63))
                        v >>= 5
                    out.append(chr(v + 63))
                prev_lat, prev_lng = ilat, ilng
            return "".join(out)

        orig = [LatLng(28.6139, 77.2090), LatLng(28.6315, 77.2167)]
        pts6 = decode_polyline(encode6(orig), precision=6)
        self.assertEqual(len(pts6), 2)
        self.assertAlmostEqual(pts6[1].lat, 28.6315, places=5)
        self.assertAlmostEqual(pts6[1].lng, 77.2167, places=5)

    def test_validate_route_checks(self):
        a = LatLng(28.6139, 77.2090)
        mid = LatLng(28.6220, 77.2130)
        b = LatLng(28.6315, 77.2167)
        dist = polyline_length_meters([a, mid, b])

        ok_res = validate_route([a, b], [a, mid, b], reported_distance_m=dist)
        self.assertTrue(ok_res.valid)
        self.assertEqual(ok_res.errors, [])
        self.assertEqual(ok_res.warnings, [])

        # Precision mismatch (out of bounds latitude)
        bad_bounds = validate_route([a, b], [LatLng(286.139, 772.09), b])
        self.assertFalse(bad_bounds.valid)

        # Far-from-road warning (> 500 m)
        slightly_off = LatLng(28.6200, 77.2090)  # ~678m north
        warn_res = validate_route([slightly_off, b], [a, mid, b])
        self.assertTrue(warn_res.valid)
        self.assertTrue(any("snapped" in w.lower() for w in warn_res.warnings))

        # Ocean / disconnected (> 25 km snap)
        ocean = LatLng(0.0, 0.0)
        far_res = validate_route([ocean, b], [a, mid, b])
        self.assertFalse(far_res.valid)

    def test_build_gpx(self):
        xml = build_gpx("Test & <Route>", [LatLng(28.6, 77.2), LatLng(28.7, 77.3)])
        self.assertIn("<name>Test &amp; &lt;Route&gt;</name>", xml)
        self.assertIn('<trkpt lat="28.600000" lon="77.200000"></trkpt>', xml)


if __name__ == "__main__":
    unittest.main()
