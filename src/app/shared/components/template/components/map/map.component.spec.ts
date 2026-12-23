import { ComponentFixture, TestBed, waitForAsync } from "@angular/core/testing";
import { IonicModule } from "@ionic/angular";

import { DynamicDataService } from "src/app/shared/services/dynamic-data/dynamic-data.service";
import { MapComponent } from "./map.component";

describe("MapComponent", () => {
  let component: MapComponent;
  let fixture: ComponentFixture<MapComponent>;
  let dataService: {
    snapshot: jasmine.Spy;
    remove: jasmine.Spy;
    bulkUpsert: jasmine.Spy;
  };

  beforeEach(waitForAsync(() => {
    dataService = {
      snapshot: jasmine.createSpy("snapshot").and.resolveTo([]),
      remove: jasmine.createSpy("remove").and.resolveTo(),
      bulkUpsert: jasmine.createSpy("bulkUpsert").and.resolveTo(),
    };
    TestBed.configureTestingModule({
      declarations: [MapComponent],
      imports: [IonicModule.forRoot()],
      providers: [{ provide: DynamicDataService, useValue: dataService }],
    }).compileComponents();

    fixture = TestBed.createComponent(MapComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput("row", {
      _nested_name: "map_test",
      name: "map_test",
      type: "map",
      parameter_list: {},
    } as any);
    fixture.detectChanges();
  }));

  it("should create", () => {
    expect(component).toBeTruthy();
  });

  it("saves each drawn polygon with its area and save_values columns", async () => {
    fixture.componentRef.setInput("row", {
      _nested_name: "map_test",
      name: "map_test",
      type: "map",
      parameter_list: {
        data_list: "plots",
        geometry_field_name: "trace",
        area_field_name: "superficie",
        area_unit: "ha",
        save_values: "year=2026",
      },
    } as any);
    fixture.detectChanges();

    // a box of about a hectare, as TerraDraw holds it
    const geometry = {
      type: "Polygon",
      coordinates: [
        [
          [-5.33, 12.3],
          [-5.329, 12.3],
          [-5.329, 12.301],
          [-5.33, 12.301],
          [-5.33, 12.3],
        ],
      ],
    };
    component["terraDraw"] = {
      getSnapshot: () => [
        { id: "feature-1", type: "Feature", geometry, properties: { mode: "polygon" } },
      ],
      // called by ngOnDestroy when the fixture is torn down
      stop: () => {},
    } as any;

    await component.save();

    expect(dataService.bulkUpsert).toHaveBeenCalled();
    const [flowType, flowName, rows] = dataService.bulkUpsert.calls.mostRecent().args;
    expect(flowType).toBe("data_list");
    expect(flowName).toBe("plots");
    expect(rows.length).toBe(1);
    expect(rows[0].id).toBe("feature-1");
    expect(rows[0].trace).toEqual(geometry);
    expect(rows[0].year).toBe(2026);
    expect(rows[0].superficie).toBeCloseTo(1.21, 1);
  });

  it("stores no area column when area_field_name is not set", async () => {
    component["terraDraw"] = {
      getSnapshot: () => [
        {
          id: "feature-1",
          type: "Feature",
          geometry: { type: "Polygon", coordinates: [[[0, 0]]] },
          properties: {},
        },
      ],
      stop: () => {},
    } as any;
    fixture.componentRef.setInput("row", {
      _nested_name: "map_test",
      name: "map_test",
      type: "map",
      parameter_list: { data_list: "plots" },
    } as any);
    fixture.detectChanges();

    await component.save();

    const [, , rows] = dataService.bulkUpsert.calls.mostRecent().args;
    expect(Object.keys(rows[0])).toEqual(["id", "geometry", "properties"]);
  });
});
