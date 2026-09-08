import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "fs";
import path from "path";
import { app } from "../app/server.js";
import { minimalPdf, pdfBlob } from "./helpers/pdf.js";
import {
  sanitizeFilename,
  validateMimeType,
  validatePdfContent,
  validateFileSize,
  validateTargetVersion,
  isPathInside,
} from "../app/validation.js";

const validToken = "test-token-123";

const post = (formData) =>
  app.request("/convert", {
    method: "POST",
    headers: { Authorization: `Bearer ${validToken}` },
    body: formData,
  });

const upload = (blob, filename = "test.pdf", version) => {
  const formData = new FormData();
  formData.append("pdf", blob, filename);
  if (version !== undefined) {
    formData.append("version", version);
  }
  return post(formData);
};

beforeEach(() => {
  process.env.VALID_TOKENS = validToken;
  process.env.NODE_ENV = "test";
});

describe("sanitizeFilename", () => {
  it("strips path traversal segments", () => {
    expect(sanitizeFilename("../../etc/passwd")).toBe("passwd.pdf");
    expect(sanitizeFilename("../../../root/.ssh/authorized_keys")).toBe(
      "authorized_keys.pdf"
    );
    expect(sanitizeFilename("..\\..\\windows\\system32\\evil.pdf")).toBe(
      "evil.pdf"
    );
  });

  it("never produces a name that starts with a dash", () => {
    expect(sanitizeFilename("-sOutputFile=/tmp/pwn.pdf").startsWith("-")).toBe(
      false
    );
    expect(sanitizeFilename("--version").startsWith("-")).toBe(false);
  });

  it("removes control characters and quotes used for header injection", () => {
    const injected = 'a"\r\nSet-Cookie: x=1.pdf';
    const result = sanitizeFilename(injected);
    expect(result).not.toMatch(/["\r\n]/);
    expect(result.endsWith(".pdf")).toBe(true);
  });

  it("falls back to a default name when nothing survives", () => {
    expect(sanitizeFilename("")).toBe("document.pdf");
    expect(sanitizeFilename("...")).toBe("document.pdf");
    expect(sanitizeFilename(undefined)).toBe("document.pdf");
  });

  it("caps the length", () => {
    expect(sanitizeFilename("a".repeat(500)).length).toBeLessThanOrEqual(104);
  });
});

describe("validateMimeType", () => {
  it("accepts PDF MIME types", () => {
    expect(validateMimeType("application/pdf").valid).toBe(true);
    expect(validateMimeType("application/pdf; charset=binary").valid).toBe(
      true
    );
  });

  it("rejects everything else", () => {
    for (const type of [
      "text/html",
      "application/x-httpd-php",
      "image/png",
      "application/octet-stream",
      "",
      undefined,
    ]) {
      expect(validateMimeType(type).valid).toBe(false);
    }
  });
});

describe("validatePdfContent", () => {
  it("accepts a structurally valid PDF", () => {
    const result = validatePdfContent(Buffer.from(minimalPdf("1.7")));
    expect(result.valid).toBe(true);
    expect(result.version).toBe("1.7");
  });

  it("rejects content that only looks like a PDF by name", () => {
    expect(
      validatePdfContent(Buffer.from("<?php system($_GET[0]); ?>")).valid
    ).toBe(false);
  });

  it("rejects polyglot files where the PDF header is not at offset 0", () => {
    const polyglot = Buffer.concat([
      Buffer.from("GIF89a"),
      Buffer.from(minimalPdf()),
    ]);
    expect(validatePdfContent(polyglot).valid).toBe(false);
  });

  it("rejects a truncated PDF without trailer", () => {
    expect(validatePdfContent(Buffer.from("%PDF-1.4\nbroken")).valid).toBe(
      false
    );
  });

  it("rejects empty input", () => {
    expect(validatePdfContent(Buffer.alloc(0)).valid).toBe(false);
    expect(validatePdfContent(null).valid).toBe(false);
  });
});

describe("validateFileSize", () => {
  const original = process.env.MAX_FILE_SIZE_MB;
  afterEach(() => {
    if (original === undefined) {
      delete process.env.MAX_FILE_SIZE_MB;
    } else {
      process.env.MAX_FILE_SIZE_MB = original;
    }
  });

  it("rejects empty files", () => {
    expect(validateFileSize(0).valid).toBe(false);
    expect(validateFileSize(0).status).toBe(400);
  });

  it("honours MAX_FILE_SIZE_MB", () => {
    process.env.MAX_FILE_SIZE_MB = "1";
    expect(validateFileSize(1024 * 1024).valid).toBe(true);
    expect(validateFileSize(1024 * 1024 + 1).valid).toBe(false);
  });
});

describe("validateTargetVersion", () => {
  it("accepts whitelisted versions only", () => {
    expect(validateTargetVersion("1.4").valid).toBe(true);
    expect(validateTargetVersion("2.5").valid).toBe(false);
  });

  it("rejects injection attempts and non-string values", () => {
    expect(validateTargetVersion("1.4 -sOutputFile=/tmp/pwn").valid).toBe(
      false
    );
    expect(validateTargetVersion("1.4; touch /tmp/pwn").valid).toBe(false);
    expect(validateTargetVersion("1.4\n-dNOSAFER").valid).toBe(false);
    expect(validateTargetVersion(new Blob(["x"])).valid).toBe(false);
    expect(validateTargetVersion(undefined).valid).toBe(false);
  });
});

describe("isPathInside", () => {
  it("detects escapes from the base directory", () => {
    expect(isPathInside("uploads", "uploads/a.pdf")).toBe(true);
    expect(isPathInside("uploads", "uploads/../converted/a.pdf")).toBe(false);
    expect(isPathInside("uploads", "/etc/passwd")).toBe(false);
  });
});

describe("POST /convert upload validation", () => {
  it("rejects a PHP webshell named .pdf", async () => {
    const blob = new Blob(["<?php system($_GET['c']); ?>"], {
      type: "application/pdf",
    });
    const res = await upload(blob, "shell.pdf");

    expect(res.status).toBe(415);
    const data = await res.json();
    expect(data.success).toBe(false);
    expect(data.error).toMatch(/kein PDF/i);
  });

  it("rejects a valid PDF sent with a non-PDF MIME type", async () => {
    const blob = pdfBlob("1.4", "text/html");
    const res = await upload(blob, "test.pdf");

    expect(res.status).toBe(415);
    expect((await res.json()).error).toMatch(/MIME-Typ/i);
  });

  it("rejects an empty upload", async () => {
    const blob = new Blob([], { type: "application/pdf" });
    const res = await upload(blob, "empty.pdf");

    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/leer/i);
  });

  it("rejects files above the size limit", async () => {
    process.env.MAX_FILE_SIZE_MB = "1";
    try {
      const oversized = new Blob(
        [minimalPdf(), new Uint8Array(1024 * 1024 + 10)],
        { type: "application/pdf" }
      );
      const res = await upload(oversized, "big.pdf");

      expect(res.status).toBe(413);
    } finally {
      delete process.env.MAX_FILE_SIZE_MB;
    }
  });

  it("does not write outside the upload directory for traversal filenames", async () => {
    const before = fs.existsSync("converted")
      ? fs.readdirSync("converted")
      : [];

    await upload(pdfBlob(), "../../../../tmp/pwned.pdf");

    expect(fs.existsSync(path.join("/tmp", "pwned.pdf"))).toBe(false);
    const after = fs.existsSync("converted") ? fs.readdirSync("converted") : [];
    expect(after.filter((f) => f.includes(".."))).toHaveLength(0);
    expect(after.length).toBeLessThanOrEqual(before.length + 1);
  });

  it("does not accept extra Ghostscript arguments via the version field", async () => {
    for (const version of [
      "1.4 -dNOSAFER",
      "1.4 -sOutputFile=/tmp/pwn.pdf",
      "1.4; touch /tmp/pwn",
      "-dNOSAFER",
    ]) {
      const res = await upload(pdfBlob(), "test.pdf", version);
      expect(res.status).toBe(400);
      expect((await res.json()).error).toContain("Ungültige PDF-Version");
    }

    expect(fs.existsSync("/tmp/pwn")).toBe(false);
    expect(fs.existsSync("/tmp/pwn.pdf")).toBe(false);
  });

  it("accepts a structurally valid PDF (no validation error)", async () => {
    const res = await upload(pdfBlob(), "test.pdf");

    // 200 mit Ghostscript, 500 ohne - aber nie ein Validierungsfehler.
    expect([400, 413, 415]).not.toContain(res.status);
  });
});
