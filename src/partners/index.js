"use strict";

const fs = require("node:fs");
const path = require("node:path");

const partners = new Map();
for (const file of fs
  .readdirSync(__dirname)
  .filter((name) => name.endsWith(".js") && name !== "index.js")
  .sort()) {
  const partner = require(path.join(__dirname, file));
  if (!partner.id || !partner.defaults || typeof partner.run !== "function") {
    throw new Error(`Invalid partner module: ${file}`);
  }
  partners.set(partner.id, partner);
}

function getPartner(partnerId) {
  const normalized = String(partnerId || "").trim().toLowerCase();
  const partner = partners.get(normalized);
  if (!partner) {
    throw new Error(
      `Unknown partner "${partnerId}". Available: ${listPartnerIds().join(", ")}.`,
    );
  }
  return partner;
}

function listPartnerIds() {
  return [...partners.keys()].sort();
}

module.exports = { getPartner, listPartnerIds };
