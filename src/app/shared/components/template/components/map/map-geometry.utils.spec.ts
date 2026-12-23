import { polygonArea, toMapPolygon } from "./map-geometry.utils";

describe("map geometry utils", () => {
  const square: [number, number][] = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
    [0, 0],
  ];

  it("keeps a GeoJSON polygon", () => {
    const polygon = { type: "Polygon", coordinates: [square] };
    expect(toMapPolygon(polygon)).toEqual({ type: "Polygon", coordinates: [square] });
  });

  it("parses a JSON string of a GeoJSON polygon", () => {
    const value = JSON.stringify({ type: "Polygon", coordinates: [square] });
    expect(toMapPolygon(value)).toEqual({ type: "Polygon", coordinates: [square] });
  });

  it("reads a bare ring string, dropping altitude and closing the ring", () => {
    const value = "[[0,0,350.1],[1,0,351.2],[1,1,352.3]]";
    expect(toMapPolygon(value)).toEqual({
      type: "Polygon",
      coordinates: [
        [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 0],
        ],
      ],
    });
  });

  it("rounds coordinates to 9 decimal places", () => {
    const result = toMapPolygon([
      [0.1234567891234, 0],
      [1, 0],
      [1, 1],
    ]);
    expect(result.coordinates[0][0][0]).toBe(0.123456789);
  });

  it("removes consecutive duplicate points", () => {
    const result = toMapPolygon([
      [0, 0],
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 0],
    ]);
    expect(result.coordinates[0].length).toBe(4);
  });

  it("returns null for values that are not polygons", () => {
    expect(toMapPolygon("not json")).toBeNull();
    expect(toMapPolygon(undefined)).toBeNull();
    expect(toMapPolygon({ type: "Point", coordinates: [0, 0] })).toBeNull();
    expect(
      toMapPolygon([
        [0, 0],
        [1, 1],
      ])
    ).toBeNull();
  });
});

describe("polygon area", () => {
  // a box of about 109m x 111m at the latitude of the cef_m plots, i.e. a little over a hectare
  const plot: [number, number][] = [
    [-5.33, 12.3],
    [-5.329, 12.3],
    [-5.329, 12.301],
    [-5.33, 12.301],
    [-5.33, 12.3],
  ];
  const polygon = { type: "Polygon", coordinates: [plot] };

  it("measures in whole square metres by default", () => {
    const area = polygonArea(polygon);
    expect(area).toBeGreaterThan(12000);
    expect(area).toBeLessThan(12200);
    expect(area % 1).toBe(0);
  });

  it("converts to hectares, to 2 decimal places", () => {
    const area = polygonArea(polygon, "ha");
    expect(area).toBeCloseTo(1.21, 1);
    expect(area).toBe(Math.round(area * 100) / 100);
  });

  it("measures a recorded trace string, ignoring altitude", () => {
    const value = JSON.stringify(plot.map(([lon, lat]) => [lon, lat, 380.5]));
    expect(polygonArea(value, "ha")).toBeCloseTo(1.21, 1);
  });

  it("returns null for values that are not polygons", () => {
    expect(polygonArea("not json")).toBeNull();
    expect(polygonArea(undefined)).toBeNull();
    expect(polygonArea({ type: "Point", coordinates: [0, 0] })).toBeNull();
  });
});
