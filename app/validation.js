import path from "path";

/**
 * Upload-Validierung für den PDF-Converter.
 *
 * Die Validierung stützt sich bewusst NICHT auf die Dateiendung, sondern auf
 * den tatsächlichen Dateiinhalt (Magic Bytes / PDF-Header + Trailer). Der
 * MIME-Typ wird zusätzlich geprüft, gilt aber nur als schwaches Signal, da er
 * vom Client frei gesetzt werden kann.
 */

// Erlaubte MIME-Typen (Client-Angabe, zusätzliche Hürde – kein Ersatz für die
// Inhaltsprüfung).
export const ALLOWED_MIME_TYPES = ["application/pdf", "application/x-pdf"];

// PDF-Versionen, die als Ziel angefordert werden dürfen.
export const VALID_TARGET_VERSIONS = ["1.3", "1.4", "1.5", "1.6", "1.7", "2.0"];

const DEFAULT_MAX_FILE_SIZE_MB = 50;

export const getMaxFileSize = () => {
  const configured = parseInt(process.env.MAX_FILE_SIZE_MB || "", 10);
  const megabytes =
    Number.isFinite(configured) && configured > 0
      ? configured
      : DEFAULT_MAX_FILE_SIZE_MB;
  return megabytes * 1024 * 1024;
};

// "%PDF-" am Dateianfang. Bewusst Offset 0 (nicht "irgendwo in den ersten 1024
// Bytes"), damit Polyglot-Dateien (z. B. GIF- oder PHP-Präfix + PDF-Body)
// abgelehnt werden.
const PDF_MAGIC = Buffer.from("%PDF-", "latin1");
const PDF_HEADER_VERSION = /^%PDF-([12]\.[0-9])/;

// Steuerzeichen (C0 + DEL), die aus Dateinamen entfernt werden.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001F\u007F]/g;

/**
 * Prüft den MIME-Typ der hochgeladenen Datei.
 * @param {string|undefined} mimeType
 * @returns {{valid: boolean, error?: string}}
 */
export const validateMimeType = (mimeType) => {
  const normalized = String(mimeType || "")
    .split(";")[0]
    .trim()
    .toLowerCase();

  if (!ALLOWED_MIME_TYPES.includes(normalized)) {
    return {
      valid: false,
      error: `Ungültiger MIME-Typ. Erlaubt: ${ALLOWED_MIME_TYPES.join(", ")}`,
    };
  }

  return { valid: true };
};

/**
 * Prüft den tatsächlichen Dateiinhalt: PDF-Header am Offset 0, plausible
 * Header-Version und vorhandener %%EOF-Trailer.
 * @param {Buffer} buffer
 * @returns {{valid: boolean, error?: string, version?: string}}
 */
export const validatePdfContent = (buffer) => {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8) {
    return { valid: false, error: "Datei ist leer oder zu klein für ein PDF" };
  }

  if (!buffer.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)) {
    return {
      valid: false,
      error: "Dateiinhalt ist kein PDF (fehlender %PDF-Header)",
    };
  }

  const headerLine = buffer.subarray(0, 16).toString("latin1");
  const versionMatch = headerLine.match(PDF_HEADER_VERSION);

  if (!versionMatch) {
    return { valid: false, error: "PDF-Header enthält keine gültige Version" };
  }

  // Der Trailer steht am Dateiende; ein großzügiges Fenster fängt nachlaufende
  // Whitespaces/Linefeeds ab.
  const tail = buffer.subarray(Math.max(0, buffer.length - 2048));
  if (!tail.includes("%%EOF")) {
    return {
      valid: false,
      error: "PDF-Struktur unvollständig (kein %%EOF-Trailer)",
    };
  }

  return { valid: true, version: versionMatch[1] };
};

/**
 * Prüft die Dateigröße gegen das konfigurierte Limit.
 * @param {number} size
 * @returns {{valid: boolean, error?: string, status?: number}}
 */
export const validateFileSize = (size) => {
  const max = getMaxFileSize();

  if (!Number.isFinite(size) || size <= 0) {
    return { valid: false, error: "Datei ist leer", status: 400 };
  }

  if (size > max) {
    return {
      valid: false,
      error: `Datei zu groß. Maximum: ${Math.floor(max / (1024 * 1024))} MB`,
      status: 413,
    };
  }

  return { valid: true };
};

/**
 * Erzeugt aus einem beliebigen Client-Dateinamen einen sicheren Basenamen.
 *
 * Entfernt Pfadanteile (Traversal), Steuerzeichen und alles außerhalb einer
 * engen Whitelist. Führende "-" werden entfernt, damit der Name niemals als
 * Kommandozeilen-Option interpretiert werden kann.
 *
 * @param {unknown} name
 * @returns {string} sicherer Dateiname, immer mit .pdf-Endung
 */
export const sanitizeFilename = (name) => {
  const raw = typeof name === "string" ? name : "";

  // Pfadanteile beider Plattformen abschneiden.
  const base = path.basename(raw.replace(/\\/g, "/"));

  const cleaned = base
    .replace(CONTROL_CHARS, "")
    .replace(/[^A-Za-z0-9._-]/g, "_")
    .replace(/_{2,}/g, "_")
    .replace(/^[-.]+/, "")
    .slice(0, 100);

  const withoutExtension = cleaned.replace(/\.pdf$/i, "");

  if (!withoutExtension) {
    return "document.pdf";
  }

  return `${withoutExtension}.pdf`;
};

/**
 * Prüft die angeforderte Ziel-Version gegen die Whitelist. Nicht-String-Werte
 * (z. B. eine im "version"-Feld hochgeladene Datei) werden abgelehnt.
 * @param {unknown} version
 * @returns {{valid: boolean, error?: string, version?: string}}
 */
export const validateTargetVersion = (version) => {
  if (typeof version !== "string" || !VALID_TARGET_VERSIONS.includes(version)) {
    return {
      valid: false,
      error: `Ungültige PDF-Version. Erlaubt: ${VALID_TARGET_VERSIONS.join(", ")}`,
    };
  }

  return { valid: true, version };
};

/**
 * Stellt sicher, dass ein aufgelöster Pfad innerhalb des Basisverzeichnisses
 * liegt. Letzte Verteidigungslinie gegen Path Traversal.
 * @param {string} baseDir
 * @param {string} candidate
 * @returns {boolean}
 */
export const isPathInside = (baseDir, candidate) => {
  const base = path.resolve(baseDir);
  const target = path.resolve(candidate);
  return target === base || target.startsWith(base + path.sep);
};
