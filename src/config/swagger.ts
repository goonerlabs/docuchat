import path from "node:path";
import { fileURLToPath } from "node:url";
import swaggerJsdoc from "swagger-jsdoc";

// The documentation comes FROM the code: swagger-jsdoc reads the @openapi comments above each
// route. A doc in a wiki gets old the day a route changes; a comment next to the route is
// changed in the same pull request.
//
// The known weak point: the Zod schemas and these comments describe the same data twice.
// A change in one and not the other makes the docs wrong. tests/docs.test.ts checks that each
// route in Express has a documented path. The full repair (later): zod-to-openapi.
const routesDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "routes");

export const swaggerSpec = swaggerJsdoc({
  definition: {
    openapi: "3.0.3",
    info: {
      title: "DocuChat API",
      version: "1.0.0",
      description: "AI-powered document Q&A. Every response uses the envelope { success, data, meta? } or { success, error }.",
    },
    servers: [{ url: "/api/v1", description: "Version 1" }],
    components: {
      securitySchemes: { bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" } },
      schemas: {
        Error: {
          type: "object",
          properties: {
            success: { type: "boolean", example: false },
            error: {
              type: "object",
              properties: {
                code: { type: "string", example: "VALIDATION_ERROR" },
                message: { type: "string" },
                details: {
                  type: "array",
                  items: { type: "object", properties: { field: { type: "string" }, message: { type: "string" } } },
                },
              },
            },
          },
        },
        User: {
          type: "object",
          properties: {
            id: { type: "string" },
            name: { type: "string" },
            email: { type: "string" },
            tier: { type: "string", enum: ["free", "pro", "enterprise"] },
            roles: { type: "array", items: { type: "string" } },
          },
        },
        UserEnvelope: {
          type: "object",
          properties: { success: { type: "boolean", example: true }, data: { $ref: "#/components/schemas/User" } },
        },
        RefreshTokenBody: {
          type: "object",
          required: ["refreshToken"],
          properties: { refreshToken: { type: "string" } },
        },
      },
      responses: {
        ValidationError: { description: "Validation error (400)", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
        Unauthorized: { description: "No token, or a bad or expired token (401)", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
        Forbidden: { description: "No permission (403)", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
        TooManyRequests: {
          description: "Rate limit (429). Wait for the seconds in the Retry-After header.",
          headers: { "Retry-After": { schema: { type: "integer" }, description: "Seconds to wait" } },
          content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
        },
        NotFound: { description: "Not found, or not yours (404)", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
      },
    },
    security: [{ bearerAuth: [] }],
  },
  // .ts in development and tests, .js after the build.
  apis: [path.join(routesDir, "*.ts"), path.join(routesDir, "*.js")],
});
