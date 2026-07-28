"use strict";

const fs = require("node:fs");
const path = require("node:path");

function loadPartners() {
  const partners = new Map();
  const files = fs
    .readdirSync(__dirname)
    .filter((file) => file.endsWith(".js") && file !== "index.js")
    .sort();

  for (const file of files) {
    const partner = require(path.join(__dirname, file));
    if (
      !partner ||
      typeof partner.id !== "string" ||
      typeof partner.displayName !== "string" ||
      typeof partner.run !== "function" ||
      !partner.defaults
    ) {
      throw new Error(
        `Partner module ${file} must export id, displayName, defaults, and run().`,
      );
    }
    if (partners.has(partner.id)) {
      throw new Error(`Duplicate partner id: ${partner.id}`);
    }
    partners.set(partner.id, partner);
  }

  return partners;
}

const partners = loadPartners();

function getPartner(partnerId) {
  const normalized = String(partnerId || "").trim().toLowerCase();
  const partner = partners.get(normalized);
  if (!partner) {
    throw new Error(
      `Unknown partner "${partnerId}". Available partners: ${listPartnerIds().join(", ")}.`,
    );
  }
  return partner;
}

function listPartnerIds() {
  return [...partners.keys()].sort();
}

module.exports = {
  getPartner,
  listPartnerIds,
};
