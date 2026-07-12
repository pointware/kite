import { describe, expect, it } from "vitest";
import { parseCsv, validateRecord } from "./records.js";

const schema = {
  type: "object",
  additionalProperties: false,
  required: ["name", "price", "active"],
  properties: {
    name: { type: "string" },
    price: { type: "number" },
    active: { type: "boolean" }
  }
};

describe("record validation", () => {
  it("coerces CSV fields according to JSON Schema", () => {
    expect(parseCsv("name,price,active\n키보드,12000,true\n", schema)).toEqual([
      { name: "키보드", price: 12000, active: true }
    ]);
  });

  it("rejects values outside the schema", () => {
    expect(() => validateRecord(schema, { name: "키보드", price: "12000", active: true })).toThrowError(/스키마/);
  });

  it("rejects missing, blank, and duplicate CSV headers", () => {
    expect(() => parseCsv("", schema)).toThrowError(/헤더/);
    expect(() => parseCsv("name,,active\n키보드,12000,true\n", schema)).toThrowError(/헤더/);
    expect(() => parseCsv("name,name,active\n키보드,12000,true\n", schema)).toThrowError(/중복/);
  });

  it("rejects ambiguous boolean values instead of coercing them to false", () => {
    expect(() => parseCsv("name,price,active\n키보드,12000,yes\n", schema)).toThrowError(/boolean/);
  });
});
