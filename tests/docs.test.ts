import request from "supertest";
import { describe, expect, it } from "vitest";
import { app } from "../src/app.js";

// Guards the weak point of swagger-jsdoc: a route with no @openapi comment.
const EXPECTED: [string, string][] = [
  ["post", "/auth/register"],
  ["post", "/auth/login"],
  ["post", "/auth/refresh"],
  ["post", "/auth/logout"],
  ["get", "/users/me"],
  ["get", "/admin/users"],
  ["get", "/admin/roles"],
  ["post", "/admin/users/{userId}/roles"],
  ["delete", "/admin/users/{userId}/roles/{roleName}"],
  ["get", "/documents"],
  ["post", "/documents"],
  ["get", "/documents/{id}"],
  ["patch", "/documents/{id}"],
  ["delete", "/documents/{id}"],
  ["get", "/documents/{id}/processing-status"],
  ["post", "/documents/{id}/restore"],
  ["get", "/conversations"],
  ["post", "/conversations"],
  ["get", "/conversations/{id}/messages"],
  ["post", "/conversations/{id}/messages"],
  ["post", "/webhooks/example"],
];

describe("API documentation", () => {
  it("serves the OpenAPI spec with each route documented", async () => {
    const res = await request(app).get("/api-docs.json");
    expect(res.status).toBe(200);
    expect(res.body.openapi).toMatch(/^3\./);
    const missing = EXPECTED.filter(([method, path]) => !res.body.paths?.[path]?.[method]);
    expect(missing).toEqual([]);
  });

  it("serves the Swagger UI page", async () => {
    const res = await request(app).get("/api-docs/").redirects(1);
    expect(res.status).toBe(200);
    expect(res.text).toContain("swagger-ui");
  });
});
