import "dotenv/config";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { prettyJSON } from "hono/pretty-json";
import { execFile } from "child_process";
import { promisify } from "util";
import crypto from "crypto";
import fs from "fs/promises";
import fsSync from "fs";
import path from "path";
import os from "os";
import * as Sentry from "@sentry/node";
import { ProfilingIntegration } from "@sentry/profiling-node";
import {
  getMaxFileSize,
  isPathInside,
  sanitizeFilename,
  validateFileSize,
  validateMimeType,
  validatePdfContent,
  validateTargetVersion,
} from "./validation.js";

// Ausschliesslich execFile: es wird keine Shell gestartet, Argumente werden als
// Array uebergeben und koennen daher nicht als zusaetzliche Shell-Befehle
// interpretiert werden.
const execFileAsync = promisify(execFile);

// Zeit- und Ausgabelimits fuer den Ghostscript-Aufruf (DoS-Schutz).
const GS_TIMEOUT_MS = parseInt(process.env.GS_TIMEOUT_MS || "30000", 10);
const GS_MAX_BUFFER = 1024 * 1024;

// Sentry initialisieren (skip in test environment or if no DSN)
if (
  process.env.NODE_ENV !== "test" &&
  process.env.SENTRY_DSN &&
  process.env.SENTRY_DSN !== ""
) {
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.NODE_ENV || "production",
    integrations: [new ProfilingIntegration()],
    tracesSampleRate: 1.0,
    profilesSampleRate: 1.0,
  });
}

const app = new Hono();

// Middleware
app.use("*", logger());
app.use("*", prettyJSON());
app.use("*", cors());

// Directories erstellen (absolut aufgeloest, damit Pfadpruefungen eine stabile
// Basis haben)
const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || "uploads");
const CONVERTED_DIR = path.resolve(process.env.CONVERTED_DIR || "converted");

[UPLOAD_DIR, CONVERTED_DIR].forEach((dir) => {
  if (!fsSync.existsSync(dir)) {
    fsSync.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
});

// Helper to safely call Sentry
const safeSentryCall = (fn, ...args) => {
  try {
    if (process.env.NODE_ENV !== "test" && process.env.SENTRY_DSN) {
      fn(...args);
    }
  } catch {
    // Ignore Sentry errors in tests
  }
};

// Timing-sicherer String-Vergleich fuer Tokens
const timingSafeEquals = (a, b) => {
  const bufA = Buffer.from(String(a), "utf8");
  const bufB = Buffer.from(String(b), "utf8");

  if (bufA.length !== bufB.length) {
    // Trotzdem vergleichen, damit die Laufzeit nicht von der Laenge abhaengt.
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }

  return crypto.timingSafeEqual(bufA, bufB);
};

// Bearer Auth Middleware
const bearerAuth = async (c, next) => {
  const authHeader = c.req.header("Authorization");

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    safeSentryCall(
      Sentry.captureMessage,
      "Unauthorized access attempt - Bearer Token fehlt",
      "warning"
    );
    return c.json(
      {
        success: false,
        error: "Bearer Token fehlt",
      },
      401
    );
  }

  const token = authHeader.substring(7);
  const validTokens = (process.env.VALID_TOKENS || "")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);

  if (validTokens.length === 0) {
    safeSentryCall(
      Sentry.captureMessage,
      "VALID_TOKENS ist nicht konfiguriert - alle Anfragen werden abgelehnt",
      "error"
    );
    return c.json(
      {
        success: false,
        error: "Service nicht konfiguriert",
      },
      500
    );
  }

  if (!validTokens.some((valid) => timingSafeEquals(valid, token))) {
    safeSentryCall(
      Sentry.captureMessage,
      "Unauthorized access attempt - Ungültiger Token",
      "warning"
    );
    return c.json(
      {
        success: false,
        error: "Ungültiger Token",
      },
      403
    );
  }

  await next();
};

