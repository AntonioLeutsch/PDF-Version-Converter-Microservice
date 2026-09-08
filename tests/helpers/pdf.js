/**
 * Minimales, strukturell gültiges PDF für Tests.
 */
export const minimalPdf = (version = "1.4") =>
  [
    `%PDF-${version}`,
    "1 0 obj",
    "<< /Type /Catalog /Pages 2 0 R >>",
    "endobj",
    "2 0 obj",
    "<< /Type /Pages /Kids [] /Count 0 >>",
    "endobj",
    "trailer",
    "<< /Root 1 0 R >>",
    "%%EOF",
    "",
  ].join("\n");

export const pdfBlob = (version = "1.4", type = "application/pdf") =>
  new Blob([minimalPdf(version)], { type });
