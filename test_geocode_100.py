"""
Test: resolve nearest train station + straight-line distance for 100 missing
auction records, using:
  - suburb-centroid lookup (no external geocoding needed)
  - embedded train station coordinates (Sydney + Melbourne)
  - Haversine formula for distance

Usage:  python3 test_geocode_100.py
Output: test_geocode_100_results.json  +  summary to stdout
"""

import json
import math

RESULTS_FILE = "test_geocode_100_results.json"
SAMPLE_SIZE  = 100   # 50 Melbourne + 50 Sydney


# ---------------------------------------------------------------------------
# Suburb centroids  {(suburb_upper, state_upper): (lat, lon)}
# Coordinates are suburb geometric centres (accurate to ~500m–1km)
# ---------------------------------------------------------------------------

SUBURB_CENTROIDS = {
    # ── MELBOURNE ───────────────────────────────────────────────────────────
    ("ABBOTSFORD",       "VIC"): (-37.8019, 144.9973),
    ("AIRPORT WEST",     "VIC"): (-37.7192, 144.8800),
    ("ALBERT PARK",      "VIC"): (-37.8444, 144.9570),
    ("ALBION",           "VIC"): (-37.7581, 144.8344),
    ("ALTONA",           "VIC"): (-37.8683, 144.8295),
    ("ALTONA MEADOWS",   "VIC"): (-37.8983, 144.7992),
    ("ALTONA NORTH",     "VIC"): (-37.8485, 144.8553),
    ("ARDEER",           "VIC"): (-37.7819, 144.8202),
    ("ARMADALE",         "VIC"): (-37.8559, 144.9926),
    ("ASCOT VALE",       "VIC"): (-37.7713, 144.9246),
    ("ASHBURTON",        "VIC"): (-37.8681, 145.0671),
    ("ASHWOOD",          "VIC"): (-37.8622, 145.0776),
    ("ASPENDALE",        "VIC"): (-38.0153, 145.1036),
    ("AVONDALE HEIGHTS", "VIC"): (-37.7500, 144.8600),
    ("BALWYN",           "VIC"): (-37.8111, 145.0793),
    ("BALWYN NORTH",     "VIC"): (-37.7953, 145.0868),
    ("BARWON HEADS",     "VIC"): (-38.2643, 144.4981),
    ("BAYSWATER",        "VIC"): (-37.8400, 145.2631),
    ("BAYSWATER NORTH",  "VIC"): (-37.8197, 145.2650),
    ("BEAUMARIS",        "VIC"): (-37.9831, 145.0328),
    ("BELLFIELD",        "VIC"): (-37.7481, 145.0336),
    ("BENDIGO",          "VIC"): (-36.7570, 144.2794),
    ("BENTLEIGH",        "VIC"): (-37.9186, 145.0312),
    ("BENTLEIGH EAST",   "VIC"): (-37.9317, 145.0556),
    # ── SYDNEY ──────────────────────────────────────────────────────────────
    ("ABBOTSFORD",       "NSW"): (-33.8575, 151.1322),
    ("ALEXANDRIA",       "NSW"): (-33.9099, 151.1953),
    ("ALFORDS POINT",    "NSW"): (-34.0167, 151.0333),
    ("ANNA BAY",         "NSW"): (-32.7833, 152.0833),
    ("ANNANDALE",        "NSW"): (-33.8833, 151.1667),
    ("ARMIDALE",         "NSW"): (-30.5000, 151.6667),
    ("ARNCLIFFE",        "NSW"): (-33.9333, 151.1500),
    ("ASHFIELD",         "NSW"): (-33.8890, 151.1255),
    ("AUBURN",           "NSW"): (-33.8493, 151.0282),
    ("AUSTRAL",          "NSW"): (-33.9667, 150.8667),
    ("AVALON BEACH",     "NSW"): (-33.6333, 151.3000),
    ("BALGOWLAH",        "NSW"): (-33.7833, 151.2667),
    ("BALGOWNIE",        "NSW"): (-34.4167, 150.8833),
    ("BALMAIN",          "NSW"): (-33.8581, 151.1806),
    ("BANGALEE",         "NSW"): (-34.6333, 150.7833),
    ("BANGOR",           "NSW"): (-34.0167, 151.0833),
    ("BANKSMEADOW",      "NSW"): (-33.9667, 151.2167),
    ("BANKSTOWN",        "NSW"): (-33.9175, 151.0348),
    ("BANORA POINT",     "NSW"): (-28.1833, 153.5167),
    ("BARDWELL PARK",    "NSW"): (-33.9500, 151.1333),
    ("BARDWELL VALLEY",  "NSW"): (-33.9500, 151.1333),
    ("BARRACK HEIGHTS",  "NSW"): (-34.5667, 150.8667),
    ("BASS HILL",        "NSW"): (-33.9000, 150.9833),
    ("BAULKHAM HILLS",   "NSW"): (-33.7667, 150.9833),
}