// Sentry Middleware
app.use("*", async (c, next) => {
  let transaction = null;
  if (process.env.NODE_ENV !== "test" && process.env.SENTRY_DSN) {
    try {
      transaction = Sentry.startTransaction({
        op: "http.server",
        name: `${c.req.method} ${c.req.path}`,
      });

      Sentry.getCurrentHub().configureScope((scope) => {
        scope.setSpan(transaction);
      });
    } catch {
      // Ignore Sentry errors in tests
    }
  }

  await next();

  if (transaction) {
    try {
      transaction.setHttpStatus(c.res.status);
      transaction.finish();
    } catch {
      // Ignore Sentry errors
    }
  }
});

// Routes

// Ping Endpoint (simpelster Check)
app.get("/ping", (c) => {
  return c.text("pong");
});

// Health Check für Uptime Kuma (ohne Auth)
app.get("/health", (c) => {
  const healthData = {
    status: "ok",
    service: "pdf-version-converter",
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    memory: process.memoryUsage(),
    version: "1.0.0",
  };

  return c.json(healthData);
});

// Detaillierter Status (mit Auth)
app.get("/status", bearerAuth, async (c) => {
  try {
    const { stdout } = await execFileAsync("gs", ["--version"], {
      timeout: GS_TIMEOUT_MS,
      maxBuffer: GS_MAX_BUFFER,
    });

    const statusData = {
      status: "ok",
      service: "pdf-version-converter",
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      memory: process.memoryUsage(),
      ghostscript: {
        available: true,
        version: stdout.trim(),
      },
      disk: {
        uploadsDir: fsSync.existsSync(UPLOAD_DIR),
        convertedDir: fsSync.existsSync(CONVERTED_DIR),
      },
      environment: process.env.NODE_ENV || "production",
    };

    return c.json(statusData);
  } catch (error) {
    safeSentryCall(Sentry.captureException, error);

    return c.json(
      {
        status: "error",
        ghostscript: {
          available: false,
          error: error.message,
        },
      },
      500
    );
  }
});

// Metrics Endpoint (mit Auth)
app.get("/metrics", bearerAuth, async (c) => {
  try {
    const uploadFiles = await fs.readdir(UPLOAD_DIR);
    const convertedFiles = await fs.readdir(CONVERTED_DIR);

    const metrics = {
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      system: {
        platform: os.platform(),
        arch: os.arch(),
        cpus: os.cpus().length,
        totalMemory: os.totalmem(),
        freeMemory: os.freemem(),
        loadAverage: os.loadavg(),
      },
      process: {
        memory: process.memoryUsage(),
        cpu: process.cpuUsage(),
        pid: process.pid,
        nodeVersion: process.version,
      },
      directories: {
        uploads: uploadFiles.length,
        converted: convertedFiles.length,
      },
    };

    return c.json(metrics);
  } catch (error) {
    safeSentryCall(Sentry.captureException, error);
    return c.json({ error: error.message }, 500);
  }
});

