import { describe, it, expect } from "vitest";
import { app } from "../app/server.js";

describe("Health Check Endpoints", () => {
  describe("GET /ping", () => {
    it("should return 'pong'", async () => {
      const res = await app.request("/ping");
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).toBe("pong");
    });
  });

  describe("GET /health", () => {
    it("should return health status with service info", async () => {
      const res = await app.request("/health");
      expect(res.status).toBe(200);

      const data = await res.json();
      expect(data).toHaveProperty("status", "ok");
      expect(data).toHaveProperty("service", "pdf-version-converter");
      expect(data).toHaveProperty("timestamp");
      expect(data).toHaveProperty("uptime");
      expect(data).toHaveProperty("memory");
      expect(data).toHaveProperty("version", "1.0.0");
      expect(typeof data.uptime).toBe("number");
      expect(typeof data.memory.rss).toBe("number");
    });

    it("should have valid ISO timestamp", async () => {
      const res = await app.request("/health");
      const data = await res.json();
      const timestamp = new Date(data.timestamp);
      expect(timestamp.getTime()).not.toBeNaN();
    });
  });
});
