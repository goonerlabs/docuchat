import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { NotFoundError, ValidationError } from "../../src/lib/errors.js";
import { errorHandler, notFoundHandler } from "../../src/middleware/error-handler.js";

// A small app with routes that throw, to test the error handler alone.
const app = express();
app.use(express.json());
app.get("/operational", () => {
  throw new NotFoundError("Document not found");
});
app.get("/validation", () => {
  throw new ValidationError("Request validation failed", [{ field: "email", message: "Invalid" }]);
});
app.get("/bug", () => {
  const user: { name?: { first: string } } = {};
  return user.name!.first; // a TypeError: a programming error
});
app.post("/json", (_req, res) => {
  res.json({ ok: true });
});
app.get("/items/:id", (_req, res) => {
  res.json({ ok: true });
});
app.get("/upstream", () => {
  // An error of our own HTTP client: a 404 of ANOTHER server is not a fault of our client.
  throw Object.assign(new Error("Request failed with status code 404"), { status: 404 });
});
app.use(notFoundHandler);
app.use(errorHandler);

describe("errorHandler", () => {
  it("an operational error keeps its status, code and message", async () => {
    const res = await request(app).get("/operational");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ success: false, error: { code: "NOT_FOUND", message: "Document not found" } });
  });

  it("a validation error has the details", async () => {
    const res = await request(app).get("/validation");
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual([{ field: "email", message: "Invalid" }]);
  });

  it("a programming error gives a generic 500 with no stack and no message", async () => {
    const res = await request(app).get("/bug");
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ success: false, error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred" } });
    expect(JSON.stringify(res.body)).not.toContain("TypeError");
  });

  it("bad JSON is a 400, not a 500", async () => {
    const res = await request(app).post("/json").set("Content-Type", "application/json").send("{bad");
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_JSON");
  });

  it("a bad '%' in the URL is a 400, an unknown Content-Encoding is a 415", async () => {
    const url = await request(app).get("/items/%E0%A4%A");
    expect(url.status).toBe(400);
    expect(url.body.error).toEqual({ code: "BAD_REQUEST", message: "Bad Request" });

    const encoding = await request(app).post("/json").set("Content-Encoding", "unknown").set("Content-Type", "application/json").send("{}");
    expect(encoding.status).toBe(415);
    expect(encoding.body.error.code).toBe("UNSUPPORTED_MEDIA_TYPE");
  });

  it("the 404 of another server stays a 500 for our client", async () => {
    expect((await request(app).get("/upstream")).status).toBe(500);
  });

  it("an unknown route is a JSON 404", async () => {
    const res = await request(app).get("/nothing");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });
});