// PDF Conversion Endpoint
app.post("/convert", bearerAuth, async (c) => {
  let transaction = null;
  if (process.env.NODE_ENV !== "test" && process.env.SENTRY_DSN) {
    try {
      transaction = Sentry.startTransaction({
        op: "pdf.convert",
        name: "PDF Version Conversion",
      });
    } catch {
      // Ignore Sentry errors
    }
  }

  let inputPath = null;
  let outputPath = null;

  try {
    // Grobe Vorprüfung, bevor der Body überhaupt in den Speicher gelesen wird.
    const declaredLength = parseInt(c.req.header("Content-Length") || "0", 10);
    const maxFileSize = getMaxFileSize();

    if (Number.isFinite(declaredLength) && declaredLength > maxFileSize * 2) {
      return c.json(
        {
          success: false,
          error: `Datei zu groß. Maximum: ${Math.floor(maxFileSize / (1024 * 1024))} MB`,
        },
        413
      );
    }

    const body = await c.req.parseBody();
    const pdfFile = body["pdf"];

    if (!pdfFile || typeof pdfFile === "string") {
      safeSentryCall(
        Sentry.captureMessage,
        "Conversion fehlgeschlagen - Keine PDF-Datei",
        "warning"
      );
      return c.json(
        {
          success: false,
          error: "Keine PDF-Datei hochgeladen",
        },
        400
      );
    }

    // --- Ziel-Version (Whitelist, nur Strings) -----------------------------
    const versionCheck = validateTargetVersion(
      body["version"] === undefined || body["version"] === ""
        ? "1.4"
        : body["version"]
    );

    if (!versionCheck.valid) {
      safeSentryCall(
        Sentry.captureMessage,
        "Ungültige PDF-Version angefordert",
        "warning"
      );
      return c.json({ success: false, error: versionCheck.error }, 400);
    }

    const targetVersion = versionCheck.version;

    // --- Upload-Validierung -----------------------------------------------
    // 1) Größe, 2) MIME-Typ, 3) tatsächlicher Dateiinhalt. Die Dateiendung
    // wird bewusst nicht als Kriterium verwendet.
    const sizeCheck = validateFileSize(pdfFile.size);
    if (!sizeCheck.valid) {
      safeSentryCall(
        Sentry.captureMessage,
        "Upload abgelehnt - Größenlimit",
        "warning"
      );
      return c.json(
        { success: false, error: sizeCheck.error },
        sizeCheck.status
      );
    }

    const mimeCheck = validateMimeType(pdfFile.type);
    if (!mimeCheck.valid) {
      safeSentryCall(
        Sentry.captureMessage,
        `Upload abgelehnt - MIME-Typ: ${pdfFile.type}`,
        "warning"
      );
      return c.json({ success: false, error: mimeCheck.error }, 415);
    }

    // Buffer erst nach dem Größen-Check materialisieren.
    const arrayBuffer = await pdfFile.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const bufferSizeCheck = validateFileSize(buffer.length);
    if (!bufferSizeCheck.valid) {
      return c.json(
        { success: false, error: bufferSizeCheck.error },
        bufferSizeCheck.status
      );
    }

    const contentCheck = validatePdfContent(buffer);
    if (!contentCheck.valid) {
      safeSentryCall(
        Sentry.captureMessage,
        `Upload abgelehnt - Inhaltsprüfung: ${contentCheck.error}`,
        "warning"
      );
      return c.json({ success: false, error: contentCheck.error }, 415);
    }

    // --- Pfade -------------------------------------------------------------
    // Die Pfade werden komplett serverseitig erzeugt. Kein vom Client
    // gelieferter Wert fließt in einen Dateipfad oder in ein gs-Argument ein;
    // der bereinigte Originalname dient nur noch dem Download-Header.
    const downloadName = sanitizeFilename(pdfFile.name);
    const jobId = crypto.randomUUID();

    inputPath = path.join(UPLOAD_DIR, `${jobId}_input.pdf`);
    outputPath = path.join(CONVERTED_DIR, `${jobId}_output.pdf`);

    if (
      !isPathInside(UPLOAD_DIR, inputPath) ||
      !isPathInside(CONVERTED_DIR, outputPath)
    ) {
      throw new Error("Ungültiger Zielpfad");
    }

    await fs.writeFile(inputPath, buffer, { mode: 0o600 });

    // Sentry Context
    if (transaction) {
      try {
        Sentry.setContext("conversion", {
          originalFilename: downloadName,
          fileSize: buffer.length,
          sourceVersion: contentCheck.version,
          targetVersion: targetVersion,
          jobId: jobId,
        });
      } catch {
        // Ignore Sentry errors
      }
    }

    // --- Ghostscript -------------------------------------------------------
    // execFile ohne Shell; alle Argumente sind entweder Konstanten, ein Wert
    // aus der Versions-Whitelist oder ein serverseitig erzeugter UUID-Pfad.
    // -dSAFER schränkt Datei- und Gerätezugriffe von PostScript-Code im
    // Dokument ein. Die Pfade werden mit "./" bzw. absolut übergeben, damit
    // sie niemals als Option interpretiert werden können.
    const gsArgs = [
      "-dSAFER",
      "-dNOPAUSE",
      "-dBATCH",
      "-dQUIET",
      "-dNOPROMPT",
      "-sDEVICE=pdfwrite",
      `-dCompatibilityLevel=${targetVersion}`,
      `-sOutputFile=${outputPath}`,
      "-f",
      inputPath,
    ];

    await execFileAsync("gs", gsArgs, {
      timeout: GS_TIMEOUT_MS,
      maxBuffer: GS_MAX_BUFFER,
      shell: false,
    });
    if (transaction) {
      try {
        const conversionSpan = transaction.startChild({
          op: "ghostscript.convert",
          description: `Convert to PDF ${targetVersion}`,
        });
        conversionSpan.finish();
      } catch {
        // Ignore Sentry errors
      }
    }

    // Input löschen
    await fs.unlink(inputPath);
    inputPath = null;

    // Erfolg in Sentry loggen
    safeSentryCall(Sentry.addBreadcrumb, {
      category: "conversion",
      message: "PDF erfolgreich konvertiert",
      level: "info",
      data: {
        filename: downloadName,
        version: targetVersion,
      },
    });

    // Konvertierte Datei lesen
    const convertedFile = await fs.readFile(outputPath);

    // Output löschen
    await fs.unlink(outputPath);
    outputPath = null;

    if (transaction) {
      try {
        transaction.finish();
      } catch {
        // Ignore Sentry errors
      }
    }

    // Datei zurückgeben
    // downloadName ist bereits auf [A-Za-z0-9._-] beschränkt, damit sind
    // Header-Injection und Quote-Escapes ausgeschlossen.
    return c.body(convertedFile, 200, {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${downloadName}"`,
      "X-Content-Type-Options": "nosniff",
    });
  } catch (error) {
    console.error("Conversion Error:", error);
    safeSentryCall(Sentry.captureException, error);
    if (transaction) {
      try {
        transaction.finish();
      } catch {
        // Ignore Sentry errors
      }
    }

    // Cleanup bei Fehler
    if (inputPath && fsSync.existsSync(inputPath)) {
      await fs.unlink(inputPath).catch(console.error);
    }
    if (outputPath && fsSync.existsSync(outputPath)) {
      await fs.unlink(outputPath).catch(console.error);
    }

    return c.json(
      {
        success: false,
        error: "PDF-Konvertierung fehlgeschlagen",
        details:
          process.env.NODE_ENV === "development" ? error.message : undefined,
      },
      500
    );
  }
});

