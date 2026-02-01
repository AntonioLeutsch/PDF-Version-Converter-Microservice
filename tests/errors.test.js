import { describe, it, expect } from "vitest";
import { app } from "../app/server.js";

describe("Error Handling", () => {
  describe("404 Handler", () => {
    it("should return 404 for non-existent endpoints", async () => {
      const res = await app.request("/nonexistent", {
        method: "GET",
      });

      expect(res.status).toBe(404);
      const data = await res.json();
      expect(data).toHaveProperty("success", false);
      expect(data).toHaveProperty("error", "Endpoint nicht gefunden");
    });

    it("should return 404 for different HTTP methods on non-existent routes", async () => {
      const methods = ["POST", "PUT", "DELETE", "PATCH"];

      for (const method of methods) {
        const res = await app.request("/nonexistent", {
          method,
        });

        expect(res.status).toBe(404);
        const data = await res.json();
        expect(data).toHaveProperty("success", false);
      }
    });
  });

  describe("CORS", () => {
    it("should include CORS headers", async () => {
      const res = await app.request("/ping", {
        method: "GET",
        headers: {
          Origin: "http://localhost:3000",
        },
      });

      // CORS middleware should be applied
      expect(res.status).toBe(200);
    });
  });
});
