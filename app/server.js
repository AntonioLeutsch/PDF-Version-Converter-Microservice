import "dotenv/config";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { prettyJSON } from "hono/pretty-json";
import { exec, execFile } from "child_process";
import { promisify } from "util";
import fs from "fs/promises";
import fsSync from "fs";
import path from "path";
import os from "os";
import * as Sentry from "@sentry/node";
import { ProfilingIntegration } from "@sentry/profiling-node";

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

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

// Directories erstellen
["uploads", "converted"].forEach((dir) => {
  if (!fsSync.existsSync(dir)) {
    fsSync.mkdirSync(dir);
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
  const validTokens = process.env.VALID_TOKENS.split(",");

  if (!validTokens.includes(token)) {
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
    const { stdout } = await execAsync("gs --version");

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
        uploadsDir: fsSync.existsSync("uploads"),
        convertedDir: fsSync.existsSync("converted"),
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
    const uploadFiles = await fs.readdir("uploads");
    const convertedFiles = await fs.readdir("converted");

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

    const targetVersion = body["version"] || "1.4";
    const validVersions = ["1.3", "1.4", "1.5", "1.6", "1.7", "2.0"];

    if (!validVersions.includes(targetVersion)) {
      safeSentryCall(
        Sentry.captureMessage,
        `Ungültige PDF-Version angefordert: ${targetVersion}`,
        "warning"
      );
      return c.json(
        {
          success: false,
          error: `Ungültige PDF-Version. Erlaubt: ${validVersions.join(", ")}`,
        },
        400
      );
    }

    // Datei speichern
    const timestamp = Date.now();
    const originalName = pdfFile.name || "upload.pdf";
    inputPath = path.join("uploads", `${timestamp}_input.pdf`);
    const outputFilename = `${timestamp}_${originalName}`;
    outputPath = path.join("converted", outputFilename);

    // File Buffer schreiben
    const arrayBuffer = await pdfFile.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    await fs.writeFile(inputPath, buffer);

    // Sentry Context
    if (transaction) {
      try {
        Sentry.setContext("conversion", {
          originalFilename: originalName,
          fileSize: buffer.length,
          targetVersion: targetVersion,
          outputFilename: outputFilename,
        });
      } catch {
        // Ignore Sentry errors
      }
    }

    // Ghostscript Command - Using execFile to prevent command injection
    // Arguments are passed as array to avoid shell injection vulnerabilities
    const gsArgs = [
      "-sDEVICE=pdfwrite",
      `-dCompatibilityLevel=${targetVersion}`,
      "-dNOPAUSE",
      "-dQUIET",
      "-dBATCH",
      `-sOutputFile=${outputPath}`,
      inputPath,
    ];

    await execFileAsync("gs", gsArgs);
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
        filename: outputFilename,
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
    return c.body(convertedFile, 200, {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${outputFilename}"`,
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
