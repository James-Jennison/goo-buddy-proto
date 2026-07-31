import assert from "node:assert/strict";
import test from "node:test";
import { SimulatedCentauriDriver } from "../server/simulator.js";

test("simulator produces a deterministic, normalized CC1 snapshot", async () => {
  const driver = new SimulatedCentauriDriver();
  const first = await driver.snapshot();
  const second = await driver.snapshot();

  assert.deepEqual(first, second);
  assert.equal(first.driverId, "simulated.centauri-v1");
  assert.equal(first.model, "Centauri Carbon");
  assert.ok(first.capabilities.includes("multi_material"));
  assert.equal(first.multiMaterial?.system, "canvas");
  assert.equal(first.multiMaterial?.slots.length, 4);
});

test("read-only driver has no mutation surface", () => {
  const driver = new SimulatedCentauriDriver();
  assert.deepEqual(Object.getOwnPropertyNames(Object.getPrototypeOf(driver)).sort(), ["constructor", "snapshot"]);
});

