"use strict";

const fs = require("node:fs");
const path = require("node:path");

function safeFilename(value) {
  return value.replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_");
}

function parseDelimitedHeader(line, delimiter) {
  const cells = [];
  let current = "";
  let inQuotes = false;

  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    const next = line[index + 1];

    if (character === '"' && inQuotes && next === '"') {
      current += '"';
      index += 1;
    } else if (character === '"') {
      inQuotes = !inQuotes;
    } else if (character === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = "";
    } else {
      current += character;
    }
  }

  cells.push(current.trim());
  return cells;
}

function validateDelimitedFile(filePath, extension, stats) {
  const sampleSize = Math.min(stats.size, 64 * 1024);
  const buffer = Buffer.alloc(sampleSize);
  const handle = fs.openSync(filePath, "r");
  try {
    fs.readSync(handle, buffer, 0, sampleSize, 0);
  } finally {
    fs.closeSync(handle);
  }
  const sample = buffer.toString("utf8");

  if (/^\s*(?:<!doctype\s+html|<html|<body)/i.test(sample)) {
    throw new Error(
      "The downloaded delimited file is an HTML page, not a report.",
    );
  }

  const firstLine = sample.split(/\r?\n/, 1)[0].replace(/^\uFEFF/, "");
  const delimiter = extension === ".tsv" ? "\t" : ",";
  const headers = parseDelimitedHeader(firstLine, delimiter).filter(Boolean);
  if (headers.length < 2) {
    throw new Error(
      `The downloaded ${extension.toUpperCase()} file does not contain a valid multi-column header.`,
    );
  }

  return {
    fileSizeBytes: stats.size,
    format: extension === ".tsv" ? "TSV" : "CSV",
    columnCount: headers.length,
    headers,
  };
}

function validateReportFile(filePath) {
  const stats = fs.statSync(filePath);
  if (stats.size === 0) throw new Error("Downloaded file is empty.");

  const extension = path.extname(filePath).toLowerCase();
  if (extension === ".csv" || extension === ".tsv") {
    return validateDelimitedFile(filePath, extension, stats);
  }

  const handle = fs.openSync(filePath, "r");
  const header = Buffer.alloc(8);
  try {
    fs.readSync(handle, header, 0, header.length, 0);
  } finally {
    fs.closeSync(handle);
  }

  const isZipBasedExcel = header[0] === 0x50 && header[1] === 0x4b;
  const isLegacyExcel =
    header[0] === 0xd0 &&
    header[1] === 0xcf &&
    header[2] === 0x11 &&
    header[3] === 0xe0;

  if (!isZipBasedExcel && !isLegacyExcel) {
    throw new Error(
      "The downloaded file does not have a valid XLSX/XLS signature. It may be an HTML error or login page.",
    );
  }

  return {
    fileSizeBytes: stats.size,
    format: isZipBasedExcel ? "XLSX" : "XLS",
  };
}

function buildOutputPath({
  downloadDir,
  suggestedFilename,
  runId,
  fallbackExtension,
}) {
  const suggestedName = safeFilename(suggestedFilename);
  const suggestedExtension = path.extname(suggestedName).toLowerCase();
  const allowedExtensions = new Set([".xlsx", ".xls", ".csv", ".tsv"]);
  const outputExtension = allowedExtensions.has(suggestedExtension)
    ? suggestedExtension
    : fallbackExtension;
  const baseName = path.basename(
    suggestedName,
    suggestedExtension || undefined,
  );
  const outputName = `${safeFilename(baseName)}-${runId}${outputExtension}`;
  return {
    suggestedName,
    outputPath: path.join(downloadDir, outputName),
  };
}

function handoffToFunnel(sourceFile, funnelInboxDir, logger) {
  if (!funnelInboxDir) {
    logger.info(
      "FILE-03",
      "Funnel handoff skipped because no funnel inbox is configured for this partner.",
    );
    return null;
  }

  fs.mkdirSync(funnelInboxDir, { recursive: true });
  const finalPath = path.join(funnelInboxDir, path.basename(sourceFile));
  const partialPath = `${finalPath}.partial`;

  logger.info("FILE-03", "Copying the validated report to the funnel inbox.", {
    destination: finalPath,
  });
  fs.copyFileSync(sourceFile, partialPath);
  fs.renameSync(partialPath, finalPath);
  logger.info("FILE-03", "Funnel handoff completed atomically.", {
    destination: finalPath,
  });
  return finalPath;
}

module.exports = {
  buildOutputPath,
  handoffToFunnel,
  safeFilename,
  validateReportFile,
};
