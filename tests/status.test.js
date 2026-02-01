import { describe, it, expect, beforeEach } from "vitest";
import { app } from "../app/server.js";

describe("Status and Metrics Endpoints", () => {
  const validToken = "test-token-123";

  beforeEach(() => {
    process.env.VALID_TOKENS = validToken;
  });

  describe("GET /status", () => {
    it("should require authentication", async () => {
      const res = await app.request("/status", {
        method: "GET",
      });

      expect(res.status).toBe(401);
    });

    it("should return status information with valid token", async () => {
      const res = await app.request("/status", {
        method: "GET",
        headers: {
          Authorization: `Bearer ${validToken}`,
        },
      });

      // Status might be 200 (gs available) or 500 (gs not available)
      expect([200, 500]).toContain(res.status);

      const data = await res.json();

      if (res.status === 200) {
        expect(data).toHaveProperty("status", "ok");
        expect(data).toHaveProperty("service", "pdf-version-converter");
        expect(data).toHaveProperty("timestamp");
        expect(data).toHaveProperty("uptime");
        expect(data).toHaveProperty("memory");
        expect(data).toHaveProperty("ghostscript");
        expect(data.ghostscript).toHaveProperty("available", true);
        expect(data.ghostscript).toHaveProperty("version");
        expect(data).toHaveProperty("disk");
        expect(data.disk).toHaveProperty("uploadsDir");
        expect(data.disk).toHaveProperty("convertedDir");
        expect(data).toHaveProperty("environment");
      } else {
        // Ghostscript not available
        expect(data).toHaveProperty("status", "error");
        expect(data).toHaveProperty("ghostscript");
        expect(data.ghostscript).toHaveProperty("available", false);
      }
    });
  });

  describe("GET /metrics", () => {
    it("should require authentication", async () => {
      const res = await app.request("/metrics", {
        method: "GET",
      });

      expect(res.status).toBe(401);
    });

    it("should return metrics with valid token", async () => {
      const res = await app.request("/metrics", {
        method: "GET",
        headers: {
          Authorization: `Bearer ${validToken}`,
        },
      });

      expect(res.status).toBe(200);
      const data = await res.json();

      expect(data).toHaveProperty("timestamp");
      expect(data).toHaveProperty("uptime");
      expect(data).toHaveProperty("system");
      expect(data.system).toHaveProperty("platform");
      expect(data.system).toHaveProperty("arch");
      expect(data.system).toHaveProperty("cpus");
      expect(data.system).toHaveProperty("totalMemory");
      expect(data.system).toHaveProperty("freeMemory");
      expect(data.system).toHaveProperty("loadAverage");
      expect(data).toHaveProperty("process");
      expect(data.process).toHaveProperty("memory");
      expect(data.process).toHaveProperty("cpu");
      expect(data.process).toHaveProperty("pid");
      expect(data.process).toHaveProperty("nodeVersion");
      expect(data).toHaveProperty("directories");
      expect(data.directories).toHaveProperty("uploads");
      expect(data.directories).toHaveProperty("converted");
    });
  });
});
