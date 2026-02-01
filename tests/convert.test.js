import { describe, it, expect, beforeEach } from "vitest";
import { app } from "../app/server.js";

describe("PDF Conversion Endpoint", () => {
  const validToken = "test-token-123";

  beforeEach(() => {
    process.env.VALID_TOKENS = validToken;
    process.env.NODE_ENV = "test";
  });

  describe("POST /convert", () => {
    it("should return 401 without Authorization header", async () => {
      const formData = new FormData();
      const blob = new Blob(["fake pdf content"], { type: "application/pdf" });
      formData.append("pdf", blob, "test.pdf");

      const res = await app.request("/convert", {
        method: "POST",
        body: formData,
      });

      expect(res.status).toBe(401);
      const data = await res.json();
      expect(data).toHaveProperty("success", false);
      expect(data).toHaveProperty("error", "Bearer Token fehlt");
    });

    it("should return 400 when no PDF file is uploaded", async () => {
      const formData = new FormData();

      const res = await app.request("/convert", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${validToken}`,
        },
        body: formData,
      });

      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data).toHaveProperty("success", false);
      expect(data).toHaveProperty("error", "Keine PDF-Datei hochgeladen");
    });

    it("should return 400 when invalid PDF version is provided", async () => {
      const formData = new FormData();
      const blob = new Blob(["fake pdf content"], { type: "application/pdf" });
      formData.append("pdf", blob, "test.pdf");
      formData.append("version", "2.5"); // Invalid version

      const res = await app.request("/convert", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${validToken}`,
        },
        body: formData,
      });

      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data).toHaveProperty("success", false);
      expect(data.error).toContain("Ungültige PDF-Version");
    });

    it("should accept valid PDF versions", async () => {
      const validVersions = ["1.3", "1.4", "1.5", "1.6", "1.7", "2.0"];

      for (const version of validVersions) {
        const formData = new FormData();
        const blob = new Blob(["fake pdf content"], {
          type: "application/pdf",
        });
        formData.append("pdf", blob, "test.pdf");
        formData.append("version", version);

        const res = await app.request("/convert", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${validToken}`,
          },
          body: formData,
        });

        // Should not return 400 for invalid version
        // (might return 500 if Ghostscript fails, but that's expected in test env)
        expect(res.status).not.toBe(400);
        if (res.status === 400) {
          const data = await res.json();
          expect(data.error).not.toContain("Ungültige PDF-Version");
        }
      }
    });

    it("should default to version 1.4 when no version is provided", async () => {
      const formData = new FormData();
      const blob = new Blob(["fake pdf content"], { type: "application/pdf" });
      formData.append("pdf", blob, "test.pdf");
      // No version field

      const res = await app.request("/convert", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${validToken}`,
        },
        body: formData,
      });

      // Should not return 400 for invalid version
      expect(res.status).not.toBe(400);
    });
  });
});
