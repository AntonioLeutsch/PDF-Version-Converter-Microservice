import { describe, it, expect, beforeEach, vi } from "vitest";
import { app } from "../app/server.js";

describe("Authentication", () => {
  const validToken = "test-token-123";
  const invalidToken = "invalid-token";

  beforeEach(() => {
    // Set valid token for tests
    process.env.VALID_TOKENS = validToken;
  });

  describe("Protected Endpoints", () => {
    it("should return 401 when no Authorization header is provided", async () => {
      const res = await app.request("/status", {
        method: "GET",
      });

      expect(res.status).toBe(401);
      const data = await res.json();
      expect(data).toHaveProperty("success", false);
      expect(data).toHaveProperty("error", "Bearer Token fehlt");
    });

    it("should return 401 when Authorization header doesn't start with 'Bearer '", async () => {
      const res = await app.request("/status", {
        method: "GET",
        headers: {
          Authorization: "InvalidFormat token",
        },
      });

      expect(res.status).toBe(401);
      const data = await res.json();
      expect(data).toHaveProperty("success", false);
      expect(data).toHaveProperty("error", "Bearer Token fehlt");
    });

    it("should return 403 when invalid token is provided", async () => {
      const res = await app.request("/status", {
        method: "GET",
        headers: {
          Authorization: `Bearer ${invalidToken}`,
        },
      });

      expect(res.status).toBe(403);
      const data = await res.json();
      expect(data).toHaveProperty("success", false);
      expect(data).toHaveProperty("error", "Ungültiger Token");
    });

    it("should allow access with valid token", async () => {
      // Mock execAsync to avoid requiring Ghostscript in tests
      vi.spyOn(process, "env", "get").mockReturnValue({
        ...process.env,
        VALID_TOKENS: validToken,
      });

      const res = await app.request("/status", {
        method: "GET",
        headers: {
          Authorization: `Bearer ${validToken}`,
        },
      });

      // Status might be 200 (if gs is available) or 500 (if not)
      // But auth should pass, so it shouldn't be 401 or 403
      expect([200, 500]).toContain(res.status);
      expect(res.status).not.toBe(401);
      expect(res.status).not.toBe(403);
    });
  });

  describe("Multiple Valid Tokens", () => {
    it("should accept any token from comma-separated list", async () => {
      process.env.VALID_TOKENS = "token1,token2,token3";

      const res1 = await app.request("/status", {
        method: "GET",
        headers: {
          Authorization: "Bearer token1",
        },
      });

      const res2 = await app.request("/status", {
        method: "GET",
        headers: {
          Authorization: "Bearer token2",
        },
      });

      const res3 = await app.request("/status", {
        method: "GET",
        headers: {
          Authorization: "Bearer token3",
        },
      });

      // All should pass auth (status not 401/403)
      expect([200, 500]).toContain(res1.status);
      expect([200, 500]).toContain(res2.status);
      expect([200, 500]).toContain(res3.status);
    });
  });
});