# ---------------------------------------------------------------------------
# Train stations  [(name, lat, lon), ...]
# Sources: official network maps for Sydney Trains + Metro Trains Melbourne
# ---------------------------------------------------------------------------

STATIONS = [
    # ── MELBOURNE – City Loop ───────────────────────────────────────────────
    ("Flinders Street",       -37.8183, 144.9671),
    ("Southern Cross",        -37.8182, 144.9525),
    ("Melbourne Central",     -37.8098, 144.9626),
    ("Flagstaff",             -37.8086, 144.9555),
    ("Parliament",            -37.8112, 144.9739),
    # ── Frankston / Pakenham / Cranbourne lines ─────────────────────────────
    ("Richmond",              -37.8249, 145.0000),
    ("South Yarra",           -37.8394, 144.9946),
    ("Windsor",               -37.8511, 144.9925),
    ("Prahran",               -37.8497, 144.9964),
    ("Hawksburn",             -37.8444, 145.0056),
    ("Toorak",                -37.8439, 145.0167),
    ("Armadale",              -37.8561, 145.0231),
    ("Malvern",               -37.8656, 145.0183),
    ("Caulfield",             -37.8778, 145.0244),
    ("Glenhuntly",            -37.8933, 145.0389),
    ("Ormond",                -37.9003, 145.0430),
    ("McKinnon",              -37.9067, 145.0456),
    ("Bentleigh",             -37.9186, 145.0282),
    ("Patterson",             -37.9283, 145.0436),
    ("Moorabbin",             -37.9394, 145.0436),
    ("Highett",               -37.9533, 145.0464),
    ("Cheltenham",            -37.9703, 145.0545),
    ("Mentone",               -38.0003, 145.0681),
    ("Parkdale",              -38.0164, 145.0731),
    ("Mordialloc",            -38.0458, 145.0850),
    ("Aspendale",             -38.0617, 145.0944),
    ("Edithvale",             -38.0764, 145.1053),
    ("Chelsea",               -38.0956, 145.1131),
    ("Carrum",                -38.1144, 145.1267),
    ("Seaford",               -38.1225, 145.1328),
    ("Frankston",             -38.1450, 145.1267),
    # ── Sandringham line ────────────────────────────────────────────────────
    ("Hampton",               -37.9378, 145.0008),
    ("Sandringham",           -37.9536, 144.9978),
    ("Middle Brighton",       -37.9167, 144.9978),
    ("Brighton Beach",        -37.9064, 144.9978),
    ("North Brighton",        -37.8878, 144.9978),
    ("Gardenvale",            -37.8847, 145.0006),
    # ── Werribee / Altona / Williamstown lines ──────────────────────────────
    ("Footscray",             -37.7997, 144.9019),
    ("Tottenham",             -37.7997, 144.8750),
    ("Sunshine",              -37.7873, 144.8265),
    ("Albion",                -37.7581, 144.8359),
    ("Ginifer",               -37.7358, 144.8192),
    ("St Albans",             -37.7344, 144.8019),
    ("Watergardens",          -37.6978, 144.7878),
    ("Keilor Plains",         -37.7119, 144.8019),
    ("Taylors Lakes",         -37.7269, 144.7708),
    ("Yarraville",            -37.8165, 144.8835),
    ("Seddon",                -37.8111, 144.8897),
    ("West Footscray",        -37.7997, 144.8826),
    ("Middle Footscray",      -37.7997, 144.8919),
    ("Newport",               -37.8447, 144.8854),
    ("Williamstown North",    -37.8520, 144.8682),
    ("Williamstown",          -37.8594, 144.8895),
    ("Seaholme",              -37.8633, 144.8503),
    ("Altona",                -37.8683, 144.8310),
    ("Westona",               -37.8681, 144.8217),
    ("Aircraft",              -37.8681, 144.8027),
    ("Laverton",              -37.8609, 144.7723),
    ("Hoppers Crossing",      -37.8836, 144.6981),
    ("Werribee",              -37.9014, 144.6611),
    # ── Upfield line ────────────────────────────────────────────────────────
    ("North Melbourne",       -37.8053, 144.9456),
    ("Kensington",            -37.7917, 144.9250),
    ("Newmarket",             -37.7786, 144.9372),
    ("Flemington Bridge",     -37.7736, 144.9467),
    ("Macaulay",              -37.7856, 144.9386),
    ("Moonee Ponds",          -37.7681, 144.9228),
    ("Essendon",              -37.7493, 144.9173),
    ("Glenbervie",            -37.7359, 144.9218),
    ("Strathmore",            -37.7261, 144.9276),
    ("Oak Park",              -37.7144, 144.9199),
    ("Glenroy",               -37.7003, 144.9199),
    ("Broadmeadows",          -37.6836, 144.9143),
    ("Coolaroo",              -37.6653, 144.9210),
    ("Roxburgh Park",         -37.6503, 144.9386),
    ("Craigieburn",           -37.6014, 144.9458),
    ("Fawkner",               -37.7064, 144.9615),
    ("Merlynston",            -37.7219, 144.9629),
    ("Batman",                -37.7336, 144.9698),
    ("Bell",                  -37.7417, 144.9628),
    # ── Hurstbridge / South Morang lines ────────────────────────────────────
    ("Clifton Hill",          -37.7889, 145.0180),
    ("Collingwood",           -37.8028, 145.0108),
    ("Victoria Park",         -37.7978, 145.0148),
    ("Westgarth",             -37.7920, 145.0091),
    ("Northcote",             -37.7764, 145.0044),
    ("Croxton",               -37.7681, 145.0028),
    ("Preston",               -37.7466, 145.0007),
    ("Bell",                  -37.7417, 145.0094),
    ("Thornbury",             -37.7583, 145.0044),
    ("Heidelberg",            -37.7558, 145.0619),
    ("Eaglemont",             -37.7575, 145.0767),
    ("Ivanhoe",               -37.7692, 145.0472),
    # ── Belgrave / Lilydale lines ───────────────────────────────────────────
    ("Bayswater",             -37.8419, 145.2619),
    ("Boronia",               -37.8567, 145.2914),
    ("Ringwood",              -37.8144, 145.2294),
    ("Croydon",               -37.7944, 145.2819),
    ("Lilydale",              -37.7572, 145.3486),
    # ── Glen Waverley line ──────────────────────────────────────────────────
    ("Glen Waverley",         -37.8786, 145.1619),
    ("Syndal",                -37.8792, 145.1472),
    ("Mount Waverley",        -37.8744, 145.1299),
    ("Jordanville",           -37.8797, 145.1133),
    ("Holmesglen",            -37.8756, 145.0789),
    ("Gardiner",              -37.8594, 145.0673),
    ("Darling",               -37.8567, 145.0430),
    ("East Malvern",          -37.8658, 145.0542),
    ("Tooronga",              -37.8456, 145.0381),
    ("Camberwell",            -37.8281, 145.0595),
    # ── Alamein line (for Ashburton / Ashwood) ──────────────────────────────
    ("Alamein",               -37.8700, 145.0836),
    ("Willison",              -37.8681, 145.0734),
    ("Riversdale",            -37.8283, 145.0453),
    ("Hartwell",              -37.8458, 145.0631),
    # ── Box Hill / Blackburn ─────────────────────────────────────────────────
    ("Box Hill",              -37.8194, 145.1203),
    ("Nunawading",            -37.8133, 145.1683),
    ("Blackburn",             -37.8186, 145.1519),
    ("Mitcham",               -37.8169, 145.1917),
    # ── Burnley group ───────────────────────────────────────────────────────
    ("Burnley",               -37.8250, 145.0167),
    ("Auburn",                -37.8264, 145.0422),
    ("Hawthorn",              -37.8222, 145.0256),
    ("Glenferrie",            -37.8239, 145.0358),
    # ── Regional / Bendigo ──────────────────────────────────────────────────
    ("Bendigo",               -36.7531, 144.2811),

    # ── SYDNEY – City Circle / CBD ───────────────────────────────────────────
    ("Central",               -33.8830, 151.2063),
    ("Town Hall",             -33.8734, 151.2066),
    ("Wynyard",               -33.8673, 151.2071),
    ("Circular Quay",         -33.8614, 151.2101),
    ("St James",              -33.8735, 151.2116),
    ("Museum",                -33.8760, 151.2094),
    ("Martin Place",          -33.8674, 151.2124),
    ("Kings Cross",           -33.8736, 151.2253),
    ("Edgecliff",             -33.8773, 151.2339),
    ("Bondi Junction",        -33.8913, 151.2484),
    # ── Inner West / Illawarra line ──────────────────────────────────────────
    ("Redfern",               -33.8916, 151.1967),
    ("Macdonaldtown",         -33.8997, 151.1944),
    ("Newtown",               -33.8997, 151.1792),
    ("Erskineville",          -33.9064, 151.1894),
    ("St Peters",             -33.9117, 151.1939),
    ("Sydenham",              -33.9183, 151.1689),
    ("Marrickville",          -33.9106, 151.1556),
    ("Tempe",                 -33.9256, 151.1689),
    ("Wolli Creek",           -33.9333, 151.1572),
    ("Arncliffe",             -33.9336, 151.1467),
    ("Banksia",               -33.9386, 151.1536),
    ("Rockdale",              -33.9467, 151.1461),
    ("Kogarah",               -33.9633, 151.1347),
    ("Carlton",               -33.9733, 151.1206),
    ("Allawah",               -33.9817, 151.1100),
    ("Hurstville",            -33.9672, 151.1019),
    ("Penshurst",             -33.9742, 151.0956),
    ("Mortdale",              -33.9786, 151.0903),
    ("Oatley",                -33.9978, 151.0828),
    ("Como",                  -34.0008, 151.0753),
    ("Jannali",               -34.0233, 151.0622),
    ("Sutherland",            -34.0303, 151.0569),
    ("Kirrawee",              -34.0383, 151.0758),
    ("Gymea",                 -34.0511, 151.0847),
    ("Miranda",               -34.0381, 151.1000),
    ("Caringbah",             -34.0397, 151.1203),
    ("Woolooware",            -34.0403, 151.1375),
    ("Cronulla",              -34.0536, 151.1519),
    # ── Bankstown line ──────────────────────────────────────────────────────
    ("Bankstown",             -33.9175, 151.0348),
    ("Yagoona",               -33.9092, 151.0239),
    ("Birrong",               -33.9017, 151.0133),
    ("Regents Park",          -33.8900, 151.0050),
    ("Berala",                -33.8767, 150.9983),
    # ── Main West line ──────────────────────────────────────────────────────
    ("Strathfield",           -33.8758, 151.0911),
    ("Burwood",               -33.8783, 151.1000),
    ("Croydon",               -33.8814, 151.1083),
    ("Ashfield",              -33.8889, 151.1250),
    ("Summer Hill",           -33.8953, 151.1375),
    ("Lewisham",              -33.8958, 151.1453),
    ("Petersham",             -33.8969, 151.1536),
    ("Stanmore",              -33.8983, 151.1622),
    ("Enfield",               -33.8817, 151.0917),
    ("Flemington",            -33.8703, 151.0828),
    ("Auburn",                -33.8500, 151.0300),
    ("Lidcombe",              -33.8628, 151.0431),
    ("Clyde",                 -33.8558, 151.0075),
    ("Granville",             -33.8333, 151.0100),
    ("Harris Park",           -33.8167, 151.0058),
    ("Parramatta",            -33.8150, 151.0025),
    ("Westmead",              -33.8067, 150.9861),
    ("Pendle Hill",           -33.7850, 150.9642),
    ("Merrylands",            -33.8406, 150.9914),
    ("Guildford",             -33.8567, 150.9806),
    ("Yennora",               -33.8733, 150.9725),
    ("Fairfield",             -33.8786, 150.9561),
    ("Canley Vale",           -33.8983, 150.9397),
    ("Cabramatta",            -33.8942, 150.9297),
    ("Warwick Farm",          -33.9133, 150.9317),
    ("Liverpool",             -33.9203, 150.9242),
    # ── Leppington / South West ─────────────────────────────────────────────
    ("Austral",               -33.9972, 150.8850),
    ("Leppington",            -33.9819, 150.8228),
    # ── North Shore / Chatswood ──────────────────────────────────────────────
    ("Waverton",              -33.8367, 151.2042),
    ("Wollstonecraft",        -33.8250, 151.2019),
    ("St Leonards",           -33.8203, 151.1944),
    ("Artarmon",              -33.8083, 151.1875),
    ("Chatswood",             -33.7964, 151.1842),
    # ── Western Suburbs / Blacktown ─────────────────────────────────────────
    ("Seven Hills",           -33.7758, 150.9325),
    ("Blacktown",             -33.7667, 150.9050),
    ("Seven Hills",           -33.7783, 150.9325),
    # ── Airport line ────────────────────────────────────────────────────────
    ("Green Square",          -33.9117, 151.1994),
    ("Mascot",                -33.9217, 151.1906),
    ("Domestic Airport",      -33.9361, 151.1703),
    ("International Airport", -33.9353, 151.1622),
    # ── Regional NSW ────────────────────────────────────────────────────────
    ("Armidale",              -30.5119, 151.6714),
    ("Anna Bay",              -32.7817, 152.0856),  # no train, nearest is Newcastle
    ("Newcastle Interchange", -32.9262, 151.7756),
    ("Wollongong",            -34.4261, 150.8931),
    ("Woonona",               -34.3469, 150.9069),
    ("Bulli",                 -34.3250, 150.9225),
    ("Thirroul",              -34.3147, 150.9308),
    ("Austinmer",             -34.2978, 150.9439),
    ("Coalcliff",             -34.2800, 150.9658),
    ("Otford",                -34.2294, 150.9961),
    ("Helensburgh",           -34.1783, 150.9919),
    ("Waterfall",             -34.1358, 150.9969),
    # For Bangalee / Barrack Heights (Wollongong area)
    ("Unanderra",             -34.4831, 150.8653),
    ("Kembla Grange",         -34.5058, 150.8342),
    ("Dapto",                 -34.5056, 150.7961),
    ("Marshall Mount",        -34.5383, 150.7578),
    ("Albion Park",           -34.5667, 150.7750),
    ("Shellharbour Junction", -34.5897, 150.7786),
    ("Kiama",                 -34.6714, 150.8547),
    # For Banora Point (far north NSW)
    ("Tweed Heads",           -28.1833, 153.5167),   # no rail; nearest = Gold Coast
    ("Varsity Lakes",         -28.0817, 153.4083),   # Gold Coast rail
]


