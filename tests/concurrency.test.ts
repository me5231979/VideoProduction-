import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseConcurrency } from "../src/concurrency.js";

describe("parseConcurrency", () => {
  it("defaults to 1", () => {
    assert.equal(parseConcurrency(undefined), 1);
    assert.equal(parseConcurrency(""), 1);
  });

  it("accepts positive integers", () => {
    assert.equal(parseConcurrency("3"), 3);
    assert.equal(parseConcurrency(2), 2);
  });

  it("rejects values that used to start zero workers", () => {
    assert.throws(() => parseConcurrency("nope"), /Invalid --concurrency/);
    assert.throws(() => parseConcurrency("1.5"), /Invalid --concurrency/);
    assert.throws(() => parseConcurrency("0"), /Invalid --concurrency/);
    assert.throws(() => parseConcurrency("-2"), /Invalid --concurrency/);
    assert.throws(() => parseConcurrency(Number.NaN), /Invalid --concurrency/);
  });
});