// 404 Handler
app.notFound((c) => {
  return c.json(
    {
      success: false,
      error: "Endpoint nicht gefunden",
    },
    404
  );
});

// Error Handler
app.onError((err, c) => {
  console.error("Unhandled Error:", err);
  safeSentryCall(Sentry.captureException, err);

  return c.json(
    {
      success: false,
      error: "Interner Server-Fehler",
      details: process.env.NODE_ENV === "development" ? err.message : undefined,
    },
    500
  );
});

// Export app for testing
export { app, bearerAuth };

// Only start server if this file is run directly (not imported)
// Check if running as main module
const isMainModule =
  import.meta.url === `file://${process.argv[1]}` ||
  process.argv[1]?.endsWith("server.js");

if (isMainModule) {
  // Server starten
  const port = parseInt(process.env.PORT || "3000");

  console.log(`🚀 PDF Converter Service startet auf Port ${port}`);
  console.log(`📊 Sentry aktiviert: ${!!process.env.SENTRY_DSN}`);
  console.log(`🌍 Environment: ${process.env.NODE_ENV || "production"}`);

  serve({
    fetch: app.fetch,
    port,
  });

  // Graceful Shutdown
  process.on("SIGTERM", async () => {
    console.log("SIGTERM signal empfangen: Server wird heruntergefahren");
    if (process.env.NODE_ENV !== "test" && process.env.SENTRY_DSN) {
      try {
        await Sentry.close(2000);
      } catch {
        // Ignore Sentry errors
      }
    }
    process.exit(0);
  });

  process.on("SIGINT", async () => {
    console.log("SIGINT signal empfangen: Server wird heruntergefahren");
    if (process.env.NODE_ENV !== "test" && process.env.SENTRY_DSN) {
      try {
        await Sentry.close(2000);
      } catch {
        // Ignore Sentry errors
      }
    }
    process.exit(0);
  });
}