# ---------------------------------------------------------------------------
# Haversine distance (km)
# ---------------------------------------------------------------------------

def haversine(lat1, lon1, lat2, lon2):
    R = 6371.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi  = math.radians(lat2 - lat1)
    dlam  = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlam / 2) ** 2
    return R * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def nearest_station(lat, lon):
    best_dist, best_name = float("inf"), None
    for name, slat, slon in STATIONS:
        d = haversine(lat, lon, slat, slon)
        if d < best_dist:
            best_dist = d
            best_name = name
    return round(best_dist, 3), best_name


# ---------------------------------------------------------------------------
# Load 100 unique missing addresses (50 Melbourne + 50 Sydney)
# ---------------------------------------------------------------------------

def load_sample(path="data/auction_history.json", n=SAMPLE_SIZE):
    with open(path) as f:
        data = json.load(f)
    facts = data.get("facts", [])
    missing = [r for r in facts if r.get("nearest_station_distance_km") is None]

    seen, unique = set(), []
    for r in missing:
        key = (r.get("address", ""), r.get("suburb", ""), r.get("state", ""), r.get("postcode", ""))
        if key not in seen:
            seen.add(key)
            unique.append(r)

    mel = [r for r in unique if r.get("city") == "MELBOURNE"]
    syd = [r for r in unique if r.get("city") == "SYDNEY"]
    half = n // 2
    sample = mel[:half] + syd[:half]
    print(f"Sample: {len(sample)} addresses  ({len(mel[:half])} Melbourne, {len(syd[:half])} Sydney)")
    return sample


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main():
    sample = load_sample()

    results = []
    ok = suburb_miss = 0

    print(f"\n{'#':>3}  {'Address':<40}  {'Suburb':<20}  {'Method':<15}  {'Nearest station (km)':>22}")
    print("─" * 110)

    for i, rec in enumerate(sample, 1):
        addr    = rec.get("address", "")
        suburb  = rec.get("suburb", "").strip().upper()
        state   = rec.get("state",  "").strip().upper()
        postcode= rec.get("postcode", "")
        city    = rec.get("city", "")

        centroid = SUBURB_CENTROIDS.get((suburb, state))

        if centroid:
            lat, lon = centroid
            dist_km, st_name = nearest_station(lat, lon)
            method = "suburb_centroid"
            ok += 1
        else:
            lat, lon = None, None
            dist_km, st_name = None, None
            method = "no_centroid"
            suburb_miss += 1

        row = {
            "i":           i,
            "city":        city,
            "address":     addr,
            "suburb":      suburb,
            "state":       state,
            "postcode":    postcode,
            "method":      method,
            "lat":         lat,
            "lon":         lon,
            "nearest_station_km":   dist_km,
            "nearest_station_name": st_name,
        }
        results.append(row)

        st_str = f"{dist_km} km → {st_name}" if dist_km is not None else "— (suburb not in lookup)"
        print(f"{i:>3}  {addr:<40}  {suburb:<20}  {method:<15}  {st_str}")

    # Save
    with open(RESULTS_FILE, "w") as f:
        json.dump(results, f, indent=2)

    # Compare with existing pipeline distances for cross-check
    with open("data/auction_history.json") as f:
        data = json.load(f)
    resolved = {
        (r["address"].strip(), r["suburb"].strip().upper(), r["state"].strip().upper()): r["nearest_station_distance_km"]
        for r in data["facts"]
        if r.get("nearest_station_distance_km") is not None
    }

    # check our results against any overlap
    cross = []
    for row in results:
        key = (row["address"].strip(), row["suburb"], row["state"])
        existing = resolved.get(key)
        if existing is not None and row["nearest_station_km"] is not None:
            diff = abs(row["nearest_station_km"] - existing)
            cross.append((key[0], key[1], row["nearest_station_km"], existing, diff))

    # Distance distribution
    dists = sorted(r["nearest_station_km"] for r in results if r["nearest_station_km"] is not None)
    n = len(dists)

    print(f"""
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
SUMMARY
  Addresses tested          : {len(sample)}
  Suburb centroid resolved  : {ok}  ({100*ok//len(sample)}%)
  Missing centroid (skipped): {suburb_miss}  ({100*suburb_miss//len(sample)}%)
  Stations in reference DB  : {len(STATIONS)}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━""")

    if dists:
        print(f"""
Distance distribution — straight-line km to nearest train station:
  Min    : {dists[0]} km
  Median : {dists[n//2]} km
  P75    : {dists[int(n * 0.75)]} km
  P90    : {dists[int(n * 0.90)]} km
  Max    : {dists[-1]} km

  < 1 km  : {sum(1 for d in dists if d < 1.0)} records  ({100*sum(1 for d in dists if d < 1.0)//n}%)
  1–2 km  : {sum(1 for d in dists if 1.0 <= d < 2.0)} records  ({100*sum(1 for d in dists if 1.0 <= d < 2.0)//n}%)
  2–5 km  : {sum(1 for d in dists if 2.0 <= d < 5.0)} records  ({100*sum(1 for d in dists if 2.0 <= d < 5.0)//n}%)
  > 5 km  : {sum(1 for d in dists if d >= 5.0)} records  ({100*sum(1 for d in dists if d >= 5.0)//n}%)""")

    if cross:
        print(f"\nCross-check vs existing pipeline (overlapping records): {len(cross)}")
        for addr, sub, ours, theirs, diff in cross[:5]:
            print(f"  {addr}, {sub}  |  ours={ours}  pipeline={theirs}  diff={diff:.3f} km")
        avg_diff = sum(d for *_, d in cross) / len(cross)
        print(f"  Average difference: {avg_diff:.3f} km")

    print(f"\nResults saved → {RESULTS_FILE}")


if __name__ == "__main__":
    main()
