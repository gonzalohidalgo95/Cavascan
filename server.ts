import "dotenv/config";
import express from "express";
import type { Request, Response } from "express";
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI, MediaResolution, ThinkingLevel, Type } from "@google/genai";
import * as cheerio from "cheerio";
import firebaseAppletConfig from "./firebase-applet-config.json" with { type: "json" };
import {
  assertSafePublicUrl,
  createRateLimiter,
  createRequireFirebaseAuth,
  readResponseBufferWithLimit,
  safePublicFetch,
  securityHeadersMiddleware,
  type AuthenticatedRequest,
} from "./server/security.ts";
import {
  cleanCuitDigits,
  decryptVaultSecret,
  emitDirectWsfeInvoice,
  emitViaApiProvider,
  encryptVaultSecret,
  firestoreRestCommitDoc,
  firestoreRestFindInvoiceByIdempotencyKey,
  firestoreRestGetDoc,
  generateRsaKeyAndCsr,
  inspectX509Certificate,
  jsToFirestoreValue,
  testDirectWsfeConnection,
  validateArgentineCuitServer,
  type ArcaApiProviderId,
  type ArcaCbteTipo,
  type ArcaDocTipo,
  type ArcaEmitterIvaCondition,
  type ArcaEnvironment,
  type ArcaReceiverIvaId,
  type EncryptedEnvelope,
} from "./server/arcaEngine.ts";
import {
  createDeviceAuditMiddleware,
  registerDeviceAuditRoutes,
} from "./server/deviceAuditMiddleware.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY no está configurada en el servidor.");
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

interface ServerStoreMatch {
  fuente: string;
  titulo: string;
  bodega: string;
  varietal?: string;
  cosecha?: string;
  region?: string;
  crianza?: string;
  alcohol?: string;
  precio: number | null;
  moneda: string;
  imagenUrl: string;
  productoUrl: string;
  descripcion?: string;
}

interface UnavailableSource {
  fuente: string;
  motivo: string;
}

interface FetchOutcome {
  ok: boolean;
  html: string | null;
  finalUrl?: string;
  statusCode?: number;
  errorType?: "timeout" | "network" | "http";
  reason?: string;
}

interface ScrapeStoreResult {
  matches: ServerStoreMatch[];
  unavailable?: UnavailableSource;
}

function parseArgentinePrice(raw: string | undefined | null): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/\s+/g, "").replace(/ARS|USD|\$/gi, "");
  // Match Argentine format like 18.500,00 or 18500 or 18.500
  const match = cleaned.match(/[\d.]+(?:,\d{1,2})?/);
  if (!match) return null;
  let numStr = match[0];
  if (numStr.includes(".") && numStr.includes(",")) {
    numStr = numStr.replace(/\./g, "").replace(",", ".");
  } else if (numStr.includes(".")) {
    const parts = numStr.split(".");
    if (parts[parts.length - 1].length === 3) {
      numStr = numStr.replace(/\./g, "");
    }
  } else if (numStr.includes(",")) {
    numStr = numStr.replace(",", ".");
  }
  const value = Number(numStr);
  if (!Number.isFinite(value) || value <= 10) return null;
  return Math.round(value);
}

function absolutizeUrl(href: string | undefined, origin: string): string {
  if (!href) return "";
  if (href.startsWith("http://") || href.startsWith("https://")) return href;
  if (href.startsWith("//")) return `https:${href}`;
  if (href.startsWith("/")) return `${origin}${href}`;
  return `${origin}/${href}`;
}

// Remember unreachable hosts for 90s so broken/down sites fail fast instead of stalling requests
const siteCooldownCache = new Map<string, { expiresAt: number; reason: string }>();

function formatFetchFailureReason(err: unknown, statusCode?: number): {
  errorType: "timeout" | "network" | "http";
  reason: string;
} {
  if (typeof statusCode === "number") {
    if (statusCode === 403 || statusCode === 429) {
      return { errorType: "http", reason: `Acceso restringido temporalmente (HTTP ${statusCode})` };
    }
    if (statusCode >= 500) {
      return { errorType: "http", reason: `Servidor caído o con error interno (HTTP ${statusCode})` };
    }
    return { errorType: "http", reason: `Respuesta HTTP ${statusCode}` };
  }
  const name = err instanceof Error ? err.name : "";
  const msg = err instanceof Error ? err.message : String(err || "");
  if (name === "TimeoutError" || name === "AbortError" || /timeout|aborted/i.test(msg)) {
    return { errorType: "timeout", reason: "Tiempo de espera agotado (sitio lento o sin respuesta)" };
  }
  return { errorType: "network", reason: "Sitio inactivo o sin conexión disponible" };
}

async function fetchHtmlWithStatus(url: string, timeoutMs = 5500): Promise<FetchOutcome> {
  let host = "";
  try {
    host = new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return { ok: false, html: null, errorType: "network", reason: "URL inválida" };
  }

  const cooled = siteCooldownCache.get(host);
  if (cooled && cooled.expiresAt > Date.now()) {
    return { ok: false, html: null, errorType: "network", reason: cooled.reason };
  }

  try {
    const res = await safePublicFetch(url, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "es-AR,es;q=0.9,en;q=0.8",
      },
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      const info = formatFetchFailureReason(null, res.status);
      if (res.status >= 500) {
        siteCooldownCache.set(host, { expiresAt: Date.now() + 60 * 1000, reason: info.reason });
      }
      return {
        ok: false,
        html: null,
        finalUrl: res.url || url,
        statusCode: res.status,
        errorType: info.errorType,
        reason: info.reason,
      };
    }

    const buf = await readResponseBufferWithLimit(res, 5 * 1024 * 1024);
    const html = buf.toString("utf8");
    return { ok: true, html, finalUrl: res.url || url, statusCode: res.status };
  } catch (err) {
    const info = formatFetchFailureReason(err);
    if (info.errorType === "network") {
      siteCooldownCache.set(host, { expiresAt: Date.now() + 90 * 1000, reason: info.reason });
    }
    return { ok: false, html: null, errorType: info.errorType, reason: info.reason };
  }
}

async function scrapeEspacioVino(query: string): Promise<ScrapeStoreResult> {
  const encoded = encodeURIComponent(query.trim());
  const slug = encodeURIComponent(query.trim().replace(/\s+/g, "-").toLowerCase());
  const urls = [
    `https://www.espaciovino.com.ar/buscador?q=${encoded}`,
    `https://www.espaciovino.com.ar/vinos/buscar/${slug}`,
  ];

  let anyResponded = false;
  let lastFailureReason = "";

  for (const url of urls) {
    const outcome = await fetchHtmlWithStatus(url);
    if (!outcome.ok || !outcome.html) {
      if (outcome.statusCode === 404) {
        anyResponded = true;
      } else if (outcome.reason) {
        lastFailureReason = outcome.reason;
      }
      continue;
    }
    anyResponded = true;
    const html = outcome.html;

    if (
      html.includes("No se encontraron productos") ||
      html.includes("No hubo resultados") ||
      html.includes("No encontramos resultados")
    ) {
      continue;
    }

    const $ = cheerio.load(html);
    const results: ServerStoreMatch[] = [];
    const selectors = [
      ".product-item",
      ".producto",
      ".card-product",
      ".item-producto",
      "article.product",
      ".js-item-product",
      "li.product",
      "[class*='product']",
    ];

    for (const sel of selectors) {
      $(sel).each((_, el) => {
        if (results.length >= 6) return;
        const card = $(el);
        const title =
          card.find("h2, h3, h4, .product-title, .nombre, .title, a[title]").first().text().trim() ||
          card.find("a[title]").first().attr("title")?.trim() ||
          "";
        if (!title || title.length < 3) return;

        const priceText = card
          .find(".price, .precio, [class*='price'], [class*='precio'], strong, span")
          .filter((__, node) => /\$\s*\d/.test($(node).text()))
          .first()
          .text()
          .trim();

        const precio = parseArgentinePrice(priceText || card.text());
        const href = card.find("a").first().attr("href");
        const imgSrc =
          card.find("img").first().attr("data-src") ||
          card.find("img").first().attr("src") ||
          "";

        const productoUrl = absolutizeUrl(href, "https://www.espaciovino.com.ar");
        const imagenUrl = absolutizeUrl(imgSrc, "https://www.espaciovino.com.ar");

        if (!results.some((r) => r.titulo.toLowerCase() === title.toLowerCase())) {
          results.push({
            fuente: "espaciovino.com.ar",
            titulo: title.replace(/\s+/g, " ").slice(0, 140),
            bodega: card.find(".bodega, .brand, .marca").first().text().trim(),
            precio,
            moneda: "ARS",
            imagenUrl,
            productoUrl: productoUrl || url,
          });
        }
      });
      if (results.length > 0) break;
    }

    if (results.length > 0) return { matches: results };
  }

  if (!anyResponded && lastFailureReason) {
    return {
      matches: [],
      unavailable: { fuente: "espaciovino.com.ar", motivo: lastFailureReason },
    };
  }
  return { matches: [] };
}

async function scrapeBebiendoEstrellas(query: string): Promise<ScrapeStoreResult> {
  const encoded = encodeURIComponent(query.trim());
  const urls = [
    `https://www.bebiendoestrellas.com.ar/search/?q=${encoded}`,
    `https://www.bebiendoestrellas.com.ar/?s=${encoded}&post_type=product`,
  ];

  let anyResponded = false;
  let lastFailureReason = "";

  for (const url of urls) {
    const outcome = await fetchHtmlWithStatus(url);
    if (!outcome.ok || !outcome.html) {
      if (outcome.statusCode === 404) {
        anyResponded = true;
      } else if (outcome.reason) {
        lastFailureReason = outcome.reason;
      }
      continue;
    }
    anyResponded = true;
    const html = outcome.html;

    if (
      html.includes("No encontramos resultados") ||
      html.includes("No hubo resultados para tu búsqueda") ||
      html.includes("No se encontraron resultados")
    ) {
      return { matches: [] };
    }

    const $ = cheerio.load(html);
    const results: ServerStoreMatch[] = [];
    const selectors = [
      ".js-item-product",
      ".item-product",
      ".product-item",
      "li.product",
      ".product",
      "[data-product-id]",
    ];

    for (const sel of selectors) {
      $(sel).each((_, el) => {
        if (results.length >= 6) return;
        const card = $(el);
        const title =
          card
            .find(".js-item-name, .item-name, .woocommerce-loop-product__title, h2, h3, .product-title")
            .first()
            .text()
            .trim() ||
          card.find("a[title]").first().attr("title")?.trim() ||
          "";
        if (!title || title.length < 3) return;

        const priceText = card
          .find(".js-price-display, .item-price, .price, .woocommerce-Price-amount")
          .first()
          .text()
          .trim();

        const precio = parseArgentinePrice(priceText || card.text());
        const href = card.find("a").first().attr("href");
        const img = card.find("img").first();
        const imgSrc =
          img.attr("data-srcset")?.split(",")[0]?.trim()?.split(" ")[0] ||
          img.attr("data-src") ||
          img.attr("src") ||
          "";

        const productoUrl = absolutizeUrl(href, "https://www.bebiendoestrellas.com.ar");
        const imagenUrl = absolutizeUrl(imgSrc, "https://www.bebiendoestrellas.com.ar");

        if (!results.some((r) => r.titulo.toLowerCase() === title.toLowerCase())) {
          results.push({
            fuente: "bebiendoestrellas.com.ar",
            titulo: title.replace(/\s+/g, " ").slice(0, 140),
            bodega: card.find(".brand, .bodega").first().text().trim(),
            precio,
            moneda: "ARS",
            imagenUrl,
            productoUrl: productoUrl || url,
          });
        }
      });
      if (results.length > 0) break;
    }

    if (results.length > 0) return { matches: results };
  }

  if (!anyResponded && lastFailureReason) {
    return {
      matches: [],
      unavailable: { fuente: "bebiendoestrellas.com.ar", motivo: lastFailureReason },
    };
  }
  return { matches: [] };
}

function extractTiendanubeImage(
  $: cheerio.CheerioAPI,
  card: cheerio.Cheerio<any>,
  origin: string
): string {
  const img = card.find("img").first();
  const srcset = img.attr("data-srcset") || img.attr("srcset") || "";
  const firstFromSrcset = srcset
    .split(",")[0]
    ?.trim()
    ?.split(" ")[0];
  const raw =
    (firstFromSrcset && !firstFromSrcset.startsWith("data:") ? firstFromSrcset : "") ||
    img.attr("data-src") ||
    img.attr("src") ||
    "";
  if (!raw || raw.startsWith("data:")) return "";
  return absolutizeUrl(raw, origin);
}

async function scrapeTiendanubeStore(
  query: string,
  origin: string,
  fuente: ServerStoreMatch["fuente"]
): Promise<ScrapeStoreResult> {
  const encoded = encodeURIComponent(query.trim());
  const url = `${origin}/search/?q=${encoded}`;
  const outcome = await fetchHtmlWithStatus(url);
  if (!outcome.ok || !outcome.html) {
    return {
      matches: [],
      unavailable: outcome.reason ? { fuente, motivo: outcome.reason } : undefined,
    };
  }
  const html = outcome.html;

  if (
    html.includes("No hubo resultados para tu búsqueda") ||
    html.includes("No encontramos resultados")
  ) {
    return { matches: [] };
  }

  const $ = cheerio.load(html);
  const results: ServerStoreMatch[] = [];
  const selectors = [".js-item-product", ".producto", ".item-product", ".product-item"];

  for (const sel of selectors) {
    $(sel).each((_, el) => {
      if (results.length >= 6) return;
      const card = $(el);
      const title =
        card.find(".js-item-name, .item-name, h2, h3, h4, .nombre, .title").first().text().trim() ||
        card.find("a[title]").first().attr("title")?.trim() ||
        card.find("img").first().attr("alt")?.trim() ||
        "";
      if (!title || title.length < 3) return;

      const priceText = card
        .find(".js-price-display, .item-price, .price, .precio, strong, span")
        .filter((__, node) => /\$\s*\d/.test($(node).text()))
        .first()
        .text()
        .trim();

      const precio = parseArgentinePrice(priceText || card.text());
      const href = card.find("a").first().attr("href");
      const productoUrl = absolutizeUrl(href, origin);
      const imagenUrl = extractTiendanubeImage($, card, origin);

      if (!results.some((r) => r.titulo.toLowerCase() === title.toLowerCase())) {
        results.push({
          fuente,
          titulo: title.replace(/\s+/g, " ").slice(0, 140),
          bodega: card.find(".brand, .bodega, .marca").first().text().trim(),
          precio,
          moneda: "ARS",
          imagenUrl,
          productoUrl: productoUrl || url,
        });
      }
    });
    if (results.length > 0) break;
  }

  return { matches: results };
}

async function scrapeEnotek(query: string): Promise<ScrapeStoreResult> {
  return scrapeTiendanubeStore(query, "https://enotek.com.ar", "enotek.com.ar");
}

async function scrapeVinosDelNorte(query: string): Promise<ScrapeStoreResult> {
  return scrapeTiendanubeStore(
    query,
    "https://www.vinosdelnorte.com.ar",
    "vinosdelnorte.com.ar"
  );
}

async function scrapeLigier(query: string): Promise<ScrapeStoreResult> {
  const encoded = encodeURIComponent(query.trim());
  const url = `https://ligier.com.ar/productos?q=${encoded}`;
  const outcome = await fetchHtmlWithStatus(url);
  if (!outcome.ok || !outcome.html) {
    return {
      matches: [],
      unavailable: outcome.reason ? { fuente: "ligier.com.ar", motivo: outcome.reason } : undefined,
    };
  }
  const html = outcome.html;

  const $ = cheerio.load(html);
  const results: ServerStoreMatch[] = [];

  $("a[href^='/productos/']").each((_, linkEl) => {
    if (results.length >= 6) return;
    const link = $(linkEl);
    const href = link.attr("href") || "";
    const card = link.closest("div.group, article, li, div.border");
    const scope = card.length ? card : link.parent();

    const img = scope.find("img").first();
    const altTitle = img.attr("alt")?.trim() || "";
    const rawText = scope.text().replace(/\s+/g, " ").trim();
    const title =
      altTitle ||
      scope.find("h2, h3, h4, p").first().text().trim() ||
      link.text().trim();

    if (!title || title.length < 3) return;

    // Extract single bottle price (first ARS price before "llevando 6")
    const priceMatch = rawText.match(/\$\s*[\d.]+(?:,\d{1,2})?/);
    const precio = parseArgentinePrice(priceMatch?.[0]);

    // Extract winery & varietal metadata if present (e.g. "Malbec · Argentina · 750 ml")
    const metaMatch = rawText.match(/([A-Za-zÁÉÍÓÚáéíóúñÑ\s]+)\s*·\s*([A-Za-zÁÉÍÓÚáéíóúñÑ\s]+)\s*·\s*\d+\s*ml/);
    const varietal = metaMatch?.[1]?.trim();

    // Decode Next.js image proxy URL if used
    let imagenUrl = "";
    const rawImg =
      img.attr("srcset")?.split(",")[0]?.trim()?.split(" ")[0] ||
      img.attr("src") ||
      "";
    if (rawImg.includes("/_next/image")) {
      try {
        const parsed = new URL(rawImg, "https://ligier.com.ar");
        imagenUrl = parsed.searchParams.get("url") || "";
      } catch {
        imagenUrl = "";
      }
    } else if (rawImg && !rawImg.startsWith("data:")) {
      imagenUrl = absolutizeUrl(rawImg, "https://ligier.com.ar");
    }

    // Bodega appears as short text line just before title in Ligier cards
    let bodega = "";
    if (altTitle && rawText.includes(altTitle)) {
      const prefix = rawText.split(altTitle)[0].replace(/^\d+×\d+\s*/, "").trim();
      if (prefix && prefix.length <= 45) {
        bodega = prefix;
      }
    }

    const cleanHref = href.split("#")[0];
    const productoUrl = absolutizeUrl(cleanHref, "https://ligier.com.ar");
    if (!results.some((r) => r.productoUrl === productoUrl)) {
      results.push({
        fuente: "ligier.com.ar",
        titulo: title.slice(0, 140),
        bodega,
        varietal,
        precio,
        moneda: "ARS",
        imagenUrl,
        productoUrl,
      });
    }
  });

  return { matches: results };
}

async function searchStoresViaGemini(query: string): Promise<ServerStoreMatch[]> {
  if (Date.now() < googleGroundingCooldownUntil || Date.now() < geminiHardCooldownUntil) {
    return [];
  }
  try {
    const ai = getAiClient();
    const prompt = `Buscá "${query}" en vinotecas argentinas (espaciovino, bebiendoestrellas, enotek, ligier, vinosdelnorte). Devolvé solo JSON {"matches":[{"fuente":"","titulo":"","bodega":"","varietal":"","cosecha":"","precio":null,"imagenUrl":"","productoUrl":""}]}. Precio ARS entero o null. Omití texto extra.`;

    const groundingModels = ["gemini-3.1-flash-lite", "gemini-4-hydrogen"] as const;
    let rawText = "";
    let lastResponse: Awaited<ReturnType<typeof ai.models.generateContent>> | null = null;

    for (const model of groundingModels) {
      if (Date.now() < googleGroundingCooldownUntil) break;
      try {
        await waitForGeminiPacingSlot(350);
        const response = await ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            tools: [{ googleSearch: {} }],
            abortSignal: AbortSignal.timeout(12000),
            thinkingConfig: {
              thinkingLevel:
                model === "gemini-3.1-flash-lite"
                  ? ThinkingLevel.MINIMAL
                  : ThinkingLevel.LOW,
            },
          },
        });
        lastResponse = response;
        rawText = (response.text ?? "").trim();
        if (rawText) break;
      } catch (err) {
        const info = isQuotaOrModelError(err);
        if (info.isQuota) {
          googleGroundingCooldownUntil = Date.now() + 5 * 60 * 1000;
          noteGeminiQuotaError(info);
          break;
        }
        if (!info.isModelNotFound && !info.isTransient) {
          throw err;
        }
      }
    }

    const jsonMatch = rawText.match(/\{[\s\S]*\}/);
    const matches: ServerStoreMatch[] = [];

    const resolveFuente = (urlStr: string, rawFuente: string): ServerStoreMatch["fuente"] => {
      const target = `${urlStr} ${rawFuente}`.toLowerCase();
      if (target.includes("espaciovino")) return "espaciovino.com.ar";
      if (target.includes("bebiendoestrellas")) return "bebiendoestrellas.com.ar";
      if (target.includes("enotek")) return "enotek.com.ar";
      if (target.includes("ligier")) return "ligier.com.ar";
      if (target.includes("vinosdelnorte")) return "vinosdelnorte.com.ar";
      return "web";
    };

    if (jsonMatch) {
      try {
        const parsed = JSON.parse(jsonMatch[0]);
        if (Array.isArray(parsed.matches)) {
          for (const item of parsed.matches) {
            if (!item?.titulo) continue;
            const urlStr = String(item.productoUrl || "");
            const fuente = resolveFuente(urlStr, String(item.fuente || ""));
            matches.push({
              fuente,
              titulo: String(item.titulo),
              bodega: String(item.bodega || ""),
              varietal: item.varietal ? String(item.varietal) : undefined,
              cosecha: item.cosecha ? String(item.cosecha) : undefined,
              precio: typeof item.precio === "number" && item.precio > 0 ? Math.round(item.precio) : null,
              moneda: "ARS",
              imagenUrl: String(item.imagenUrl || ""),
              productoUrl: urlStr,
              descripcion: item.descripcion ? String(item.descripcion) : undefined,
            });
          }
        }
      } catch {
        // Ignore JSON parse fallback
      }
    }

    const chunks = lastResponse?.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
    for (const chunk of chunks) {
      const uri = chunk.web?.uri || "";
      const title = chunk.web?.title || "";
      const fuente = resolveFuente(uri, "");
      if (fuente !== "web" && !matches.some((m) => m.productoUrl === uri)) {
        matches.push({
          fuente,
          titulo:
            title
              .replace(/\s*[-|]\s*(Espacio Vino|Bebiendo Estrellas|Enotek|Ligier|Vinos del Norte).*$/i, "")
              .trim() || query,
          bodega: "",
          precio: null,
          moneda: "ARS",
          imagenUrl: "",
          productoUrl: uri,
        });
      }
    }

    return matches;
  } catch (err) {
    console.error("Gemini store search error:", err);
    return [];
  }
}

const VARIETAL_KEYWORDS = new Set([
  "malbec",
  "cabernet",
  "franc",
  "sauvignon",
  "chardonnay",
  "syrah",
  "shiraz",
  "merlot",
  "bonarda",
  "pinot",
  "noir",
  "gris",
  "torrontes",
  "blend",
  "petit",
  "verdot",
  "tannat",
  "criolla",
  "semillon",
  "viognier",
  "riesling",
  "tempranillo",
  "sangiovese",
  "garnacha",
  "chenin",
  "rose",
  "rosado",
  "brut",
  "extra",
  "nature",
]);

const GENERIC_QUERY_STOPWORDS = new Set([
  "de",
  "del",
  "la",
  "el",
  "los",
  "las",
  "y",
  "en",
  "con",
  "sin",
  "para",
  "por",
  "un",
  "una",
  "vino",
  "vinos",
  "wine",
  "wines",
  "bodega",
  "bodegas",
  "finca",
  "viña",
  "vina",
  "estate",
  "reserva",
  "gran",
  "alta",
  "tinto",
  "blanco",
  "espumante",
  "dulce",
  "organico",
  "organic",
  "natural",
  "botella",
  "estuche",
  "ml",
  "cc",
  "750",
  "1500",
  "argentina",
  "mendoza",
  "salta",
  "patagonia",
  "valle",
  "uco",
]);

function normalizeAsciiLower(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

function dedupeWords(text: string): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of text.trim().split(/\s+/)) {
    const key = normalizeAsciiLower(part);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(part);
  }
  return out.join(" ");
}

function tokenizeQuery(text: string): string[] {
  return normalizeAsciiLower(text)
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 3);
}

function tokenMatchesText(token: string, haystack: string): boolean {
  if (!token || !haystack) return false;
  if (token.length >= 4) {
    return haystack.includes(token);
  }
  return new RegExp(`\\b${token}\\b`, "i").test(haystack);
}

const REGION_GROUPS: Array<{ key: string; keywords: string[]; wineries: string[] }> = [
  {
    key: "valle de uco",
    keywords: ["valle de uco", "uco", "gualtallary", "altamira", "vista flores", "tupungato", "tunuyan", "san carlos", "los chacayes", "la consulta"],
    wineries: ["zuccardi", "salentein", "piedra infinita", "domaine bousquet", "altar uco", "diamandes", "monteviejo", "cuvelier", "clos de los siete", "atamisque", "zorzal", "riglos"],
  },
  {
    key: "lujan de cuyo",
    keywords: ["lujan de cuyo", "lujan", "agrelo", "vistalba", "las compuertas", "perdriel", "chacras de coria", "lunlunta"],
    wineries: ["catena", "luigi bosca", "norton", "susana balbo", "vistalba", "bressia", "casarena", "mendel", "durigutti", "decero", "nieto senetiner", "lagarde", "terrazas", "chandon", "kaiken", "renacer", "alta vista", "vina cobos", "achaval"],
  },
  {
    key: "gualtallary",
    keywords: ["gualtallary", "tupungato"],
    wineries: ["zuccardi", "catena", "adrianna", "altar uco", "zorzal", "domaine bousquet", "rutini", "riccitelli"],
  },
  {
    key: "paraje altamira",
    keywords: ["altamira", "paraje altamira", "san carlos"],
    wineries: ["zuccardi", "piedra infinita", "catena", "finca suarez", "altos las hormigas", "achaval"],
  },
  {
    key: "salta",
    keywords: ["salta", "cafayate", "valles calchaquies", "tolombon", "molinos"],
    wineries: ["colome", "amalaya", "el esteco", "etchart", "piattelli", "san pedro de yacochuya"],
  },
  {
    key: "patagonia",
    keywords: ["patagonia", "neuquen", "rio negro", "san patricio del chanar", "general roca", "alto valle"],
    wineries: ["fin del mundo", "schroeder", "saurus", "humberto canale", "chacra", "barda"],
  },
  {
    key: "san juan",
    keywords: ["san juan", "valle de pedernal", "pedernal", "calingasta", "tulum", "zonda"],
    wineries: ["finca las moras", "callia", "graffigna", "pyros", "fuego blanco"],
  },
  {
    key: "mendoza",
    keywords: ["mendoza", "maipu", "valle de uco", "lujan de cuyo", "gualtallary", "altamira", "agrelo", "perdriel", "vistalba", "las compuertas", "san martin"],
    wineries: ["catena", "zuccardi", "luigi bosca", "rutini", "trapiche", "norton", "salentein", "susana balbo", "el enemigo", "lopez", "weinert", "escorihuela", "bianchi", "trivento", "flichman"],
  },
];

function resolveRegionTokens(regionRaw: string): {
  specificTokens: string[];
  wineries: string[];
  groupKey: string | null;
} {
  const norm = normalizeAsciiLower(regionRaw);
  if (!norm) return { specificTokens: [], wineries: [], groupKey: null };

  for (const grp of REGION_GROUPS) {
    if (grp.keywords.some((kw) => norm.includes(kw))) {
      return {
        specificTokens: grp.keywords,
        wineries: grp.wineries,
        groupKey: grp.key,
      };
    }
  }
  const tokens = tokenizeQuery(norm).filter((t) => !GENERIC_QUERY_STOPWORDS.has(t));
  return {
    specificTokens: tokens.length > 0 ? tokens : tokenizeQuery(norm),
    wineries: [],
    groupKey: null,
  };
}

function filterAndRankMatches(
  matches: ServerStoreMatch[],
  params: {
    nombre: string;
    bodega: string;
    varietal: string;
    region?: string;
    query: string;
    strictFilters?: { varietal?: boolean; region?: boolean };
  }
): ServerStoreMatch[] {
  if (matches.length === 0) return [];

  const nombreRawTokens = tokenizeQuery(params.nombre);
  const bodegaRawTokens = tokenizeQuery(params.bodega);
  const varietalTokens = tokenizeQuery(params.varietal);
  const queryRawTokens = tokenizeQuery(params.query);
  const regionInfo = resolveRegionTokens(params.region || "");

  const identityNombreTokens = nombreRawTokens.filter(
    (t) => !GENERIC_QUERY_STOPWORDS.has(t) && !VARIETAL_KEYWORDS.has(t)
  );
  const identityBodegaTokens = bodegaRawTokens.filter(
    (t) => !GENERIC_QUERY_STOPWORDS.has(t) && !VARIETAL_KEYWORDS.has(t)
  );
  const allIdentityTokens = Array.from(
    new Set([...identityNombreTokens, ...identityBodegaTokens])
  );

  // If user only typed a generic query string (e.g. from StoreSearchView), extract identity tokens from query
  const fallbackIdentityTokens = queryRawTokens.filter(
    (t) => !GENERIC_QUERY_STOPWORDS.has(t) && !VARIETAL_KEYWORDS.has(t)
  );
  const identityTokens =
    allIdentityTokens.length > 0 ? allIdentityTokens : fallbackIdentityTokens;

  const normalizedNombre = normalizeAsciiLower(params.nombre);
  const normalizedVarietal = normalizeAsciiLower(params.varietal);
  const strictVarietal = Boolean(params.strictFilters?.varietal || (!params.nombre && varietalTokens.length > 0));
  const strictRegion = Boolean(params.strictFilters?.region && !params.nombre && !params.bodega);

  const scored: Array<{ item: ServerStoreMatch; score: number; identityHits: number }> = [];

  for (const item of matches) {
    const haystack = normalizeAsciiLower(
      `${item.titulo} ${item.bodega} ${item.varietal || ""} ${item.region || ""} ${item.productoUrl} ${item.descripcion || ""}`
    );
    const titleAndVarietal = normalizeAsciiLower(`${item.titulo} ${item.varietal || ""}`);

    const identityHits = identityTokens.filter((tok) => tokenMatchesText(tok, haystack)).length;

    // Hard relevance gate: if user asked for a specific wine/winery identity (e.g. "Sacha", "Angelica Zapata"),
    // reject any unrelated fallback product that doesn't match ANY identity token.
    if (identityTokens.length > 0 && identityHits === 0) {
      continue;
    }

    let score = identityHits * 25;

    const nombreHits = identityNombreTokens.filter((tok) => tokenMatchesText(tok, haystack)).length;
    const bodegaHits = identityBodegaTokens.filter((tok) => tokenMatchesText(tok, haystack)).length;
    score += nombreHits * 15 + bodegaHits * 10;

    if (normalizedNombre && normalizedNombre.length >= 4 && normalizeAsciiLower(item.titulo).includes(normalizedNombre)) {
      score += 40;
    }

    if (varietalTokens.length > 0) {
      const varHits = varietalTokens.filter((tok) => tokenMatchesText(tok, titleAndVarietal)).length;
      const varHitsFull = varietalTokens.filter((tok) => tokenMatchesText(tok, haystack)).length;
      const conflictingVarietal = Array.from(VARIETAL_KEYWORDS).some(
        (vk) =>
          !varietalTokens.includes(vk) &&
          !(varietalTokens.includes("cabernet") && (vk === "franc" || vk === "sauvignon")) &&
          !(varietalTokens.includes("pinot") && (vk === "noir" || vk === "gris")) &&
          tokenMatchesText(vk, titleAndVarietal)
      );

      if (varHits === varietalTokens.length) {
        score += 28;
      } else if (varHitsFull > 0) {
        score += 12;
      } else if (conflictingVarietal) {
        // When user explicitly selected a varietal filter tag or searched without a product name, drop conflicting varietals
        if (strictVarietal) {
          continue;
        }
        score -= 22;
      } else if (strictVarietal && !params.nombre) {
        continue;
      }
    }

    if (regionInfo.specificTokens.length > 0) {
      const regionMatchInText = regionInfo.specificTokens.some((kw) => haystack.includes(kw));
      const regionMatchByWinery = regionInfo.wineries.some((w) => haystack.includes(w));
      const explicitOtherRegion = REGION_GROUPS.some(
        (grp) =>
          grp.key !== regionInfo.groupKey &&
          grp.key !== "mendoza" &&
          regionInfo.groupKey !== "mendoza" &&
          grp.keywords.some((kw) => normalizeAsciiLower(item.region || item.titulo).includes(kw))
      );

      if (explicitOtherRegion && !regionMatchInText) {
        continue;
      }
      if (regionMatchInText) {
        score += 24;
      } else if (regionMatchByWinery) {
        score += 14;
      } else if (strictRegion) {
        continue;
      }
    }

    if (item.imagenUrl) score += 4;
    if (item.precio !== null) score += 5;

    scored.push({ item, score, identityHits });
  }

  // If multi-token identity search found high-overlap matches (>= 2 tokens), drop single weak matches when appropriate
  const maxIdentityHits = scored.reduce((m, x) => Math.max(m, x.identityHits), 0);
  const filtered =
    identityTokens.length >= 2 && maxIdentityHits >= 2
      ? scored.filter((s) => s.identityHits >= Math.min(2, maxIdentityHits))
      : scored;

  return filtered
    .sort((a, b) => b.score - a.score)
    .map((x) => x.item);
}

async function runStoreScrapePass(query: string): Promise<{
  matches: ServerStoreMatch[];
  unavailableSources: UnavailableSource[];
}> {
  if (!query.trim()) return { matches: [], unavailableSources: [] };
  const results = await Promise.all([
    scrapeEspacioVino(query),
    scrapeBebiendoEstrellas(query),
    scrapeEnotek(query),
    scrapeLigier(query),
    scrapeVinosDelNorte(query),
  ]);

  const unavailableSources: UnavailableSource[] = [];
  for (const r of results) {
    if (r.unavailable) {
      unavailableSources.push(r.unavailable);
    }
  }

  // Ordered priority: ligier, enotek, bebiendoestrellas, espaciovino, vinosdelnorte
  const [ev, be, enotek, ligier, vn] = results;
  return {
    matches: [
      ...ligier.matches,
      ...enotek.matches,
      ...be.matches,
      ...ev.matches,
      ...vn.matches,
    ],
    unavailableSources,
  };
}

async function searchArgentineStores(
  primaryQuery: string,
  fallbackQueries: string[] = [],
  options: { allowAiFallback?: boolean } = {}
): Promise<{
  matches: ServerStoreMatch[];
  unavailableSources: UnavailableSource[];
}> {
  if (!primaryQuery.trim()) return { matches: [], unavailableSources: [] };

  const unavailableMap = new Map<string, UnavailableSource>();
  const combined: ServerStoreMatch[] = [];

  const mergeMatches = (incoming: ServerStoreMatch[]) => {
    for (const item of incoming) {
      const dup = combined.find(
        (c) =>
          (item.productoUrl && c.productoUrl === item.productoUrl) ||
          (c.fuente === item.fuente && c.titulo.toLowerCase() === item.titulo.toLowerCase())
      );
      if (!dup) combined.push(item);
    }
  };

  const pass1 = await runStoreScrapePass(primaryQuery);
  mergeMatches(pass1.matches);
  for (const u of pass1.unavailableSources) unavailableMap.set(u.fuente, u);

  // If primary combined query returned fewer than 2 items (e.g. overly specific query), try fallback sub-queries
  if (combined.length < 2) {
    for (const fb of fallbackQueries) {
      if (!fb.trim() || normalizeAsciiLower(fb) === normalizeAsciiLower(primaryQuery)) continue;
      const fbPass = await runStoreScrapePass(fb);
      mergeMatches(fbPass.matches);
      for (const u of fbPass.unavailableSources) {
        if (!unavailableMap.has(u.fuente)) unavailableMap.set(u.fuente, u);
      }
      if (combined.length >= 4) break;
    }
  }

  // Only invoke Gemini search grounding when explicitly allowed AND direct scraping found no priced match
  const hasPricedMatch = combined.some((item) => item.precio !== null);
  if (options.allowAiFallback && !hasPricedMatch) {
    const geminiMatches = await searchStoresViaGemini(primaryQuery);
    for (const gm of geminiMatches) {
      const duplicate = combined.find(
        (c) =>
          (gm.productoUrl && c.productoUrl === gm.productoUrl) ||
          c.titulo.toLowerCase() === gm.titulo.toLowerCase()
      );
      if (duplicate) {
        if (!duplicate.precio && gm.precio) duplicate.precio = gm.precio;
        if (!duplicate.bodega && gm.bodega) duplicate.bodega = gm.bodega;
        if (!duplicate.imagenUrl && gm.imagenUrl) duplicate.imagenUrl = gm.imagenUrl;
        if (!duplicate.varietal && gm.varietal) duplicate.varietal = gm.varietal;
      } else {
        combined.push(gm);
      }
    }
  }

  const sorted = combined.sort((a, b) => {
    const scoreA = (a.fuente !== "web" ? 10 : 0) + (a.precio ? 5 : 0) + (a.imagenUrl ? 2 : 0);
    const scoreB = (b.fuente !== "web" ? 10 : 0) + (b.precio ? 5 : 0) + (b.imagenUrl ? 2 : 0);
    return scoreB - scoreA;
  });

  return {
    matches: sorted,
    unavailableSources: Array.from(unavailableMap.values()),
  };
}

let geminiPacingChain: Promise<void> = Promise.resolve();
let lastGeminiDispatchAt = 0;
let geminiBurstCooldownUntil = 0;
let geminiHardCooldownUntil = 0;

function waitForGeminiPacingSlot(minGapMs = 450): Promise<void> {
  const scheduled = geminiPacingChain.then(async () => {
    const now = Date.now();
    const waitUntil = Math.max(lastGeminiDispatchAt + minGapMs, geminiBurstCooldownUntil);
    if (waitUntil > now) {
      await new Promise((r) => setTimeout(r, Math.min(8000, waitUntil - now)));
    }
    lastGeminiDispatchAt = Date.now();
  });
  geminiPacingChain = scheduled.catch(() => undefined);
  return scheduled;
}

function isQuotaOrModelError(err: unknown): {
  isQuota: boolean;
  isRateLimitBurst: boolean;
  isAuthError: boolean;
  isModelNotFound: boolean;
  isTransient: boolean;
  retryAfterSeconds: number;
  message: string;
} {
  const name = err instanceof Error ? err.name : "";
  const msg = err instanceof Error ? err.message : String(err || "");
  const lower = msg.toLowerCase();
  const isAuthError =
    msg.includes("403") ||
    msg.includes("401") ||
    msg.includes("API_KEY_INVALID") ||
    msg.includes("PERMISSION_DENIED") ||
    lower.includes("api key not valid") ||
    lower.includes("api_key_invalid");
  const isQuota =
    !isAuthError &&
    (msg.includes("429") ||
      msg.includes("RESOURCE_EXHAUSTED") ||
      lower.includes("quota") ||
      lower.includes("too many requests") ||
      lower.includes("rate limit"));
  const isDailyQuota =
    lower.includes("per day") ||
    lower.includes("daily") ||
    lower.includes("rpd") ||
    lower.includes("free_tier_requests") ||
    lower.includes("quota exceeded for metric");
  const isRateLimitBurst =
    isQuota &&
    !isDailyQuota &&
    (lower.includes("per minute") ||
      lower.includes("rpm") ||
      lower.includes("tpm") ||
      lower.includes("rate limit") ||
      lower.includes("too many requests"));
  const retryMatch = msg.match(/retry\s*(?:in|after)?\s*[:=]?\s*(\d+(?:\.\d+)?)\s*s/i);
  const parsedRetry = retryMatch ? Math.ceil(Number(retryMatch[1])) : 0;
  const retryAfterSeconds =
    Number.isFinite(parsedRetry) && parsedRetry > 0
      ? Math.min(30, Math.max(3, parsedRetry))
      : isRateLimitBurst
        ? 4
        : 10;
  const isModelNotFound = msg.includes("404") || msg.includes("NOT_FOUND");
  const isTransient =
    name === "TimeoutError" ||
    name === "AbortError" ||
    msg.includes("503") ||
    msg.includes("504") ||
    msg.includes("UNAVAILABLE") ||
    msg.includes("DEADLINE_EXCEEDED") ||
    lower.includes("high demand") ||
    lower.includes("overloaded") ||
    msg.includes("500") ||
    msg.includes("INTERNAL") ||
    /timeout|aborted/i.test(msg);
  return {
    isQuota,
    isRateLimitBurst,
    isAuthError,
    isModelNotFound,
    isTransient,
    retryAfterSeconds,
    message: msg,
  };
}

function noteGeminiQuotaError(info: ReturnType<typeof isQuotaOrModelError>): void {
  if (!info.isQuota) return;
  const now = Date.now();
  if (info.isRateLimitBurst) {
    geminiBurstCooldownUntil = Math.max(
      geminiBurstCooldownUntil,
      now + Math.min(8000, info.retryAfterSeconds * 1000)
    );
  } else {
    geminiBurstCooldownUntil = Math.max(geminiBurstCooldownUntil, now + 8000);
    geminiHardCooldownUntil = Math.max(geminiHardCooldownUntil, now + 15000);
  }
}

interface ImageSearchCandidate {
  id: string;
  title: string;
  imageUrl: string;
  thumbUrl: string;
  pageUrl: string;
  sourceHost: string;
  width?: number;
  height?: number;
}

const WATERMARK_STOCK_DOMAINS = [
  "shutterstock.com",
  "istockphoto.com",
  "dreamstime.com",
  "123rf.com",
  "depositphotos.com",
  "alamy.com",
  "vecteezy.com",
  "gettyimages.com",
];

function extractHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

function isDisallowedStockImage(url: string): boolean {
  const lower = url.toLowerCase();
  if (lower.endsWith(".svg") || lower.includes("format=svg")) return true;
  return WATERMARK_STOCK_DOMAINS.some((domain) => lower.includes(domain));
}

const IMAGE_GENERIC_TOKENS = new Set([
  "vino", "vinos", "wine", "wines", "vinho", "vinhos", "botella", "botellas", "bottle",
  "tinto", "blanco", "rosado", "rose", "espumante", "dulce", "malbec", "cabernet",
  "sauvignon", "franc", "chardonnay", "torrontes", "syrah", "merlot", "pinot", "noir",
  "bonarda", "blend", "corte", "reserva", "gran", "estate", "bodega", "bodegas",
  "finca", "vina", "vinedo", "argentina", "argentino", "mendoza", "salta", "patagonia",
  "san", "juan", "valle", "uco", "de", "del", "la", "el", "los", "las", "con", "sin",
  "para", "por", "en", "un", "una", "al", "ml", "cc", "750", "750ml", "750cc", "1500",
]);

const SPANISH_STOPWORDS = new Set([
  "de", "del", "la", "el", "los", "las", "con", "sin", "para", "por", "en", "un", "una", "al", "lo", "es", "se", "su",
]);

const WINE_CONTEXT_REGEX =
  /\b(vino|vinos|wine|wines|vinho|vinhos|malbec|cabernet|merlot|syrah|shiraz|chardonnay|torrontes|sauvignon|pinot|rose|rosado|tinto|blanco|espumante|champagne|brut|botella|bottle|vinoteca|bodega|winery|vivino|descorchados|750ml|750cc|1500cc|magnum|cosecha|vintage|blend|crianza|cepa|varietal|enoteca|vineria|licoreria|organico)\b/i;

const NEWS_OR_SOCIAL_HOSTS = [
  "pinterest.",
  "facebook.com",
  "fbsbx.com",
  "instagram.com",
  "youtube.com",
  "youtu.be",
  "tiktok.com",
  "twitter.com",
  "x.com",
  "reddit.com",
  "ambito.com",
  "infobae.com",
  "clarin.com",
  "lanacion.com",
  "cronista.com",
  "economis.com.ar",
  "diariodecultura.com.ar",
];

const WINE_STORE_BOOST_HOSTS = [
  "espaciovino.com.ar",
  "bebiendoestrellas.com.ar",
  "enotek.com.ar",
  "ligier.com.ar",
  "vinosdelnorte.com.ar",
  "vivino.com",
  "mercadolibre.com",
  "frappera.com",
  "soloporgusto.com",
  "vinomanos.com",
];

let googleGroundingCooldownUntil = 0;

function normalizeForImageMatch(text: string): string {
  return (text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isLikelyVintageYear(token: string): boolean {
  if (!/^\d{4}$/.test(token)) return false;
  const n = Number(token);
  return n >= 1985 && n <= 2030;
}

function extractCoreIdentityTokens(text: string): string[] {
  const tokens = normalizeForImageMatch(text).split(" ").filter(Boolean);
  const specific = Array.from(
    new Set(
      tokens.filter((t) => {
        if (SPANISH_STOPWORDS.has(t) || IMAGE_GENERIC_TOKENS.has(t)) return false;
        if (isLikelyVintageYear(t)) return false;
        // Keep 2-char brand codes like DV, RD, 45 or numeric brands like 1884, 1919
        if (/^\d{2,4}$/.test(t)) return true;
        return t.length >= 2;
      })
    )
  );
  if (specific.length > 0) return specific;
  // Fallback: if query consists only of generic wine words (e.g. "Gran Reserva Malbec"), keep them all
  return Array.from(
    new Set(
      tokens.filter(
        (t) =>
          t.length >= 2 &&
          !SPANISH_STOPWORDS.has(t) &&
          t !== "vino" &&
          t !== "vinos" &&
          t !== "wine" &&
          t !== "wines" &&
          t !== "botella" &&
          !isLikelyVintageYear(t)
      )
    )
  );
}

async function fetchBingImageCandidates(query: string): Promise<ImageSearchCandidate[]> {
  const url = `https://www.bing.com/images/async?q=${encodeURIComponent(query)}&first=1&count=35&adlt=moderate`;
  const res = await fetch(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
      "Accept-Language": "es-AR,es;q=0.9,en;q=0.8",
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    },
    signal: AbortSignal.timeout(7000),
  });

  if (!res.ok) return [];
  const html = await res.text();
  const $ = cheerio.load(html);
  const candidates: ImageSearchCandidate[] = [];
  const seenUrls = new Set<string>();

  $("a.iusc").each((idx, el) => {
    if (candidates.length >= 30) return;
    const rawMeta = $(el).attr("m");
    if (!rawMeta) return;
    try {
      const data = JSON.parse(rawMeta) as {
        murl?: string;
        turl?: string;
        purl?: string;
        t?: string;
        w?: number;
        h?: number;
      };
      const rawImageUrl = (data.murl || "").trim();
      const rawThumbUrl = (data.turl || rawImageUrl).trim();
      if (!rawImageUrl.startsWith("http")) return;
      if (isDisallowedStockImage(rawImageUrl)) return;

      const hrefAttr = $(el).attr("href") || "";
      const expwMatch = hrefAttr.match(/[?&]expw=(\d+)/);
      const exphMatch = hrefAttr.match(/[?&]exph=(\d+)/);
      const width = typeof data.w === "number" ? data.w : expwMatch ? Number(expwMatch[1]) : undefined;
      const height = typeof data.h === "number" ? data.h : exphMatch ? Number(exphMatch[1]) : undefined;

      if (width && width < 70) return;
      if (height && height < 110) return;
      if (width && height && width * height < 20000) return;
      // Reject ultra-wide horizontal editorial/collage banners
      if (width && height && width > height * 2.3) return;

      const isFbsbx = rawImageUrl.includes("lookaside.fbsbx.com");
      const imageUrl = isFbsbx && rawThumbUrl.startsWith("http") ? rawThumbUrl : rawImageUrl;
      const thumbUrl = rawThumbUrl.startsWith("http") ? rawThumbUrl : imageUrl;

      const dedupeKey = imageUrl.split("?")[0].toLowerCase();
      if (seenUrls.has(dedupeKey)) return;
      seenUrls.add(dedupeKey);

      const pageUrl = (data.purl || "").trim();
      const sourceHost = extractHost(pageUrl || rawImageUrl);
      const rawTitle = (data.t || $(el).attr("aria-label") || query).trim();

      candidates.push({
        id: `img-${idx}-${candidates.length}`,
        title: rawTitle.replace(/\s+/g, " ").slice(0, 120),
        imageUrl,
        thumbUrl,
        pageUrl,
        sourceHost,
        width,
        height,
      });
    } catch {
      // Ignore malformed result metadata
    }
  });

  return candidates;
}

async function fetchDuckDuckGoImageCandidates(query: string): Promise<ImageSearchCandidate[]> {
  try {
    const pageRes = await fetch(
      `https://duckduckgo.com/?q=${encodeURIComponent(query)}&iax=images&ia=images`,
      {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        },
        signal: AbortSignal.timeout(5500),
      }
    );
    if (!pageRes.ok) return [];
    const pageHtml = await pageRes.text();
    const vqdMatch = pageHtml.match(/vqd=["']?([^"&']+)/);
    if (!vqdMatch?.[1]) return [];

    const apiRes = await fetch(
      `https://duckduckgo.com/i.js?l=ar-es&o=json&q=${encodeURIComponent(
        query
      )}&vqd=${encodeURIComponent(vqdMatch[1])}&f=,,,,,&p=1`,
      {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
          Referer: "https://duckduckgo.com/",
        },
        signal: AbortSignal.timeout(5500),
      }
    );
    if (!apiRes.ok) return [];
    const data = (await apiRes.json()) as {
      results?: Array<{
        title?: string;
        image?: string;
        thumbnail?: string;
        url?: string;
        width?: number;
        height?: number;
      }>;
    };

    const out: ImageSearchCandidate[] = [];
    for (const [idx, item] of (data.results || []).entries()) {
      const rawImageUrl = (item.image || "").trim();
      const rawThumbUrl = (item.thumbnail || rawImageUrl).trim();
      if (!rawImageUrl.startsWith("http") || isDisallowedStockImage(rawImageUrl)) continue;
      if (typeof item.width === "number" && item.width > 0 && item.width < 70) continue;
      if (typeof item.height === "number" && item.height > 0 && item.height < 110) continue;
      if (
        typeof item.width === "number" &&
        typeof item.height === "number" &&
        item.width > 0 &&
        item.height > 0 &&
        (item.width * item.height < 20000 || item.width > item.height * 2.3)
      ) {
        continue;
      }

      const isFbsbx = rawImageUrl.includes("lookaside.fbsbx.com");
      const imageUrl = isFbsbx && rawThumbUrl.startsWith("http") ? rawThumbUrl : rawImageUrl;
      const pageUrl = (item.url || "").trim();
      out.push({
        id: `ddg-${idx}`,
        title: (item.title || query).replace(/\s+/g, " ").slice(0, 120),
        imageUrl,
        thumbUrl: rawThumbUrl.startsWith("http") ? rawThumbUrl : imageUrl,
        pageUrl,
        sourceHost: extractHost(pageUrl || rawImageUrl),
        width: item.width,
        height: item.height,
      });
      if (out.length >= 35) break;
    }
    return out;
  } catch {
    return [];
  }
}

function extractImagesFromHtmlPage(
  html: string,
  baseUrl: string,
  fallbackTitle: string
): Array<{ imageUrl: string; title: string }> {
  const $ = cheerio.load(html);
  const origin = new URL(baseUrl).origin;
  const pageTitle =
    $('meta[property="og:title"]').attr("content")?.trim() ||
    $("title").text().trim() ||
    fallbackTitle;

  const urls: string[] = [];
  const pushUrl = (raw?: string | null) => {
    if (!raw) return;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("data:")) return;
    const abs = absolutizeUrl(trimmed, origin);
    if (abs.startsWith("http") && !isDisallowedStockImage(abs)) {
      urls.push(abs);
    }
  };

  pushUrl($('meta[property="og:image:secure_url"]').attr("content"));
  pushUrl($('meta[property="og:image"]').attr("content"));
  pushUrl($('meta[name="twitter:image"]').attr("content"));
  pushUrl($('link[rel="image_src"]').attr("href"));

  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).html();
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as unknown;
      const walk = (node: unknown) => {
        if (!node || typeof node !== "object") return;
        if (Array.isArray(node)) {
          node.forEach(walk);
          return;
        }
        const obj = node as Record<string, unknown>;
        if (typeof obj.image === "string") pushUrl(obj.image);
        else if (Array.isArray(obj.image)) {
          obj.image.forEach((im) => {
            if (typeof im === "string") pushUrl(im);
            else if (im && typeof im === "object" && typeof (im as { url?: unknown }).url === "string") {
              pushUrl((im as { url: string }).url);
            }
          });
        } else if (obj.image && typeof obj.image === "object" && typeof (obj.image as { url?: unknown }).url === "string") {
          pushUrl((obj.image as { url: string }).url);
        }
        if (obj["@graph"]) walk(obj["@graph"]);
      };
      walk(parsed);
    } catch {
      // Ignore malformed JSON-LD
    }
  });

  $("img").each((_, el) => {
    if (urls.length >= 6) return;
    const src =
      $(el).attr("data-zoom-image") ||
      $(el).attr("data-src") ||
      $(el).attr("src") ||
      "";
    if (!src) return;
    if (/logo|icon|sprite|avatar|banner|payment|mercadopago|visa|mastercard|placeholder/i.test(src)) {
      return;
    }
    pushUrl(src);
  });

  const seen = new Set<string>();
  const out: Array<{ imageUrl: string; title: string }> = [];
  for (const u of urls) {
    const key = u.split("?")[0].toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ imageUrl: u, title: pageTitle });
  }
  return out.slice(0, 3);
}

async function fetchGoogleGroundedProductImages(
  query: string,
  searchMode: "wine" | "beer" | "spirit" | "general" = "wine"
): Promise<ImageSearchCandidate[]> {
  if (!process.env.GEMINI_API_KEY || Date.now() < googleGroundingCooldownUntil) {
    return [];
  }
  try {
    const ai = getAiClient();
    const promptHint =
      searchMode === "wine"
        ? `Tiendas o fichas con foto del vino "${query}".`
        : `Tiendas o fichas con foto del producto "${query}".`;
    const resp = await ai.models.generateContent({
      model: "gemini-3.1-flash-lite",
      contents: promptHint,
      config: {
        tools: [{ googleSearch: {} }],
        thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
        abortSignal: AbortSignal.timeout(9000),
      },
    });
    const metadata = resp.candidates?.[0]?.groundingMetadata as
      | { groundingChunks?: Array<{ web?: { uri?: string; title?: string } }> }
      | undefined;
    const chunks = (metadata?.groundingChunks || [])
      .filter((c) => c.web?.uri && c.web.uri.startsWith("http"))
      .slice(0, 8);

    if (chunks.length === 0) return [];

    const fetched = await Promise.all(
      chunks.map(async (chunk, idx): Promise<ImageSearchCandidate[]> => {
        const pageUrl = chunk.web?.uri || "";
        const outcome = await fetchHtmlWithStatus(pageUrl, 4500);
        if (!outcome.ok || !outcome.html) return [];
        const finalUrl = outcome.finalUrl || pageUrl;
        const extracted = extractImagesFromHtmlPage(
          outcome.html,
          finalUrl,
          chunk.web?.title || query
        );
        return extracted.map((img, subIdx) => ({
          id: `gg-${idx}-${subIdx}`,
          title: img.title.replace(/\s+/g, " ").slice(0, 120),
          imageUrl: img.imageUrl,
          thumbUrl: img.imageUrl,
          pageUrl: finalUrl,
          sourceHost: extractHost(finalUrl),
        }));
      })
    );

    return fetched.flat();
  } catch (err) {
    const info = isQuotaOrModelError(err);
    if (info.isQuota) {
      googleGroundingCooldownUntil = Date.now() + 5 * 60 * 1000;
    }
    return [];
  }
}

function hasExactWord(haystack: string, token: string): boolean {
  if (token.length <= 2) {
    return new RegExp(`(?:^|\\s)${token}(?:$|\\s)`).test(haystack);
  }
  return haystack.includes(token);
}

const SPIRIT_BEVERAGE_REGEX =
  /\b(whiskey|whisky|bourbon|scotch|vodka|gin|ginebra|london dry|tequila|mezcal|fernet|aperitivo|campari|aperol|cynar|gancia|vermouth|vermut|cinzano|carpano|cognac|conac|brandy|armagnac|rum|ron|cachaca|grappa|pisco|amaro|licor|liqueur|baileys|amarula|jagermeister|limoncello|cointreau|sambuca|triple sec|destilado|destilados|spirit|spirits|single malt)\b/i;

const BEER_CONFLICT_REGEX =
  /\b(cerveza|cervezas|beer|ale|ipa|apa|lager|stout|pilsner|porter|weisse|weissbier)\b/i;

const VALID_BEVERAGE_TYPES = [
  "Tinto",
  "Blanco",
  "Rosado",
  "Espumante",
  "Dulce",
  "Vermut",
  "Aperitivo",
  "Cerveza",
  "Whisky",
  "Gin",
  "Vodka",
  "Ron",
  "Tequila",
  "Cognac",
  "Licor",
  "Destilado",
  "Gaseosas",
  "Aguas",
  "Snacks",
  "Quesos",
  "Salames",
  "Galletitas",
  "Alfajores",
  "Chocolates",
  "Conservas",
  "Hielo",
  "Congelados",
  "Tabacos",
  "Filtros",
  "Papelillos",
  "Habanos",
  "Otro",
] as const;

const WINE_ONLY_CATEGORY_SET = new Set<string>([
  "Tinto",
  "Blanco",
  "Rosado",
  "Espumante",
  "Dulce",
  "Vermut",
]);

const SPIRIT_BEER_CATEGORY_SET = new Set<string>([
  "Aperitivo",
  "Cerveza",
  "Whisky",
  "Gin",
  "Vodka",
  "Ron",
  "Tequila",
  "Cognac",
  "Licor",
  "Destilado",
]);

const NON_WINE_CATEGORY_SET = new Set<string>([
  ...SPIRIT_BEER_CATEGORY_SET,
  "Gaseosas",
  "Aguas",
  "Snacks",
  "Quesos",
  "Salames",
  "Galletitas",
  "Alfajores",
  "Chocolates",
  "Conservas",
  "Hielo",
  "Congelados",
  "Tabacos",
  "Filtros",
  "Papelillos",
  "Habanos",
  "Otro",
]);

function resolveImageSearchMode(
  tipo: string,
  textHint: string
): "wine" | "beer" | "spirit" | "general" {
  const cleanTipo = (tipo || "").trim();
  if (cleanTipo === "Cerveza" || BEER_CONFLICT_REGEX.test(textHint)) {
    return "beer";
  }
  if (SPIRIT_BEER_CATEGORY_SET.has(cleanTipo) || SPIRIT_BEVERAGE_REGEX.test(textHint)) {
    return "spirit";
  }
  if (WINE_ONLY_CATEGORY_SET.has(cleanTipo)) {
    return "wine";
  }
  if (cleanTipo && NON_WINE_CATEGORY_SET.has(cleanTipo)) {
    return "general";
  }
  // Custom non-wine categories when no explicit wine keywords appear
  if (
    cleanTipo &&
    !WINE_ONLY_CATEGORY_SET.has(cleanTipo) &&
    !WINE_CONTEXT_REGEX.test(textHint)
  ) {
    return "general";
  }
  return "wine";
}

function normalizeBeverageCategory(rawTipo: string, contextText = ""): string {
  const cleanRaw = (rawTipo || "").trim();
  const normalizedRaw = cleanRaw
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

  const exact = VALID_BEVERAGE_TYPES.find(
    (c) =>
      c.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "") ===
      normalizedRaw
  );
  if (exact && exact !== "Destilado" && exact !== "Otro") {
    return exact;
  }

  const combined = `${normalizedRaw} ${(contextText || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")}`;

  if (/\b(whisky|whiskey|scotch|bourbon|single malt)\b/.test(combined)) return "Whisky";
  if (/\b(gin|ginebra|london dry)\b/.test(combined)) return "Gin";
  if (/\b(vodka)\b/.test(combined)) return "Vodka";
  if (/\b(ron|rum|cachaca)\b/.test(combined)) return "Ron";
  if (/\b(tequila|mezcal)\b/.test(combined)) return "Tequila";
  if (/\b(cognac|conac|brandy|armagnac)\b/.test(combined)) return "Cognac";
  if (/\b(vermut|vermouth|cinzano|carpano|martini rosso|martini bianco)\b/.test(combined)) return "Vermut";
  if (/\b(fernet|aperitivo|campari|aperol|cynar|gancia|amaro)\b/.test(combined)) return "Aperitivo";
  if (/\b(cerveza|cervezas|beer|ipa|apa|lager|stout|pilsner|porter|weisse|weissbier)\b/.test(combined)) return "Cerveza";
  if (/\b(licor|liqueur|baileys|amarula|jagermeister|limoncello|cointreau|sambuca|triple sec)\b/.test(combined)) return "Licor";
  if (/\b(destilado|destilados|grappa|pisco|spirit|spirits)\b/.test(combined)) return "Destilado";
  if (/\b(gaseosa|gaseosas|coca|pepsi|sprite|fanta|seven up|7up|pomelo|tonica)\b/.test(combined)) return "Gaseosas";
  if (/\b(agua|aguas|mineral|soda|villavicencio|eco de los andes)\b/.test(combined)) return "Aguas";
  if (/\b(galletita|galletitas|galleta|galletas|cracker|crackers|biscotti|cantuccini|grissini|grisines|cremoso|oreo|pepitos|tostadas|bizcocho)\b/.test(combined)) return "Galletitas";
  if (/\b(alfajor|alfajores)\b/.test(combined)) return "Alfajores";
  if (/\b(chocolate|chocolates|bombon|bombones|tableta)\b/.test(combined)) return "Chocolates";
  if (/\b(snack|snacks|papas|lays|doritos|cheetos|mani|nachos|palitos|chizitos)\b/.test(combined)) return "Snacks";
  if (/\b(queso|quesos|provoleta|parmesano|reggianito|rodambo|roquefort|brie|camembert)\b/.test(combined)) return "Quesos";
  if (/\b(salame|salames|salamin|salamines|longaniza|fuet|bondiola|jamon|fiambre)\b/.test(combined)) return "Salames";
  if (/\b(conserva|conservas|aceitunas|escabeche|pickles|berberechos|atun|pate|pasta|pastas|spaghetti|penne|fusilli|paccheri|fideo|fideos|salsa|salsas|pesto|passata|pomodoro|bolognesa|napoletana|aceite|oliva|aceto|vinagre)\b/.test(combined)) return "Conservas";
  if (/\b(hielo|rolito)\b/.test(combined)) return "Hielo";
  if (/\b(congelado|congelados|freezer|hamburguesa|nuggets|empanada)\b/.test(combined)) return "Congelados";
  if (/\b(tabaco|tabacos|cerrito|pueblo|sasso)\b/.test(combined)) return "Tabacos";
  if (/\b(filtro|filtros|boquilla)\b/.test(combined)) return "Filtros";
  if (/\b(papelillo|papelillos|seda|sedas|ocb|raw)\b/.test(combined)) return "Papelillos";
  if (/\b(habano|habanos|puro|puros|cigarro|cigarros)\b/.test(combined)) return "Habanos";
  if (exact) return exact;
  if (/\b(espumante|champagne|champana|brut nature|extra brut|demi sec|prosecco|spumante|spritz|cava|sparkling)\b/.test(combined)) return "Espumante";
  if (/\b(rose|rosado|rosada|rosato)\b/.test(combined)) return "Rosado";
  if (/\b(tardio|dulce|sweet|cosecha tardia|oporto|port|jerez|sherry|moscato)\b/.test(combined)) return "Dulce";
  if (/\b(blanco|chardonnay|sauvignon blanc|torrontes|viognier|semillon|pinot grigio|chenin|riesling|gewurztraminer|moscatel|trebbiano|pecorino)\b/.test(combined)) return "Blanco";
  if (/\b(tinto|malbec|cabernet|merlot|syrah|pinot noir|bonarda|tempranillo|tannat|petit verdot|sangiovese|montepulciano|carmenere|criolla)\b/.test(combined)) return "Tinto";

  return /\b(vino|wine|bodega|cosecha|doc|igt|750 ml|375 ml)\b/.test(combined) ? "Tinto" : "Otro";
}

const VARIETAL_CONFLICT_TERMS = [
  "malbec",
  "cabernet",
  "merlot",
  "syrah",
  "pinot",
  "bonarda",
  "chardonnay",
  "sauvignon",
  "torrontes",
  "rosado",
  "rose",
  "blancas",
  "blanco",
  "tintas",
  "tinto",
  "espumante",
];

function filterAndRankImageCandidates(
  candidates: ImageSearchCandidate[],
  rawQuery: string,
  extraIdentityText: string,
  options: {
    mode?: "wine" | "beer" | "spirit" | "general";
    allowSpirits?: boolean;
    allowBeer?: boolean;
  } = {}
): ImageSearchCandidate[] {
  const searchMode = options.mode || "wine";
  const queryCoreTokens = extractCoreIdentityTokens(rawQuery);
  const extraCoreTokens = extractCoreIdentityTokens(extraIdentityText);
  const effectiveCore = queryCoreTokens.length > 0 ? queryCoreTokens : extraCoreTokens;

  const allQueryTokens = normalizeForImageMatch(rawQuery)
    .split(" ")
    .filter(
      (t) =>
        t.length >= 2 &&
        !SPANISH_STOPWORDS.has(t) &&
        t !== "vino" &&
        t !== "wine" &&
        t !== "botella"
    );

  const requestedVarietalTokens = allQueryTokens.filter((t) =>
    VARIETAL_CONFLICT_TERMS.includes(t)
  );

  const allowSpirits = Boolean(
    options.allowSpirits ||
      searchMode === "spirit" ||
      searchMode === "general" ||
      SPIRIT_BEVERAGE_REGEX.test(rawQuery)
  );
  const queryMentionsBeer = Boolean(
    options.allowBeer ||
      searchMode === "beer" ||
      searchMode === "general" ||
      BEER_CONFLICT_REGEX.test(rawQuery)
  );

  const runPass = (strict: boolean) => {
    const seen = new Set<string>();
    const prelim: Array<{
      item: ImageSearchCandidate;
      score: number;
      titleCoreHits: number;
      anyCoreHits: number;
    }> = [];

    for (const item of candidates) {
      const dedupeKey = item.imageUrl.split("?")[0].toLowerCase();
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      if (item.sourceHost.includes("pinterest.") || item.sourceHost.includes("tiktok.com")) {
        continue;
      }

      const titleHay = normalizeForImageMatch(item.title);
      const urlHay = normalizeForImageMatch(item.imageUrl);
      const fullHay = normalizeForImageMatch(`${item.title} ${item.imageUrl} ${item.pageUrl}`);

      const titleCoreHits = effectiveCore.filter((t) => hasExactWord(titleHay, t)).length;
      const urlCoreHits = effectiveCore.filter((t) => hasExactWord(urlHay, t)).length;
      const anyCoreHits = effectiveCore.filter((t) => hasExactWord(fullHay, t)).length;

      if (effectiveCore.length > 0 && anyCoreHits === 0) {
        continue;
      }

      const candidateText = `${item.title} ${item.imageUrl} ${item.pageUrl}`;
      if (strict && searchMode === "wine") {
        if (!queryMentionsBeer && BEER_CONFLICT_REGEX.test(candidateText)) {
          continue;
        }
        if (!allowSpirits && SPIRIT_BEVERAGE_REGEX.test(candidateText)) {
          continue;
        }
        const hasBeverageSignal =
          WINE_CONTEXT_REGEX.test(candidateText) ||
          WINE_STORE_BOOST_HOSTS.some((h) => item.sourceHost.includes(h));
        if (!hasBeverageSignal && !(effectiveCore.length >= 2 && titleCoreHits >= 2)) {
          continue;
        }
      }

      const secondaryHits = allQueryTokens.filter((t) => hasExactWord(titleHay, t)).length;
      const secondaryUrlHits = allQueryTokens.filter((t) => hasExactWord(urlHay, t)).length;
      const isNewsOrSocial = NEWS_OR_SOCIAL_HOSTS.some((h) => item.sourceHost.includes(h));
      const isWineStore = WINE_STORE_BOOST_HOSTS.some((h) => item.sourceHost.includes(h));
      const isEcommerceUrl = /\/(producto|productos|product|products|wine|vino|item|p|up\/ML)\b/i.test(
        item.pageUrl
      );
      const isThumbnailCdn = item.imageUrl.includes("mm.bing.net/th");

      let varietalAdjust = 0;
      if (requestedVarietalTokens.length > 0) {
        const matchedReq = requestedVarietalTokens.filter((v) => hasExactWord(fullHay, v)).length;
        varietalAdjust += matchedReq * 90;
        if (matchedReq === 0) {
          const hasConflictingVarietal = VARIETAL_CONFLICT_TERMS.some(
            (v) => !requestedVarietalTokens.includes(v) && hasExactWord(titleHay, v)
          );
          if (hasConflictingVarietal) varietalAdjust -= 110;
        }
      }

      let aspectBonus = 0;
      if (item.width && item.height) {
        const ratio = item.height / item.width;
        if (ratio >= 0.85) aspectBonus = 45;
        else if (ratio < 0.6) aspectBonus = -45;
      }

      const score =
        titleCoreHits * 150 +
        urlCoreHits * 65 +
        anyCoreHits * 35 +
        secondaryHits * 75 +
        secondaryUrlHits * 35 +
        varietalAdjust +
        (isWineStore ? 55 : 0) +
        (isEcommerceUrl ? 35 : 0) +
        aspectBonus +
        (isNewsOrSocial ? -75 : 15) +
        (isThumbnailCdn ? -15 : 10);

      prelim.push({ item, score, titleCoreHits, anyCoreHits });
    }

    let finalPool = prelim;
    if (strict && effectiveCore.length >= 2) {
      const multiMatches = prelim.filter((p) => p.anyCoreHits >= 2);
      if (multiMatches.length >= 2) {
        finalPool = multiMatches;
      }
    }

    finalPool.sort((a, b) => b.score - a.score);
    return finalPool.slice(0, 10).map((s, idx) => ({
      ...s.item,
      id: `${s.item.id}-${idx}`,
    }));
  };

  const strictResults = runPass(true);
  if (strictResults.length >= 3 || candidates.length === 0) {
    return strictResults;
  }

  const relaxedResults = runPass(false);
  if (strictResults.length === 0) return relaxedResults;
  const seenStrict = new Set(strictResults.map((x) => x.imageUrl.split("?")[0].toLowerCase()));
  const merged = [...strictResults];
  for (const r of relaxedResults) {
    const key = r.imageUrl.split("?")[0].toLowerCase();
    if (!seenStrict.has(key)) {
      seenStrict.add(key);
      merged.push(r);
    }
    if (merged.length >= 10) break;
  }
  return merged;
}

async function searchProductImageOptions(
  primaryQuery: string,
  options: {
    hasExplicitQuery?: boolean;
    nombre?: string;
    bodega?: string;
    varietal?: string;
    cosecha?: string;
    tipo?: string;
    fast?: boolean;
  } = {}
): Promise<ImageSearchCandidate[]> {
  const cseKey = process.env.GOOGLE_CSE_API_KEY;
  const cseCx = process.env.GOOGLE_CSE_CX;

  if (cseKey && cseCx) {
    try {
      const cseUrl = `https://www.googleapis.com/customsearch/v1?key=${encodeURIComponent(
        cseKey
      )}&cx=${encodeURIComponent(cseCx)}&q=${encodeURIComponent(
        primaryQuery
      )}&searchType=image&num=10&safe=active`;
      const cseRes = await fetch(cseUrl, { signal: AbortSignal.timeout(6500) });
      if (cseRes.ok) {
        const cseJson = (await cseRes.json()) as {
          items?: Array<{
            title?: string;
            link?: string;
            image?: {
              thumbnailLink?: string;
              contextLink?: string;
              width?: number;
              height?: number;
            };
          }>;
        };
        const cseItems = (cseJson.items || [])
          .filter((item) => item.link && item.link.startsWith("http"))
          .slice(0, 10)
          .map((item, idx) => ({
            id: `cse-${idx}`,
            title: (item.title || primaryQuery).slice(0, 120),
            imageUrl: item.link || "",
            thumbUrl: item.image?.thumbnailLink || item.link || "",
            pageUrl: item.image?.contextLink || "",
            sourceHost: extractHost(item.image?.contextLink || item.link || ""),
            width: item.image?.width,
            height: item.image?.height,
          }));
        if (cseItems.length > 0) return cseItems;
      }
    } catch {
      // Fall through to web image search
    }
  }

  const combinedHint = `${primaryQuery} ${options.varietal || ""} ${options.nombre || ""}`;
  const searchMode = resolveImageSearchMode(options.tipo || "", combinedHint);
  const isBeerRequest = searchMode === "beer";
  const isSpiritRequest = searchMode === "spirit" || isBeerRequest;

  const coreTokens = extractCoreIdentityTokens(primaryQuery);
  const allTokens = normalizeForImageMatch(primaryQuery)
    .split(" ")
    .filter(
      (t) =>
        t.length >= 2 &&
        !SPANISH_STOPWORDS.has(t) &&
        t !== "vino" &&
        t !== "wine" &&
        t !== "botella"
    );

  const asciiNatural = normalizeForImageMatch(primaryQuery);
  const quotedBrand = coreTokens
    .slice(0, 2)
    .map((t) => `"${t}"`)
    .join(" ");
  const remainingTokens = allTokens
    .filter((t) => !coreTokens.slice(0, 2).includes(t))
    .slice(0, 5)
    .join(" ");
  const conciseStructured = dedupeWords(
    [options.bodega || "", options.nombre || "", options.varietal || ""].filter(Boolean).join(" ")
  );

  const modeSuffix =
    searchMode === "wine" ? "vino" : searchMode === "spirit" ? "botella" : "";

  const searchQueries = Array.from(
    new Set(
      [
        primaryQuery.trim(),
        asciiNatural !== primaryQuery.toLowerCase().trim()
          ? `${asciiNatural}${modeSuffix && !asciiNatural.includes(modeSuffix) ? ` ${modeSuffix}` : ""}`.trim()
          : "",
        quotedBrand
          ? `${quotedBrand} ${remainingTokens}${modeSuffix && !asciiNatural.includes(modeSuffix) ? ` ${modeSuffix}` : ""}`.trim()
          : "",
        conciseStructured && conciseStructured.toLowerCase() !== primaryQuery.toLowerCase().trim()
          ? `${conciseStructured}${modeSuffix && !normalizeForImageMatch(conciseStructured).includes(modeSuffix) ? ` ${modeSuffix}` : ""}`.trim()
          : "",
      ].filter(Boolean)
    )
  );

  const storeFallbackQuery = options.hasExplicitQuery
    ? primaryQuery
    : dedupeWords([options.bodega || "", options.nombre || ""].filter(Boolean).join(" "));

  const activeBingQueries = options.fast ? searchQueries.slice(0, 1) : searchQueries.slice(0, 3);

  const [bingBatches, ddgParallel, storeRes] = await Promise.all([
    Promise.all(
      activeBingQueries.map((q) =>
        fetchBingImageCandidates(q).catch(() => [] as ImageSearchCandidate[])
      )
    ),
    options.fast
      ? Promise.resolve([] as ImageSearchCandidate[])
      : fetchDuckDuckGoImageCandidates(searchQueries[0] || primaryQuery).catch(
          () => [] as ImageSearchCandidate[]
        ),
    options.fast || searchMode !== "wine"
      ? Promise.resolve({
          matches: [] as ServerStoreMatch[],
          unavailableSources: [] as UnavailableSource[],
        })
      : searchArgentineStores(storeFallbackQuery || primaryQuery, [primaryQuery], {
          allowAiFallback: false,
        }).catch(() => ({
          matches: [] as ServerStoreMatch[],
          unavailableSources: [] as UnavailableSource[],
        })),
  ]);

  const filteredStores = filterAndRankMatches(storeRes.matches, {
    nombre: options.hasExplicitQuery ? "" : options.nombre || "",
    bodega: options.hasExplicitQuery ? "" : options.bodega || "",
    varietal: options.hasExplicitQuery ? "" : options.varietal || "",
    region: "",
    query: primaryQuery,
  });

  const storeImageCandidates: ImageSearchCandidate[] = filteredStores
    .filter((m) => m.imagenUrl && m.imagenUrl.startsWith("http"))
    .slice(0, 6)
    .map((m, idx) => ({
      id: `store-${idx}`,
      title: m.titulo,
      imageUrl: m.imagenUrl,
      thumbUrl: m.imagenUrl,
      pageUrl: m.productoUrl,
      sourceHost: m.fuente,
    }));

  let combinedCandidates = [
    ...storeImageCandidates,
    ...bingBatches.flat(),
    ...ddgParallel,
  ];

  const extraIdentity = options.hasExplicitQuery
    ? ""
    : [options.bodega, options.nombre].filter(Boolean).join(" ");

  let ranked = filterAndRankImageCandidates(combinedCandidates, primaryQuery, extraIdentity, {
    mode: searchMode,
    allowSpirits: isSpiritRequest,
    allowBeer: isBeerRequest,
  });

  if (options.fast && ranked.length < 1) {
    const ddgFallback = await fetchDuckDuckGoImageCandidates(
      searchQueries[0] || primaryQuery
    ).catch(() => [] as ImageSearchCandidate[]);
    if (ddgFallback.length > 0) {
      combinedCandidates = [...combinedCandidates, ...ddgFallback];
      ranked = filterAndRankImageCandidates(combinedCandidates, primaryQuery, extraIdentity, {
        mode: searchMode,
        allowSpirits: isSpiritRequest,
        allowBeer: isBeerRequest,
      });
    }
  }

  // Call Gemini Google Grounding when free scrapers returned fewer than 4 images
  if (!options.fast && ranked.length < 4) {
    const googleGrounded = await fetchGoogleGroundedProductImages(
      primaryQuery,
      searchMode
    ).catch(() => [] as ImageSearchCandidate[]);
    if (googleGrounded.length > 0) {
      combinedCandidates = [...combinedCandidates, ...googleGrounded];
      ranked = filterAndRankImageCandidates(combinedCandidates, primaryQuery, extraIdentity, {
        mode: searchMode,
        allowSpirits: isSpiritRequest,
        allowBeer: isBeerRequest,
      });
    }
  }

  return ranked.slice(0, options.fast ? 4 : 10);
}

function safeParseImportedListJson(rawText: string): {
  items?: Array<Record<string, unknown>>;
  truncated?: boolean;
} {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  if (!cleaned) return { items: [], truncated: false };

  try {
    const parsed = JSON.parse(cleaned) as { items?: Array<Record<string, unknown>> };
    return { items: parsed.items || [], truncated: false };
  } catch {
    // Recover complete item objects if response was truncated on a very large PDF
    const itemsIdx = cleaned.indexOf('"items"');
    const arrStart = itemsIdx >= 0 ? cleaned.indexOf("[", itemsIdx) : cleaned.indexOf("[");
    if (arrStart < 0) return { items: [], truncated: true };

    const recovered: Array<Record<string, unknown>> = [];
    let depth = 0;
    let inString = false;
    let escaped = false;
    let objStart = -1;

    for (let i = arrStart + 1; i < cleaned.length; i++) {
      const ch = cleaned[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\" && inString) {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (inString) continue;
      if (ch === "{") {
        if (depth === 0) objStart = i;
        depth++;
      } else if (ch === "}") {
        depth--;
        if (depth === 0 && objStart >= 0) {
          try {
            recovered.push(JSON.parse(cleaned.slice(objStart, i + 1)) as Record<string, unknown>);
          } catch {
            // Skip malformed trailing object
          }
          objStart = -1;
        }
      }
    }
    return { items: recovered, truncated: true };
  }
}

async function createAppServer() {
  const app = express();
  app.disable("x-powered-by");
  app.use(securityHeadersMiddleware);
  app.use(express.json({ limit: "30mb" }));

  const requireAuth = createRequireFirebaseAuth(firebaseAppletConfig.projectId);
  const aiRateLimiter = createRateLimiter({
    windowMs: 60_000,
    maxPerUid: 90,
    maxPerIp: 180,
    bucketName: "ia",
  });
  const standardRateLimiter = createRateLimiter({
    windowMs: 60_000,
    maxPerUid: 90,
    maxPerIp: 160,
    bucketName: "api",
  });

  const fsProjectIdEarly = firebaseAppletConfig.projectId;
  const fsDatabaseIdEarly = firebaseAppletConfig.firestoreDatabaseId || "(default)";
  app.use(
    "/api",
    createDeviceAuditMiddleware({
      projectId: fsProjectIdEarly,
      databaseId: fsDatabaseIdEarly,
    })
  );

  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  registerDeviceAuditRoutes(app, requireAuth, standardRateLimiter, {
    projectId: fsProjectIdEarly,
    databaseId: fsDatabaseIdEarly,
  });

  // 6-hour in-memory cache for repeated store & image queries (saves tokens and latency)
  const RESPONSE_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
  const MAX_RESPONSE_CACHE_ENTRIES = 400;
  const enrichResponseCache = new Map<
    string,
    {
      expiresAt: number;
      payload: {
        query: string;
        matches: ServerStoreMatch[];
        bestMatch: ServerStoreMatch | null;
        unavailableSources: UnavailableSource[];
      };
    }
  >();
  const imageResponseCache = new Map<
    string,
    {
      expiresAt: number;
      payload: {
        query: string;
        images: ImageSearchCandidate[];
      };
    }
  >();

  function setBoundedCache<T>(
    cache: Map<string, { expiresAt: number; payload: T }>,
    key: string,
    payload: T
  ) {
    if (cache.size >= MAX_RESPONSE_CACHE_ENTRIES) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey) cache.delete(oldestKey);
    }
    cache.set(key, { expiresAt: Date.now() + RESPONSE_CACHE_TTL_MS, payload });
  }

  const fsProjectId = firebaseAppletConfig.projectId;
  const fsDatabaseId = firebaseAppletConfig.firestoreDatabaseId || "(default)";

  function extractBearerToken(req: Request): string {
    const authHeader = req.headers.authorization || "";
    const m = authHeader.match(/^Bearer\s+(.+)$/i);
    return m?.[1]?.trim() || "";
  }

  function getArgentinaDateAndMonthKey(): {
    todayIso: string;
    monthKey: string;
    compactMonth: string;
  } {
    try {
      const todayIso = new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/Argentina/Buenos_Aires",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date());
      const monthKey = todayIso.slice(0, 7);
      return { todayIso, monthKey, compactMonth: monthKey.replace("-", "") };
    } catch {
      const now = new Date();
      const y = now.getFullYear();
      const m = String(now.getMonth() + 1).padStart(2, "0");
      const d = String(now.getDate()).padStart(2, "0");
      return { todayIso: `${y}-${m}-${d}`, monthKey: `${y}-${m}`, compactMonth: `${y}${m}` };
    }
  }

  function getDefaultAiLimitForPlan(planId: unknown): number {
    if (planId === "full") return 2500;
    if (planId === "comercio") return 600;
    if (planId === "inicial") return 150;
    if (planId === "trial") return 25;
    return 0;
  }

  interface AiAccessContext {
    ownerUid: string;
    bearerToken: string;
    callerUid: string;
    callerEmail: string;
    isSuperAdmin: boolean;
    monthKey: string;
    usageDocId: string;
    existingUsage: Record<string, unknown> | null;
    currentUsed: number;
    limit: number;
    remaining: number;
  }

  function createHttpError(
    statusCode: number,
    message: string,
    extra: Record<string, unknown> = {}
  ): Error & { statusCode: number; extra: Record<string, unknown> } {
    return Object.assign(new Error(message), { statusCode, extra });
  }

  async function resolveAiServerAccess(
    req: Request,
    options: {
      endpointKind: "label" | "list" | "invoice" | "enrich" | "images";
      unitsNeeded: number;
      checkPdfFeature?: boolean;
      checkPhotoPurchaseFeature?: boolean;
      enforceQuota?: boolean;
    }
  ): Promise<AiAccessContext> {
    const authUser = (req as AuthenticatedRequest).authUser;
    const bearerToken = extractBearerToken(req);
    if (!authUser || !bearerToken) {
      throw createHttpError(401, "Sesión no autenticada.", { code: "UNAUTHENTICATED" });
    }
    const callerEmail = authUser.email.toLowerCase();
    const isSuperAdmin = Boolean(authUser.isSuperAdmin);
    const { todayIso, monthKey, compactMonth } = getArgentinaDateAndMonthKey();

    let ownerUid = authUser.uid.replace(/[^a-zA-Z0-9_-]/g, "");
    if (!isSuperAdmin) {
      const empDoc = await firestoreRestGetDoc({
        projectId: fsProjectId,
        databaseId: fsDatabaseId,
        bearerToken,
        collectionPath: "employeeDirectory",
        docId: callerEmail,
      }).catch(() => ({ exists: false, data: null }));

      if (empDoc.exists && empDoc.data && empDoc.data.cuenta_padre_id) {
        if (empDoc.data.active !== true) {
          throw createHttpError(
            403,
            "Tu cuenta de empleado está pausada por el titular del comercio.",
            { code: "EMPLOYEE_PAUSED" }
          );
        }
        ownerUid = String(empDoc.data.cuenta_padre_id).replace(/[^a-zA-Z0-9_-]/g, "");
        if (options.endpointKind === "invoice") {
          const purPerm = (empDoc.data.granularPermissions as Record<string, Record<string, unknown>> | undefined)?.purchases;
          if (purPerm && purPerm.register === false) {
            throw createHttpError(
              403,
              "Tu usuario no tiene permiso granular para escanear facturas de compra.",
              { code: "PERMISSION_DENIED" }
            );
          }
        }
      }
    }

    if (!ownerUid) {
      throw createHttpError(400, "Identificador de comercio inválido.", { code: "INVALID_TENANT" });
    }

    if (isSuperAdmin) {
      return {
        ownerUid,
        bearerToken,
        callerUid: authUser.uid,
        callerEmail,
        isSuperAdmin: true,
        monthKey,
        usageDocId: `${ownerUid}_${compactMonth}`,
        existingUsage: null,
        currentUsed: 0,
        limit: 999999,
        remaining: 999999,
      };
    }

    const [tenantDoc, globalDoc] = await Promise.all([
      firestoreRestGetDoc({
        projectId: fsProjectId,
        databaseId: fsDatabaseId,
        bearerToken,
        collectionPath: "saasTenants",
        docId: ownerUid,
      }),
      options.checkPdfFeature || options.checkPhotoPurchaseFeature
        ? firestoreRestGetDoc({
            projectId: fsProjectId,
            databaseId: fsDatabaseId,
            bearerToken,
            collectionPath: "saasPlatformConfig",
            docId: "global",
          }).catch(() => ({ exists: false, data: null }))
        : Promise.resolve({ exists: false, data: null }),
    ]);

    if (!tenantDoc.exists || !tenantDoc.data) {
      throw createHttpError(
        403,
        "Tu comercio aún no tiene una licencia habilitada para operar con IA.",
        { code: "TENANT_INACTIVE" }
      );
    }

    const tData = tenantDoc.data;
    if (tData.status !== "active") {
      throw createHttpError(
        403,
        tData.status === "pending"
          ? "Tu cuenta está pendiente de aprobación del administrador."
          : "Tu cuenta se encuentra suspendida temporalmente.",
        { code: "TENANT_INACTIVE" }
      );
    }

    const exp = String(tData.expiresAt || "").trim();
    if (exp && /^\d{4}-\d{2}-\d{2}$/.test(exp) && exp < todayIso) {
      throw createHttpError(
        403,
        `Tu licencia venció el ${exp}. Informá tu transferencia para renovar el servicio.`,
        { code: "TENANT_EXPIRED", expiresAt: exp }
      );
    }

    const mods = (tData.modules as Record<string, unknown> | undefined) || {};
    if ((options.endpointKind === "label" || options.endpointKind === "list") && mods.inventory === false) {
      throw createHttpError(
        403,
        "El módulo Inventario está desactivado para tu comercio.",
        { code: "MODULE_DISABLED" }
      );
    }
    if (options.endpointKind === "invoice" && mods.purchases === false) {
      throw createHttpError(
        403,
        "El módulo Compras está desactivado para tu comercio.",
        { code: "MODULE_DISABLED" }
      );
    }

    const gData = (globalDoc.data as Record<string, unknown> | null) || null;
    if (
      options.checkPdfFeature &&
      (gData?.disablePdfArticleImportGlobal === true || tData.disablePdfArticleImport === true)
    ) {
      throw createHttpError(
        403,
        "La importación de listas PDF/Imagen con IA está deshabilitada para tu comercio. Podés usar Excel/CSV.",
        { code: "FEATURE_DISABLED" }
      );
    }
    if (
      options.checkPhotoPurchaseFeature &&
      (gData?.disablePhotoPurchaseImportGlobal === true || tData.disablePhotoPurchaseImport === true)
    ) {
      throw createHttpError(
        403,
        "La lectura automática de facturas con IA está deshabilitada para tu comercio. Podés cargar la compra manualmente.",
        { code: "FEATURE_DISABLED" }
      );
    }

    const usageDocId = `${ownerUid}_${compactMonth}`;
    const rawLimit = tData.limite_escaneos_mes;
    const limit =
      typeof rawLimit === "number" && Number.isFinite(rawLimit)
        ? Math.max(0, Math.round(rawLimit))
        : getDefaultAiLimitForPlan(tData.planId);

    const usageDoc = await firestoreRestGetDoc({
      projectId: fsProjectId,
      databaseId: fsDatabaseId,
      bearerToken,
      collectionPath: "tenantAiUsage",
      docId: usageDocId,
    }).catch(() => ({ exists: false, data: null }));

    const currentUsed =
      usageDoc.exists && usageDoc.data
        ? Math.max(0, Math.round(Number(usageDoc.data.usedScans) || 0))
        : 0;
    const remaining = Math.max(0, limit - currentUsed);

    if (options.enforceQuota && currentUsed + options.unitsNeeded > limit) {
      throw createHttpError(
        429,
        `Alcanzaste el cupo mensual de ${limit} escaneos IA de tu plan (usados: ${currentUsed}/${limit}). Usá carga manual, código de barras o Excel/CSV, o solicitá ampliación de cupo.`,
        {
          code: "QUOTA_EXCEEDED_MONTHLY",
          usedScans: currentUsed,
          limit,
          remaining,
          monthKey,
        }
      );
    }

    return {
      ownerUid,
      bearerToken,
      callerUid: authUser.uid,
      callerEmail,
      isSuperAdmin: false,
      monthKey,
      usageDocId,
      existingUsage: usageDoc.exists ? usageDoc.data : null,
      currentUsed,
      limit,
      remaining,
    };
  }

  async function recordTenantAiUsage(
    ctx: AiAccessContext,
    delta: { labelScans?: number; listPagesScanned?: number; invoicePagesScanned?: number }
  ): Promise<{ usedScans: number; limit: number; remaining: number; monthKey: string }> {
    const addLabel = Math.max(0, Math.round(delta.labelScans || 0));
    const addList = Math.max(0, Math.round(delta.listPagesScanned || 0));
    const addInvoice = Math.max(0, Math.round(delta.invoicePagesScanned || 0));
    const totalDelta = addLabel + addList + addInvoice;

    if (ctx.isSuperAdmin || totalDelta <= 0) {
      return {
        usedScans: ctx.currentUsed,
        limit: ctx.limit,
        remaining: ctx.remaining,
        monthKey: ctx.monthKey,
      };
    }

    const ex = ctx.existingUsage;
    const nextUsed = Math.max(0, Math.round(Number(ex?.usedScans) || 0) + totalDelta);
    const nextLabel = Math.max(0, Math.round(Number(ex?.labelScans) || 0) + addLabel);
    const nextList = Math.max(0, Math.round(Number(ex?.listPagesScanned) || 0) + addList);
    const nextInvoice = Math.max(0, Math.round(Number(ex?.invoicePagesScanned) || 0) + addInvoice);
    const nowIso = new Date().toISOString();

    const preserveCreatedAtIso =
      ex && typeof ex.createdAt === "string" && ex.createdAt.trim()
        ? ex.createdAt.trim()
        : undefined;

    try {
      await firestoreRestCommitDoc({
        projectId: fsProjectId,
        databaseId: fsDatabaseId,
        bearerToken: ctx.bearerToken,
        collectionPath: "tenantAiUsage",
        docId: ctx.usageDocId,
        fields: {
          id: jsToFirestoreValue(ctx.usageDocId),
          ownerId: jsToFirestoreValue(ctx.ownerUid),
          monthKey: jsToFirestoreValue(ctx.monthKey),
          usedScans: jsToFirestoreValue(nextUsed),
          labelScans: jsToFirestoreValue(nextLabel),
          listPagesScanned: jsToFirestoreValue(nextList),
          invoicePagesScanned: jsToFirestoreValue(nextInvoice),
          lastScanAt: jsToFirestoreValue(nowIso),
        },
        preserveCreatedAtIso,
      });
    } catch (err) {
      console.warn("Could not persist tenantAiUsage counter:", err instanceof Error ? err.message : err);
    }

    return {
      usedScans: nextUsed,
      limit: ctx.limit,
      remaining: Math.max(0, ctx.limit - nextUsed),
      monthKey: ctx.monthKey,
    };
  }

  function handleAiAccessError(res: Response, error: unknown): boolean {
    const errObj = error as { statusCode?: number; extra?: Record<string, unknown>; message?: string };
    if (errObj && typeof errObj.statusCode === "number" && errObj.statusCode >= 400 && errObj.statusCode < 500) {
      res.status(errObj.statusCode).json({
        error: errObj.message || "Acceso denegado.",
        ...(errObj.extra || {}),
      });
      return true;
    }
    return false;
  }

  app.post("/api/wine/scan", requireAuth, aiRateLimiter, async (req: Request, res: Response) => {
    try {
      const { imageBase64, mimeType } = req.body as {
        imageBase64?: string;
        mimeType?: string;
      };

      if (!imageBase64 || typeof imageBase64 !== "string") {
        res.status(400).json({ error: "Falta la imagen de la etiqueta para escanear." });
        return;
      }

      const cleanBase64 = imageBase64.replace(/^data:[^;]+;base64,/, "");
      if (cleanBase64.length > 16 * 1024 * 1024) {
        res.status(413).json({ error: "La imagen excede el tamaño máximo permitido (12 MB)." });
        return;
      }
      const aiCtx = await resolveAiServerAccess(req, {
        endpointKind: "label",
        unitsNeeded: 1,
        enforceQuota: true,
      });
      const ai = getAiClient();

      const promptParts = [
        {
          inlineData: {
            mimeType: mimeType || "image/jpeg",
            data: cleanBase64,
          },
        },
        {
          text: `Analizá la botella, lata, frasco, caja o paquete del producto en primer plano (vinos, espumantes, cervezas, destilados, licores, o productos de almacén/gourmet como conservas, salsas, cremas, aceites, pastas, galletitas, chocolates o snacks).
Si se ve un producto comercial, botella, frasco, lata o paquete con marca/etiqueta legible (incluso parcial o en góndola), devolvé isWineLabel: true y extraé lo que se lea.
Devolvé isWineLabel: false ÚNICAMENTE si no hay ningún producto comercial ni marca legible (explicá breve en reason).
Campos:
- nombre: nombre completo del producto/marca con estilo o variedad si aparece (ej: "Puna Rosé de Malbec", "Gin Bombay Sapphire", "Casa Rinaldi cremoso al pistacchio", "Albahaca & Oliva", "Cerveza Patagonia 24.7 IPA").
- bodega: marca, bodega, fabricante, destilería o elaborador principal.
- varietal: cepa, sabor, estilo o variedad (ej: Malbec, Extra Brut, Pistacchio, Albahaca, IPA, Single Malt).
- tipo: elegí la categoría más adecuada: "Tinto"|"Blanco"|"Rosado"|"Espumante"|"Dulce"|"Vermut"|"Aperitivo"|"Cerveza"|"Whisky"|"Gin"|"Vodka"|"Ron"|"Tequila"|"Cognac"|"Licor"|"Destilado"|"Conservas"|"Aceites"|"Galletitas"|"Quesos"|"Chacinados"|"Snacks"|"Gourmet"|"Accesorio"|"Otro".
- cosecha: año de 4 dígitos si figura.
- region: origen/región/país si figura.
- volumen: ej "750 ml", "700 ml", "473 ml", "200 g", "350 g" (por defecto "750 ml" para botellas o unidad para paquetes).
- precioEtiqueta: entero ARS si hay cartel o sticker de precio, sino null.
- notas: menciones breves (Reserva, roble, añejado, edición, etc.).`,
        },
      ];

      const responseSchema = {
        type: Type.OBJECT,
        properties: {
          isWineLabel: { type: Type.BOOLEAN },
          reason: { type: Type.STRING },
          nombre: { type: Type.STRING },
          bodega: { type: Type.STRING },
          varietal: { type: Type.STRING },
          tipo: { type: Type.STRING },
          cosecha: { type: Type.STRING },
          region: { type: Type.STRING },
          volumen: { type: Type.STRING },
          precioEtiqueta: { type: Type.NUMBER, nullable: true },
          notas: { type: Type.STRING },
        },
        required: ["isWineLabel"],
      };

      if (Date.now() < geminiHardCooldownUntil) {
        const waitSec = Math.max(4, Math.ceil((geminiHardCooldownUntil - Date.now()) / 1000));
        res.setHeader("Retry-After", String(waitSec));
        res.status(429).json({
          error:
            "Se alcanzó temporalmente la cuota disponible de Gemini. Esperá unos segundos y reintentá, o habilitá facturación en tu clave de Gemini en Settings > Secrets.",
        });
        return;
      }

      const candidateModels = ["gemini-3.1-flash-lite", "gemini-4-hydrogen"] as const;
      let parsed: Record<string, unknown> = {};
      let lastErr: unknown = null;

      for (let i = 0; i < candidateModels.length; i++) {
        const model = candidateModels[i];
        const isPrimaryLite = model === "gemini-3.1-flash-lite";
        try {
          await waitForGeminiPacingSlot(450);
          const response = await ai.models.generateContent({
            model,
            contents: { parts: promptParts },
            config: {
              systemInstruction:
                "Sos experto en lectura OCR de etiquetas de vinoteca, bodega y productos gourmet (vinos, bebidas, conservas, aceites y delicatessen). Priorizá el producto principal en primer plano, ignorando el fondo. Devolvé JSON compacto.",
              responseMimeType: "application/json",
              responseSchema,
              mediaResolution: isPrimaryLite
                ? MediaResolution.MEDIA_RESOLUTION_MEDIUM
                : MediaResolution.MEDIA_RESOLUTION_HIGH,
              abortSignal: AbortSignal.timeout(isPrimaryLite ? 18000 : 25000),
              thinkingConfig: {
                thinkingLevel: isPrimaryLite
                  ? ThinkingLevel.MINIMAL
                  : ThinkingLevel.LOW,
              },
            },
          });
          const text = (response.text ?? "{}").trim();
          const candidateParsed = JSON.parse(text || "{}") as Record<string, unknown>;
          lastErr = null;
          parsed = candidateParsed;

          const hasUsefulName =
            Boolean(String(candidateParsed.nombre || "").trim()) ||
            Boolean(String(candidateParsed.bodega || "").trim());
          if (candidateParsed.isWineLabel && hasUsefulName) {
            break;
          }
          // If flash-lite failed to read a tricky/transparent/non-wine label, retry with gemini-4-hydrogen at HIGH resolution
          if (i < candidateModels.length - 1) {
            continue;
          }
          break;
        } catch (err) {
          lastErr = err;
          const info = isQuotaOrModelError(err);
          if (info.isQuota) {
            noteGeminiQuotaError(info);
            // Do not cascade into a second model when hard/daily quota is exhausted
            if (!info.isRateLimitBurst) {
              break;
            }
            if (i < candidateModels.length - 1) {
              await new Promise((r) =>
                setTimeout(r, Math.min(4500, Math.max(1800, info.retryAfterSeconds * 1000)))
              );
              continue;
            }
            break;
          }
          if (!info.isModelNotFound && !info.isTransient) {
            throw err;
          }
        }
      }

      if (lastErr) {
        const info = isQuotaOrModelError(lastErr);
        if (info.isAuthError) {
          res.status(403).json({
            error:
              "La clave de Gemini no es válida o no tiene permisos. Verificala en Settings > Secrets.",
          });
          return;
        }
        if (info.isQuota) {
          res.setHeader("Retry-After", String(info.retryAfterSeconds));
          res.status(429).json({
            error: info.isRateLimitBurst
              ? "Se alcanzó momentáneamente el límite por minuto de Gemini. Intentá nuevamente en unos segundos."
              : "La clave de Gemini alcanzó su cuota disponible. Podés cargar artículos manualmente o activar facturación en Settings > Secrets.",
          });
          return;
        }
        throw lastErr;
      }

      const bodegaStr = String(parsed.bodega || "").trim();
      const varietalStr = String(parsed.varietal || "").trim();
      const notasStr = String(parsed.notas || "").trim();

      const fallbackNombre = [bodegaStr, varietalStr].filter(Boolean).join(" ").trim();
      let resolvedNombre = String(parsed.nombre || "").trim() || fallbackNombre;

      const quota = await recordTenantAiUsage(aiCtx, { labelScans: 1 });

      if (!parsed.isWineLabel || !resolvedNombre) {
        res.json({
          isWineLabel: false,
          reason:
            String(parsed.reason || "").trim() ||
            "No se pudo leer la etiqueta automáticamente. Podés cargarla manualmente conservando esta foto.",
          quota,
        });
        return;
      }

      const rawTipo = String(parsed.tipo || "").trim();
      const normalizedType = normalizeBeverageCategory(
        rawTipo,
        `${resolvedNombre} ${bodegaStr} ${varietalStr} ${notasStr}`
      );

      // Ensure Rosé/Rosado wines keep "Rosé" visible in nombre when label/style indicates Rosé
      const combinedLabelLower = `${varietalStr} ${notasStr}`
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "");
      const nombreLower = resolvedNombre
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "");
      if (
        (normalizedType === "Rosado" || combinedLabelLower.includes("rose")) &&
        !nombreLower.includes("rose") &&
        !nombreLower.includes("rosado")
      ) {
        resolvedNombre =
          varietalStr && !nombreLower.includes(varietalStr.toLowerCase())
            ? `${resolvedNombre} Rosé de ${varietalStr}`
            : `${resolvedNombre} Rosé`;
      }

      const wine = {
        nombre: resolvedNombre,
        bodega: bodegaStr,
        varietal: varietalStr,
        tipo: normalizedType,
        cosecha: String(parsed.cosecha || "").trim(),
        region: String(parsed.region || "").trim(),
        volumen: String(parsed.volumen || "750 ml").trim() || "750 ml",
        precioEtiqueta:
          typeof parsed.precioEtiqueta === "number" && parsed.precioEtiqueta > 0
            ? Math.round(parsed.precioEtiqueta)
            : null,
        notas: notasStr,
      };

      res.json({
        isWineLabel: true,
        wine,
        quota,
      });
    } catch (error: unknown) {
      if (handleAiAccessError(res, error)) return;
      console.error("Scan error:", error);
      const info = isQuotaOrModelError(error);
      if (info.isAuthError) {
        res.status(403).json({
          error:
            "La clave de Gemini no es válida o no tiene permisos. Verificala en Settings > Secrets.",
        });
        return;
      }
      if (info.isQuota) {
        res.setHeader("Retry-After", "4");
        res.status(429).json({
          error: info.isRateLimitBurst
            ? "Se alcanzó momentáneamente el límite por minuto de Gemini. Intentá nuevamente en unos segundos."
            : "La clave de Gemini alcanzó su cuota disponible. Podés cargar vinos manualmente, usar Tiendas Web o verificar la cuota en Settings > Secrets.",
        });
        return;
      }
      const message = error instanceof Error ? error.message : "Error al analizar la etiqueta.";
      res.status(500).json({ error: message });
    }
  });

  app.post("/api/wine/enrich", requireAuth, standardRateLimiter, async (req: Request, res: Response) => {
    try {
      const {
        query,
        bodega = "",
        nombre = "",
        varietal = "",
        region = "",
        strictFilters,
        allowAiFallback,
        fast = false,
      } = req.body as {
        query?: string;
        bodega?: string;
        nombre?: string;
        varietal?: string;
        region?: string;
        strictFilters?: { varietal?: boolean; region?: boolean };
        allowAiFallback?: boolean;
        fast?: boolean;
      };

      const rawCombined =
        (query && query.trim()) ||
        [bodega, nombre, varietal, region].filter(Boolean).join(" ").trim();
      const searchQuery = dedupeWords(rawCombined);

      // Build robust primary & fallback store queries
      const primaryStoreQuery =
        (nombre.trim()
          ? dedupeWords([bodega, nombre].filter(Boolean).join(" "))
          : dedupeWords([bodega, varietal, region].filter(Boolean).join(" "))) || searchQuery;

      const fallbackStoreQueries = [
        dedupeWords([nombre, varietal].filter(Boolean).join(" ")),
        dedupeWords([bodega, varietal].filter(Boolean).join(" ")),
        dedupeWords([nombre].filter(Boolean).join(" ")),
        dedupeWords([varietal, region].filter(Boolean).join(" ")),
      ].filter(Boolean);

      if (!searchQuery) {
        res.status(400).json({
          error: "Ingresá un nombre, bodega o seleccioná al menos una categoría para buscar.",
        });
        return;
      }

      const enrichCtx = await resolveAiServerAccess(req, {
        endpointKind: "enrich",
        unitsNeeded: 0,
        enforceQuota: false,
      });
      const requestedAiFallback =
        typeof allowAiFallback === "boolean" ? allowAiFallback : !fast;
      const useAiFallback =
        requestedAiFallback &&
        (enrichCtx.isSuperAdmin || enrichCtx.currentUsed < enrichCtx.limit);

      const cacheKey = normalizeAsciiLower(
        JSON.stringify({
          q: searchQuery,
          n: nombre.trim(),
          b: bodega.trim(),
          v: varietal.trim(),
          r: region.trim(),
          s: strictFilters || null,
          ai: useAiFallback,
        })
      );
      const cached = enrichResponseCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        res.json(cached.payload);
        return;
      }

      const filterParams = {
        nombre: nombre.trim(),
        bodega: bodega.trim(),
        varietal: varietal.trim(),
        region: region.trim(),
        query: searchQuery,
        strictFilters,
      };

      const storeRes = await searchArgentineStores(
        primaryStoreQuery,
        fast ? fallbackStoreQueries.slice(0, 2) : fallbackStoreQueries,
        { allowAiFallback: useAiFallback }
      );
      const matches = filterAndRankMatches(storeRes.matches, filterParams);
      const bestMatch = matches.find((m) => m.precio !== null) ?? matches[0] ?? null;

      const payload = {
        query: searchQuery,
        matches,
        bestMatch,
        unavailableSources: storeRes.unavailableSources,
      };
      if (matches.length > 0) {
        setBoundedCache(enrichResponseCache, cacheKey, payload);
      }

      res.json(payload);
    } catch (error: unknown) {
      if (handleAiAccessError(res, error)) return;
      console.error("Enrich error:", error);
      const message =
        error instanceof Error ? error.message : "Error al consultar vinotecas.";
      res.status(500).json({ error: message });
    }
  });

  app.post("/api/wine/import-list", requireAuth, aiRateLimiter, async (req: Request, res: Response) => {
    try {
      const { mode, rows, fileBase64, mimeType, fileName, pageNumber, totalPages, ocrTextHint } = req.body as {
        mode?: string;
        rows?: Array<{ i?: number; nombre?: string }>;
        fileBase64?: string;
        mimeType?: string;
        fileName?: string;
        pageNumber?: number;
        totalPages?: number;
        ocrTextHint?: string;
      };

      if (mode === "classify_rows") {
        if (!Array.isArray(rows) || rows.length === 0 || rows.length > 40) {
          res.status(400).json({
            error: "Se requieren entre 1 y 40 filas por lote para clasificar con IA.",
          });
          return;
        }
        const safeRows = rows.map((r, idx) => ({
          i: typeof r?.i === "number" && Number.isFinite(r.i) ? Math.round(r.i) : idx,
          nombre: String(r?.nombre || "").trim().slice(0, 180),
        }));

        const aiCtx = await resolveAiServerAccess(req, {
          endpointKind: "list",
          unitsNeeded: 1,
          checkPdfFeature: false,
          enforceQuota: true,
        });
        const ai = getAiClient();

        const classifySchema = {
          type: Type.OBJECT,
          properties: {
            items: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  i: { type: Type.INTEGER },
                  marca: { type: Type.STRING },
                  categoria: { type: Type.STRING },
                  varietal: { type: Type.STRING },
                },
                required: ["i", "marca", "categoria"],
              },
            },
          },
          required: ["items"],
        };

        const classifyPrompt = `Clasificá este lote compacto de productos de vinoteca/almacén en JSON exacto.
Categorías permitidas: Tinto, Blanco, Rosado, Espumante, Dulce, Vermut, Cerveza, Gin, Whisky, Vodka, Ron, Licor, Aperitivo, Tequila, Gaseosa, Agua, Almacén, Tabaquería, Combo, Otro.
Reglas:
- Deduce la MARCA o BODEGA real desde la descripción (ej: "DV Catena Malbec" -> marca "Catena Zapata"). Nunca uses rubros genéricos ("Vinos", "Ofertas") como marca.
- Si corresponde a vino o cerveza, extraé varietal/estilo breve (Malbec, Cabernet Sauvignon, IPA, Lager, Extra Brut, etc.); sino "".
- Mantené el índice "i" original de cada fila.

Filas:
${JSON.stringify(safeRows)}`;

        let classifyText = "";
        let lastClassifyErr: unknown = null;
        for (const model of ["gemini-4-hydrogen", "gemini-3.5-flash-lite"] as const) {
          try {
            await waitForGeminiPacingSlot(350);
            const response = await ai.models.generateContent({
              model,
              contents: classifyPrompt,
              config: {
                systemInstruction:
                  "Sos un clasificador compacto de catálogo argentino de bebidas y alimentos. Devolvés únicamente JSON válido y conciso.",
                responseMimeType: "application/json",
                responseSchema: classifySchema,
                maxOutputTokens: 4096,
                abortSignal: AbortSignal.timeout(40000),
                thinkingConfig: {
                  thinkingLevel:
                    model === "gemini-3.5-flash-lite" ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW,
                },
              },
            });
            classifyText = (response.text ?? "{}").trim();
            lastClassifyErr = null;
            break;
          } catch (err) {
            lastClassifyErr = err;
            const info = isQuotaOrModelError(err);
            if (!info.isModelNotFound && !info.isTransient) {
              break;
            }
          }
        }

        if (lastClassifyErr) {
          throw lastClassifyErr;
        }

        const parsedCompact = safeParseImportedListJson(classifyText) as {
          items?: Array<{ i?: number; marca?: string; categoria?: string; varietal?: string }>;
        };
        const outItems = (parsedCompact.items || []).map((it, idx) => {
          const safeIdx = typeof it.i === "number" && Number.isFinite(it.i) ? Math.round(it.i) : idx;
          const rowRef = safeRows.find((r) => r.i === safeIdx)?.nombre || "";
          const marca = String(it.marca || "").replace(/[<>]/g, "").trim().slice(0, 150);
          const varietal = String(it.varietal || "").replace(/[<>]/g, "").trim().slice(0, 120);
          const categoria = normalizeBeverageCategory(
            String(it.categoria || "").trim(),
            `${rowRef} ${varietal} ${marca}`
          );
          return {
            i: safeIdx,
            marca,
            categoria,
            varietal,
          };
        });

        const quota = await recordTenantAiUsage(aiCtx, { listPagesScanned: 1 });
        res.json({ items: outItems, quota });
        return;
      }

      if (!fileBase64 || typeof fileBase64 !== "string" || !mimeType || typeof mimeType !== "string") {
        res.status(400).json({
          error: "Falta el archivo PDF, texto o imagen para leer la lista.",
        });
        return;
      }

      let normalizedMime = mimeType.toLowerCase().trim();
      if (normalizedMime === "image/jpg") normalizedMime = "image/jpeg";
      const isPdf = normalizedMime === "application/pdf";
      const isImage = normalizedMime.startsWith("image/");
      const isTextTable = normalizedMime === "text/plain";

      if (!isPdf && !isImage && !isTextTable) {
        res.status(400).json({
          error: "Formato no soportado. Subí un archivo PDF, planilla o imagen (JPG, PNG, WEBP).",
        });
        return;
      }

      const cleanBase64 = isTextTable
        ? ""
        : fileBase64.replace(/^data:[^;]+;base64,/, "");
      if (!isTextTable && cleanBase64.length > 34 * 1024 * 1024) {
        res.status(413).json({
          error: "El archivo supera el límite máximo permitido (25 MB).",
        });
        return;
      }
      const aiCtx = await resolveAiServerAccess(req, {
        endpointKind: "list",
        unitsNeeded: 1,
        checkPdfFeature: isPdf || isImage,
        enforceQuota: true,
      });
      const ai = getAiClient();

      const parseArgentineNumberLoose = (val: unknown): number | null => {
        if (typeof val === "number") {
          return Number.isFinite(val) && val > 0 ? Math.round(val * 100) / 100 : null;
        }
        // Collapse accidental spaces inside numbers (e.g. "$ 3 64 . 628 , 10" from PDF OCR)
        const str = String(val ?? "")
          .replace(/ars|\$/gi, "")
          .replace(/\s+/g, "")
          .trim();
        if (!str) return null;
        let normalized = str;
        if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(str)) {
          normalized = str.replace(/\./g, "").replace(",", ".");
        } else if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(str)) {
          normalized = str.replace(/,/g, "");
        } else if (str.includes(",") && !str.includes(".")) {
          normalized = str.replace(",", ".");
        }
        const num = Number(normalized);
        if (!Number.isFinite(num) || num <= 0) return null;
        return Math.round(num * 100) / 100;
      };

      const parsePackAndVolume = (
        rawVol: unknown,
        rawUnits: unknown,
        rawNotas: unknown,
        rawName: string,
        tipo?: string
      ): { volumen: string; unidadesPorCaja?: number } => {
        let units =
          typeof rawUnits === "number" && Number.isFinite(rawUnits) && rawUnits >= 1
            ? Math.min(1000, Math.round(rawUnits))
            : undefined;
        let volStr = String(rawVol || "").trim();
        const combined = `${volStr} ${rawName} ${String(rawNotas || "")}`;

        // Normalize dot thousands in volume like "1.500 ml" -> "1500 ml"
        volStr = volStr.replace(/\b(\d)\.(\d{3})\s*(ml|cc|g|gr)\b/gi, "$1$2 $3");

        const packMatch = volStr.match(/^\s*(?:caja\s*)?(\d{1,3})\s*[x*×]\s*(.+)$/i);
        if (packMatch) {
          const parsedUnits = Number(packMatch[1]);
          if (!units && Number.isFinite(parsedUnits) && parsedUnits >= 1) {
            units = Math.min(1000, Math.round(parsedUnits));
          }
          volStr = packMatch[2].trim();
        } else if (!units) {
          const notesPack = combined.match(
            /\b(?:caja\s*(?:x\s*)?(\d{1,2})|pack\s*[x*×]\s*(\d{1,3})|(\d{1,3})\s*[x*×]\s*\d+(?:[.,]\d+)?\s*(?:cc|ml|cl|l|g|gr)|\(\((\d{1,3})\)\)|\bx\s*(\d{1,3})\*)\b/i
          );
          if (notesPack) {
            const parsedUnits = Number(
              notesPack[1] || notesPack[2] || notesPack[3] || notesPack[4] || notesPack[5]
            );
            if (Number.isFinite(parsedUnits) && parsedUnits >= 2 && parsedUnits <= 200) {
              units = Math.round(parsedUnits);
            }
          }
        }

        // Handle "75CL", "750cc", "3L", "1.5 L", "0.75 L"
        const clMatch = volStr.match(/^(\d+(?:[.,]\d+)?)\s*cl$/i);
        const ccMatch = volStr.match(/^(\d+(?:[.,]\d+)?)\s*cc$/i);
        const lMatch = volStr.match(/^(\d+(?:[.,]\d+)?)\s*(?:l|lt|lts|litro|litros)$/i);
        if (clMatch) {
          const ml = Math.round(Number(clMatch[1].replace(",", ".")) * 10);
          if (Number.isFinite(ml) && ml > 0) volStr = `${ml} ml`;
        } else if (ccMatch) {
          volStr = `${ccMatch[1].replace(",", ".")} ml`;
        } else if (lMatch) {
          const liters = Number(lMatch[1].replace(",", "."));
          if (Number.isFinite(liters) && liters > 0) {
            volStr = liters >= 1 && liters === Math.round(liters) ? `${liters * 1000} ml` : `${Math.round(liters * 1000)} ml`;
          }
        }

        const isFoodOrNonWine =
          tipo &&
          !["Tinto", "Blanco", "Rosado", "Espumante", "Dulce", "Vermut"].includes(tipo);

        return {
          volumen: volStr || (isFoodOrNonWine ? "Unidad" : "750 ml"),
          ...(units ? { unidadesPorCaja: units } : {}),
        };
      };

      const splitBarcodeAndSupplierCode = (
        rawBarcode: string,
        rawSupplierCode: string
      ): { codigoBarra: string; codigoProveedor: string } => {
        const cleanBc = (rawBarcode || "").replace(/\s+/g, "").slice(0, 64);
        let cleanSup = (rawSupplierCode || "").replace(/\s+/g, "").slice(0, 32);

        const digitsOnly = cleanBc.replace(/\D/g, "");
        // Real retail EAN-8 / UPC-A / EAN-13 / ITF-14 have 8 to 14 digits
        if (/^\d{8,14}$/.test(cleanBc)) {
          return { codigoBarra: cleanBc, codigoProveedor: cleanSup };
        }
        if (digitsOnly.length >= 8 && digitsOnly.length <= 14) {
          return { codigoBarra: digitsOnly, codigoProveedor: cleanSup };
        }
        // Short numeric or internal code (e.g. "259", "4065", "900088") is a supplier code, NOT an EAN barcode
        if (cleanBc && !cleanSup) {
          cleanSup = cleanBc;
        }
        return { codigoBarra: "", codigoProveedor: cleanSup };
      };

      const pageHint =
        typeof pageNumber === "number" && typeof totalPages === "number"
          ? ` (página ${pageNumber} de ${totalPages})`
          : typeof pageNumber === "number"
            ? ` (página ${pageNumber})`
            : "";

      const promptInstructions = `Extraé TODOS los productos (vinos, espumantes, cervezas, destilados, aperitivos, gaseosas, alimentos, pastas, conservas, snacks, galletitas, perfumería/almacén, estuches y combos) de esta lista o catálogo${
        fileName ? ` ("${fileName}"${pageHint})` : pageHint
      }. Ignorá encabezados decorativos, teléfonos, totales o subtotales.
Si esta página es únicamente una TAPA/PORTADA o índice sin precios ni tarjetas de productos individuales, devolvé {"items": []}.

REGLAS CRÍTICAS (PARA LISTAS ARGENTINAS DE BODEGAS Y DISTRIBUIDORAS):
1. Números argentinos: punto de miles y coma decimal (ej: "$ 4.800" = 4800, "$ 27.307,50" = 27307.5, "$ 3 64 . 628 , 10" = 364628.1). Nunca incluyas "$" ni puntos de miles en los números.
2. CÓDIGO DE BARRAS (EAN) vs CÓDIGO INTERNO DE PROVEEDOR:
   - "codigoBarra": SOLO si figura un código EAN/UPC real de 8 a 14 dígitos (ej: "7798130466607").
   - "codigoProveedor": códigos internos cortos de distribuidora/bodega (ej: "Cód. 900088", "259", "4065", "550"). NO pongas nunca el valor "Stock: 0,92" en ningún código ni precio.
3. DISTINCIÓN EXACTA DE PRECIOS ("costo", "costoCaja", "precioSugeridoBodega", "precio", "discountPct", "priceBasis"):
   - "costo": precio de COSTO UNITARIO por botella/unidad ("COSTO", "BOTELLA", "BOT. C/ IVA", "PU", "UNIDAD", "UNITARIO", "Precio unitario final", "$ Botella", "NETO").
     * Si una tabla tiene columnas "SIN IVA" y "C/ IVA" (con IVA), elegí SIEMPRE los valores "C/ IVA" ("BOT. C/ IVA" -> costo, "CAJA C/ IVA" -> costoCaja).
     * Si la columna "PRESENTACIÓN" dice "Caja 6x750cc" y el precio está claramente expresado por botella (ej: $ 22.440 ó $ 32.175 en listas de bodega), ponelo como unitario (NO lo dividas por 6).
     * Si solo hay precio de pack/bulto cerrado (ej: "x 24* $ 6.300", "Precio Pack $ 176.000"), ponelo en "costoCaja" y poné la cantidad en "unidadesPorCaja" (y si también está "PU" poné PU en "costo").
   - "precioSugeridoBodega": precio sugerido al público ("SUGERIDO", "PRECIO SUGERIDO", "PRECIO SUGERIDO AL PÚBLICO", "$ Sugerido", "PVP", "(Sug. $10.000)").
     * Si la misma fila trae AMBOS ("$ Botella" y "$ Sugerido", o costo mayorista + "(Sug. $...)"), completá TANTO "costo" como "precioSugeridoBodega" y usá priceBasis: "ambos_costo_sugerido".
     * Si la lista trae ÚNICAMENTE precio sugerido ("SUGERIDO"), ponelo en "precioSugeridoBodega", dejá "costo": null y usá priceBasis: "sugerido".
   - DESCUENTOS Y PRECIOS TACHADOS (ej: estuches o promos "20% DESCUENTO" con precio viejo tachado y precio nuevo):
     * Tomá SIEMPRE el precio FINAL CON DESCUENTO (ignorá el tachado), y guardá el porcentaje en "discountPct" (ej: 20). Si dice promo por volumen ("5+1", "x10 cjs 15%"), guardá el precio base en costo y anotá la promo en "notas".
   - SIN STOCK / AGOTADO / CONSULTAR:
     * Si dice "SIN STOCK" o "AGOTADO", extraé igual el producto con "outOfStock": true y "cantidad": 0.
     * Si el precio dice "Consultar", "Consultar precio" o "...", extraé igual el producto con "costo": null, "precio": null y "priceBasis": "consultar".
     * Ignorá cifras decimales tipo "Stock: 0,92" o "Stock: 13,83" para cantidad (si hay stock disponible sin número entero de compra, usá "cantidad": 1).
4. MARCA/BODEGA, LÍNEA, AÑADA, REGIÓN Y VOLUMEN:
   - Identificá la Bodega (para vinos/espumantes) o Marca (para el resto) desde encabezados, logos, subtítulos o pie de página (ej: "Chañarmuyo", "Weinert", "Grazie Mille", "Yanardi Wines", "Gimenez Riili", "Liguori", "Casa Rinaldi"), NO la distribuidora ("Bouchee", "Mistral", "Online Distribuidora", "Vinecol", "Innova").
   - Combiná Línea + Varietal en "nombre" cuando corresponda (ej: "Tío Excéntrico Corte de Tintas", "Carrascal Malbec", "Amistad Malbec", "Malandra Malbec Roble").
   - Extraé "cosecha" (ej: AÑADA "2021", "2025"), "region" (ej: "Los Chacayes, Valle de Uco", "IG La Rioja", "Luján de Cuyo, Mendoza"), "volumen" normalizado ("750 ml", "1500 ml", "500 g", "354 ml", etc.) y "unidadesPorCaja" (entero de "6x750", "12x250Cc", "x 24*", "((20))", "Tri-pack" -> 3).
5. BLOQUES COMPARTIDOS: si un grupo de botellas comparte un mismo precio ("$15.000 SUGERIDO" o una misma columna de precio), asigná ese valor a cada producto del bloque.${
        isImage
          ? `\n6. FOTOS INDIVIDUALES ("imageBox"): devolvé "ymin,xmin,ymax,xmax" (escala 0-1000) SOLO cuando exista una foto nítida e individual asignable a ESE producto (tarjetas en grilla o botellas claramente separadas por ítem). Si la página solo tiene una tira decorativa grupal de muchas botellas al pie o solapadas sin correspondencia fila-a-botella, OMITÍ imageBox ("").`
          : ""
      }${
        ocrTextHint && ocrTextHint.trim()
          ? `\n\nTEXTO OCR AUXILIAR DE ESTA PÁGINA (usalo como apoyo exacto para EANs, códigos y nombres):\n${ocrTextHint.slice(0, 12000)}`
          : ""
      }`;

      const promptParts = isTextTable
        ? [
            {
              text: `${promptInstructions}\n\nCONTENIDO TABULAR DE LA LISTA:\n${fileBase64.slice(0, 65000)}`,
            },
          ]
        : [
            {
              inlineData: {
                mimeType: normalizedMime,
                data: cleanBase64,
              },
            },
            {
              text: promptInstructions,
            },
          ];

      const itemProperties: Record<string, unknown> = {
        nombre: { type: Type.STRING },
        bodega: { type: Type.STRING },
        varietal: { type: Type.STRING },
        tipo: { type: Type.STRING },
        cosecha: { type: Type.STRING },
        region: { type: Type.STRING },
        volumen: { type: Type.STRING },
        codigoBarra: { type: Type.STRING },
        codigoProveedor: { type: Type.STRING },
        costo: { type: Type.NUMBER, nullable: true },
        costoCaja: { type: Type.NUMBER, nullable: true },
        unidadesPorCaja: { type: Type.INTEGER, nullable: true },
        precio: { type: Type.NUMBER, nullable: true },
        precioMayorista: { type: Type.NUMBER, nullable: true },
        precioSugeridoBodega: { type: Type.NUMBER, nullable: true },
        discountPct: { type: Type.NUMBER, nullable: true },
        priceBasis: { type: Type.STRING },
        outOfStock: { type: Type.BOOLEAN },
        cantidad: { type: Type.INTEGER },
        notas: { type: Type.STRING },
      };

      if (isImage) {
        itemProperties.imageBox = { type: Type.STRING };
      }

      const responseSchema = {
        type: Type.OBJECT,
        properties: {
          items: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: itemProperties,
              required: ["nombre", "tipo"],
            },
          },
        },
        required: ["items"],
      };

      if (Date.now() < geminiHardCooldownUntil) {
        const waitSec = Math.max(5, Math.ceil((geminiHardCooldownUntil - Date.now()) / 1000));
        res.setHeader("Retry-After", String(waitSec));
        res.status(429).json({
          error:
            "Se alcanzó temporalmente la cuota disponible de Gemini. Esperá unos segundos y presioná 'Reintentar', o activá facturación en Settings > Secrets.",
        });
        return;
      }

      const candidateModels = ["gemini-3.1-flash-lite", "gemini-4-hydrogen"] as const;
      let responseText = "";
      let lastErr: unknown = null;

      // Single pass across candidate models with pacing + mediaResolution control to prevent multiplying 429 quota bursts
      for (let i = 0; i < candidateModels.length; i++) {
        const model = candidateModels[i];
        const tStart = Date.now();
        try {
          const isLite = model === "gemini-3.1-flash-lite";
          await waitForGeminiPacingSlot(600);
          const response = await ai.models.generateContent({
            model,
            contents: { parts: promptParts },
            config: {
              systemInstruction:
                "Sos un extractor experto de listas y catálogos argentinos de vinos, bebidas, alimentos y estuches en JSON exacto. Distinguí con precisión EAN vs código interno, Costo vs Sugerido, Mayorista vs Minorista, C/IVA vs SIN IVA, precios tachados vs precio con descuento, y SIN STOCK/Consultar.",
              responseMimeType: "application/json",
              responseSchema,
              maxOutputTokens: 16384,
              ...(isImage
                ? {
                    mediaResolution: isLite
                      ? MediaResolution.MEDIA_RESOLUTION_MEDIUM
                      : MediaResolution.MEDIA_RESOLUTION_HIGH,
                  }
                : {}),
              abortSignal: AbortSignal.timeout(55000),
              thinkingConfig: {
                thinkingLevel: isLite
                  ? ThinkingLevel.MINIMAL
                  : ThinkingLevel.LOW,
              },
            },
          });
          responseText = (response.text ?? "{}").trim();
          console.log(
            `[import-list] ${model} (${normalizedMime}${pageHint}) succeeded in ${Date.now() - tStart}ms`
          );
          lastErr = null;
          break;
        } catch (err) {
          console.warn(
            `[import-list] ${model} (${normalizedMime}) failed in ${Date.now() - tStart}ms:`,
            err instanceof Error ? err.message : String(err)
          );
          lastErr = err;
          const info = isQuotaOrModelError(err);
          if (info.isQuota) {
            noteGeminiQuotaError(info);
            if (!info.isRateLimitBurst) {
              break;
            }
            if (i < candidateModels.length - 1) {
              await new Promise((r) =>
                setTimeout(r, Math.min(5000, Math.max(2000, info.retryAfterSeconds * 1000)))
              );
              continue;
            }
            break;
          }
          if (!info.isModelNotFound && !info.isTransient) {
            throw err;
          }
          if (i < candidateModels.length - 1) {
            await new Promise((r) => setTimeout(r, 1200 + Math.random() * 600));
          }
        }
      }

      if (lastErr) {
        const info = isQuotaOrModelError(lastErr);
        if (info.isAuthError) {
          res.status(403).json({
            error:
              "La clave de Gemini no es válida o no tiene permisos. Verificala en Settings > Secrets.",
          });
          return;
        }
        if (info.isQuota) {
          res.setHeader("Retry-After", String(info.retryAfterSeconds));
          res.status(429).json({
            error: info.isRateLimitBurst
              ? "Se alcanzó momentáneamente el límite por minuto de Gemini. Esperá unos segundos y presioná 'Reintentar'."
              : "La clave de Gemini alcanzó su cuota disponible en este proyecto. Verificala o activá facturación en Settings > Secrets, o importá planillas Excel/CSV/PDF digitales.",
          });
          return;
        }
        throw lastErr;
      }

      const parsed = safeParseImportedListJson(responseText) as {
        truncated?: boolean;
        items?: Array<{
          nombre?: string;
          bodega?: string;
          varietal?: string;
          tipo?: string;
          cosecha?: string;
          region?: string;
          volumen?: string;
          codigoBarra?: string;
          codigoProveedor?: string;
          costo?: number | string | null;
          costoCaja?: number | string | null;
          unidadesPorCaja?: number | string | null;
          precio?: number | string | null;
          precioMayorista?: number | string | null;
          precioSugeridoBodega?: number | string | null;
          discountPct?: number | string | null;
          priceBasis?: string;
          outOfStock?: boolean;
          cantidad?: number;
          notas?: string;
          imageBox?:
            | string
            | {
                ymin?: number;
                xmin?: number;
                ymax?: number;
                xmax?: number;
              }
            | null;
        }>;
      };

      const items = (parsed.items || [])
        .map((raw) => {
          const nombre = String(raw.nombre || "").trim();
          if (!nombre) return null;

          const bodega = String(raw.bodega || "").trim();
          const varietal = String(raw.varietal || "").trim();
          const rawTipo = String(raw.tipo || "").trim();
          const rawNotas = String(raw.notas || "").trim();
          const tipo = normalizeBeverageCategory(
            rawTipo,
            `${nombre} ${varietal} ${bodega} ${rawNotas}`
          );

          const { volumen, unidadesPorCaja } = parsePackAndVolume(
            raw.volumen,
            typeof raw.unidadesPorCaja === "string"
              ? Number(raw.unidadesPorCaja)
              : raw.unidadesPorCaja,
            rawNotas,
            nombre,
            tipo
          );

          const parsedPrecio = parseArgentineNumberLoose(raw.precio);
          const rawPrecio = parsedPrecio !== null ? Math.round(parsedPrecio) : null;
          const parsedPrecioMayorista = parseArgentineNumberLoose(raw.precioMayorista);
          const rawPrecioMayorista =
            parsedPrecioMayorista !== null ? Math.round(parsedPrecioMayorista) : null;

          let rawCosto = parseArgentineNumberLoose(raw.costo);
          let rawCostoCaja = parseArgentineNumberLoose(raw.costoCaja);

          if (rawCosto === null && rawCostoCaja !== null && unidadesPorCaja && unidadesPorCaja >= 1) {
            rawCosto = Math.round((rawCostoCaja / unidadesPorCaja) * 100) / 100;
          } else if (rawCosto !== null && rawCostoCaja === null && unidadesPorCaja && unidadesPorCaja >= 1) {
            rawCostoCaja = Math.round(rawCosto * unidadesPorCaja * 100) / 100;
          }

          const parsedSugerido = parseArgentineNumberLoose(raw.precioSugeridoBodega);
          const rawSugerido =
            parsedSugerido !== null ? Math.round(parsedSugerido * 100) / 100 : null;

          const parsedDiscount = parseArgentineNumberLoose(raw.discountPct);
          const discountPct =
            parsedDiscount !== null && parsedDiscount > 0 && parsedDiscount <= 95
              ? Math.round(parsedDiscount * 10) / 10
              : null;

          const { codigoBarra, codigoProveedor } = splitBarcodeAndSupplierCode(
            String(raw.codigoBarra || ""),
            String(raw.codigoProveedor || "")
          );

          const outOfStock =
            Boolean(raw.outOfStock) ||
            /\b(sin stock|agotado|no disponible)\b/i.test(`${nombre} ${rawNotas}`);

          const rawCantidad = outOfStock
            ? 0
            : typeof raw.cantidad === "number" && Number.isFinite(raw.cantidad) && raw.cantidad >= 1
              ? Math.round(raw.cantidad)
              : 1;

          const allowedBasis = new Set([
            "costo_unitario",
            "costo_caja",
            "sugerido",
            "ambos_costo_sugerido",
            "venta",
            "consultar",
          ]);
          let priceBasis = allowedBasis.has(String(raw.priceBasis || ""))
            ? (raw.priceBasis as
                | "costo_unitario"
                | "costo_caja"
                | "sugerido"
                | "ambos_costo_sugerido"
                | "venta"
                | "consultar")
            : undefined;
          if (!priceBasis) {
            if (rawCosto !== null && rawSugerido !== null) priceBasis = "ambos_costo_sugerido";
            else if (rawCosto !== null) priceBasis = "costo_unitario";
            else if (rawSugerido !== null) priceBasis = "sugerido";
            else if (rawPrecio !== null) priceBasis = "venta";
            else priceBasis = "consultar";
          }

          let notas = rawNotas;
          if (discountPct !== null && !notas.toLowerCase().includes("dto") && !notas.includes("%")) {
            notas = notas ? `Dto. ${discountPct}% · ${notas}` : `Dto. ${discountPct}%`;
          }

          let imageBox: { ymin: number; xmin: number; ymax: number; xmax: number } | null = null;
          if (isImage && raw.imageBox) {
            let ymin = NaN;
            let xmin = NaN;
            let ymax = NaN;
            let xmax = NaN;
            if (typeof raw.imageBox === "string") {
              const coords = raw.imageBox
                .split(/[\s,;]+/)
                .map((s) => Number(s.trim()))
                .filter((n) => Number.isFinite(n));
              if (coords.length === 4) {
                [ymin, xmin, ymax, xmax] = coords;
              }
            } else if (typeof raw.imageBox === "object") {
              ymin = Number(raw.imageBox.ymin);
              xmin = Number(raw.imageBox.xmin);
              ymax = Number(raw.imageBox.ymax);
              xmax = Number(raw.imageBox.xmax);
            }
            const h = ymax - ymin;
            const w = xmax - xmin;
            if (
              Number.isFinite(ymin) &&
              Number.isFinite(xmin) &&
              Number.isFinite(ymax) &&
              Number.isFinite(xmax) &&
              ymin >= 0 &&
              xmin >= 0 &&
              ymax <= 1000 &&
              xmax <= 1000 &&
              h >= 24 &&
              w >= 16 &&
              h * w < 650000
            ) {
              imageBox = { ymin, xmin, ymax, xmax };
            }
          }

          return {
            nombre,
            bodega,
            varietal,
            tipo,
            cosecha: String(raw.cosecha || "").trim(),
            region: String(raw.region || "").trim(),
            volumen,
            costo: rawCosto,
            costoCaja: rawCostoCaja,
            ...(unidadesPorCaja ? { unidadesPorCaja } : {}),
            precio: rawPrecio,
            ...(rawPrecioMayorista !== null ? { precioMayorista: rawPrecioMayorista } : {}),
            precioSugeridoBodega: rawSugerido,
            ...(codigoBarra ? { codigoBarra } : {}),
            ...(codigoProveedor ? { codigoProveedor } : {}),
            ...(outOfStock ? { outOfStock: true } : {}),
            ...(discountPct !== null ? { discountPct } : {}),
            priceBasis,
            cantidad: rawCantidad,
            notas: notas.slice(0, 200),
            imageBox,
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      const quota = await recordTenantAiUsage(aiCtx, { listPagesScanned: 1 });

      res.json({
        totalFound: items.length,
        items,
        quota,
        truncated: Boolean(parsed.truncated),
      });
    } catch (error: unknown) {
      if (handleAiAccessError(res, error)) return;
      console.error("List import error:", error);
      const info = isQuotaOrModelError(error);
      if (info.isAuthError) {
        res.status(403).json({
          error:
            "La clave de Gemini no es válida o no tiene permisos. Verificala en Settings > Secrets.",
        });
        return;
      }
      if (info.isQuota) {
        res.setHeader("Retry-After", "4");
        res.status(429).json({
          error: info.isRateLimitBurst
            ? "Se alcanzó momentáneamente el límite por minuto de Gemini. Esperá unos segundos y presioná 'Reintentar'."
            : "La clave de Gemini alcanzó su cuota disponible en este proyecto. Verificala en Settings > Secrets o importá planillas Excel/CSV/PDF digitales.",
        });
        return;
      }
      if (info.isTransient) {
        res.status(503).json({
          error:
            "El servicio de lectura está momentáneamente ocupado. Intentá nuevamente en unos segundos.",
        });
        return;
      }
      const message =
        error instanceof Error
          ? error.message
          : "No se pudo leer el archivo para extraer la lista.";
      res.status(500).json({ error: message });
    }
  });

  app.post("/api/purchase/scan-invoice", requireAuth, aiRateLimiter, async (req: Request, res: Response) => {
    try {
      const { pages, textHint, fileName } = req.body as {
        pages?: Array<{ imageBase64?: string; mimeType?: string }>;
        textHint?: string;
        fileName?: string;
      };

      if (!Array.isArray(pages) || pages.length === 0) {
        res.status(400).json({
          error: "Subí o capturá al menos una hoja de la factura o remito para analizar.",
        });
        return;
      }
      if (pages.length > 8) {
        res.status(400).json({
          error: "Se admiten hasta 8 páginas por comprobante.",
        });
        return;
      }

      const allowedMimes = new Set([
        "image/jpeg",
        "image/png",
        "image/webp",
        "application/pdf",
      ]);
      const normalizedPages: Array<{ data: string; mimeType: string }> = [];
      let totalBase64Bytes = 0;

      for (const p of pages) {
        if (!p || typeof p.imageBase64 !== "string" || !p.imageBase64.trim()) {
          continue;
        }
        let mime = String(p.mimeType || "image/jpeg").toLowerCase().trim();
        if (mime === "image/jpg") mime = "image/jpeg";
        if (!allowedMimes.has(mime)) {
          res.status(400).json({
            error: "Formato de hoja no soportado. Usá foto (JPG, PNG, WEBP) o PDF.",
          });
          return;
        }
        const cleanData = p.imageBase64.replace(/^data:[^;]+;base64,/, "").trim();
        if (!cleanData) continue;
        if (cleanData.length > 16 * 1024 * 1024) {
          res.status(413).json({
            error: "Una de las páginas supera el tamaño máximo permitido (12 MB).",
          });
          return;
        }
        totalBase64Bytes += cleanData.length;
        if (totalBase64Bytes > 32 * 1024 * 1024) {
          res.status(413).json({
            error: "El comprobante completo supera el tamaño máximo permitido (24 MB).",
          });
          return;
        }
        normalizedPages.push({ data: cleanData, mimeType: mime });
      }

      if (normalizedPages.length === 0) {
        res.status(400).json({
          error: "No se recibieron imágenes o páginas válidas del comprobante.",
        });
        return;
      }

      const aiCtx = await resolveAiServerAccess(req, {
        endpointKind: "invoice",
        unitsNeeded: normalizedPages.length,
        checkPhotoPurchaseFeature: true,
        enforceQuota: true,
      });

      const parseInvoiceNumber = (val: unknown): number | null => {
        if (typeof val === "number") {
          return Number.isFinite(val) && val >= 0 ? Math.round(val * 100) / 100 : null;
        }
        const str = String(val ?? "")
          .replace(/ars|\$/gi, "")
          .replace(/\s+/g, "")
          .replace(/[()]/g, "")
          .trim();
        if (!str) return null;
        let normalized = str;
        if (/^-?\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(str)) {
          normalized = str.replace(/\./g, "").replace(",", ".");
        } else if (/^-?\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(str)) {
          normalized = str.replace(/,/g, "");
        } else if (str.includes(",") && !str.includes(".")) {
          normalized = str.replace(",", ".");
        }
        const num = Number(normalized);
        if (!Number.isFinite(num)) return null;
        const abs = Math.abs(num);
        return Math.round(abs * 100) / 100;
      };

      const normalizeCuit = (raw: string): string => {
        const digits = raw.replace(/\D/g, "");
        if (digits.length === 11) {
          return `${digits.slice(0, 2)}-${digits.slice(2, 10)}-${digits.slice(10)}`;
        }
        return raw.trim().slice(0, 24);
      };

      const normalizeIsoDate = (raw: string): string => {
        const clean = raw.trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
        const dmy = clean.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})$/);
        if (dmy) {
          const dd = dmy[1].padStart(2, "0");
          const mm = dmy[2].padStart(2, "0");
          const yyyy = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
          return `${yyyy}-${mm}-${dd}`;
        }
        const now = new Date();
        return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
      };

      const normalizeReceiptType = (
        rawType: string
      ):
        | "Factura A"
        | "Factura B"
        | "Factura C"
        | "Remito"
        | "Ticket"
        | "Nota de Credito"
        | "Presupuesto"
        | "Otro" => {
        const t = rawType
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .toLowerCase()
          .trim();
        if (/\bnota\s*de\s*credito\b|\bnc\b/.test(t)) return "Nota de Credito";
        if (/\bfactura\s*a\b|\btipo\s*a\b|\bfc\s*a\b|\bcod\.?\s*0*1\b/.test(t)) return "Factura A";
        if (/\bfactura\s*b\b|\btipo\s*b\b|\bfc\s*b\b|\bcod\.?\s*0*6\b/.test(t)) return "Factura B";
        if (/\bfactura\s*c\b|\btipo\s*c\b|\bfc\s*c\b|\bcod\.?\s*0*11\b/.test(t)) return "Factura C";
        if (/\bremito\b|\brm\b|\brto\b/.test(t)) return "Remito";
        if (/\bticket\b|\btk\b/.test(t)) return "Ticket";
        if (/\bpresupuesto\b|\bcotizacion\b/.test(t)) return "Presupuesto";
        if (/\bfactura\b/.test(t)) return "Factura A";
        return "Otro";
      };

      const inferPaymentTerm = (
        rawTerm: string,
        termDaysVal: number,
        purchaseDateIso: string,
        dueDateIso: string
      ): {
        paymentTerm: "immediate" | "7d" | "15d" | "30d" | "60d" | "90d" | "custom";
        termDays: number;
        dueDate: string;
      } => {
        let days = Number.isFinite(termDaysVal) && termDaysVal >= 0 ? Math.round(termDaysVal) : -1;
        if (days < 0 && /^\d{4}-\d{2}-\d{2}$/.test(purchaseDateIso) && /^\d{4}-\d{2}-\d{2}$/.test(dueDateIso)) {
          const t1 = new Date(`${purchaseDateIso}T00:00:00Z`).getTime();
          const t2 = new Date(`${dueDateIso}T00:00:00Z`).getTime();
          if (Number.isFinite(t1) && Number.isFinite(t2) && t2 >= t1) {
            days = Math.round((t2 - t1) / 86_400_000);
          }
        }
        const termLower = rawTerm.toLowerCase();
        if (days < 0) {
          if (/contado|efectivo|inmediat/.test(termLower)) days = 0;
          else if (/7\s*d/.test(termLower)) days = 7;
          else if (/15\s*d/.test(termLower)) days = 15;
          else if (/30\s*d|cta\.?\s*cte|cuenta\s*corriente/.test(termLower)) days = 30;
          else if (/60\s*d/.test(termLower)) days = 60;
          else if (/90\s*d/.test(termLower)) days = 90;
          else days = 0;
        }
        const presetMap: Record<number, "immediate" | "7d" | "15d" | "30d" | "60d" | "90d"> = {
          0: "immediate",
          7: "7d",
          15: "15d",
          30: "30d",
          60: "60d",
          90: "90d",
        };
        const paymentTerm = presetMap[days] ?? "custom";
        let resolvedDue = dueDateIso;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(resolvedDue)) {
          const [y, m, d] = purchaseDateIso.split("-").map(Number);
          const dt = new Date(y, (m || 1) - 1, d || 1);
          dt.setDate(dt.getDate() + Math.max(0, days));
          resolvedDue = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
        }
        return { paymentTerm, termDays: days, dueDate: resolvedDue };
      };

      const safeFileLabel = typeof fileName === "string" ? fileName.trim().slice(0, 120) : "";
      const safeTextHint = typeof textHint === "string" ? textHint.trim().slice(0, 12000) : "";

      const promptText = `Analizá integralmente esta factura, remito o boleta de compra de proveedor argentino${
        safeFileLabel ? ` ("${safeFileLabel}")` : ""
      } (${normalizedPages.length} página/s).
Extraé TODOS los datos fiscales del proveedor, cabecera del comprobante, cada renglón de mercadería y cada impuesto o percepción.

REGLAS CRÍTICAS DE LECTURA FISCAL Y COMERCIAL ARGENTINA:
1. PROVEEDOR (Emisor arriba a la izquierda — NUNCA confundir con el comprador/cliente receptor):
   - Extraé razón social o nombre comercial ("supplier.name"), CUIT de 11 dígitos ("supplier.cuit"), teléfono, domicilio y email del EMISOR de la factura.
2. CABECERA DEL COMPROBANTE:
   - "receiptType": "Factura A", "Factura B", "Factura C", "Remito", "Ticket", "Nota de Credito", "Presupuesto" u "Otro" (AFIP Cód. 01 -> Factura A, Cód. 06 -> Factura B, Cód. 11 -> Factura C).
   - "receiptNumber": punto de venta + número completo, ej "0003-00045821".
   - "purchaseDate": fecha de emisión en formato YYYY-MM-DD.
   - "paymentCondition": texto tal cual figura (ej: "Cuenta Corriente 30 días", "Contado", "15 días").
   - "termDays": días de plazo (0 si Contado).
   - "dueDate": fecha de vencimiento de pago YYYY-MM-DD si figura.
3. RENGLONES DE PRODUCTOS ("items"):
   - Leé TODAS las líneas de productos de todas las páginas. Ignorá líneas puramente informativas o subtotales.
   - Números argentinos: punto de miles y coma decimal (ej "$ 27.307,50" -> 27307.5).
   - "rawDescription": descripción exacta impresa en la factura.
   - "nombre": nombre comercial limpio del producto sin códigos ni "x6" redundantes (ej: "Catena Zapata Malbec", "Cerveza Patagonia Amber Lager").
   - "bodega": bodega, marca o fabricante.
   - "varietal": cepa, estilo o variedad (ej: "Malbec", "Extra Brut", "IPA", "London Dry").
   - "tipo": categoría exacta entre "Tinto"|"Blanco"|"Rosado"|"Espumante"|"Dulce"|"Vermut"|"Aperitivo"|"Cerveza"|"Whisky"|"Gin"|"Vodka"|"Ron"|"Tequila"|"Cognac"|"Licor"|"Destilado"|"Gaseosas"|"Aguas"|"Snacks"|"Quesos"|"Salames"|"Galletitas"|"Alfajores"|"Chocolates"|"Conservas"|"Hielo"|"Congelados"|"Otro".
   - "volumen": normalizado ("750 ml", "473 ml", "1000 ml", "500 g", etc.).
   - "codigoBarra": SOLO si figura EAN/UPC real de 8 a 14 dígitos.
   - "codigoProveedor": código interno/SKU del proveedor (si es corto < 8 dígitos o alfanumérico).
   - BULTO / CAJA vs UNIDAD:
     * Si la línea indica cajas/bultos (ej "2 Cj", "2 x 6", "Caja 6x750", "Bulto 12 u."): poné "entryMode": "box", "quantity": cantidad de cajas, y "unitsPerBox": unidades por caja (ej 6 o 12).
     * Si se factura por unidad suelta / botellas individuales (ej "12 un.", "6 bot."): poné "entryMode": "unit", "quantity": cantidad de unidades, "unitsPerBox": 1 (o unidades habituales de su caja si se deduce).
     * "priceInputMode": "box" si el precio unitario impreso en la columna corresponde a la CAJA/BULTO, o "unit" si corresponde a cada UNIDAD/BOTELLA.
     * "unitPrice": precio unitario del renglón ANTES de descuento si hay columna % Bonif/Dto aparte, o el precio unitario neto efectivo (en la moneda/base de "priceInputMode").
     * "discountPercent": porcentaje de bonificación/descuento de línea (ej 10 si dice "10%"), sino null.
     * "lineSubtotalNet": importe total neto del renglón ya con descuento aplicado.
     * "priceIncludesTax": false en Factura A (precios netos sin IVA) o true en Factura B / Factura C / Ticket final.
4. IMPUESTOS, PERCEPCIONES Y CARGOS ("taxes"):
   - Extraé cada concepto fiscal al pie (ej: "IVA 21%", "IVA 10.5%", "IVA 27%", "Percepción IVA", "Percepción IIBB", "Impuestos Internos", "Percepción Ganancias", "Tasa Municipal", "Flete").
   - Para cada uno indicá: "label", "kind" ("percent" o "fixed"), "rateOrAmount" (porcentaje si kind="percent" como 21 o 10.5 o 3.5; o el importe $ si no figura alícuota y es fijo), y "amount" (importe total en $ exacto impreso en la factura).
5. TOTALES DE CONTROL ("summary"):
   - "netSubtotal": Subtotal Neto Gravado / No Gravado de la factura.
   - "discountTotal": Descuento global si figura (sino 0).
   - "taxTotal": Suma de impuestos/percepciones impresos.
   - "printedTotal": Importe TOTAL FINAL impreso en el pie del comprobante.${
     safeTextHint
       ? `\n\nTEXTO EXTRAÍDO DEL PDF COMO APOYO EXACTO PARA NÚMEROS, CUIT Y CÓDIGOS:\n${safeTextHint}`
       : ""
   }`;

      const parts: Array<{ inlineData: { mimeType: string; data: string } } | { text: string }> = [
        ...normalizedPages.map((p) => ({
          inlineData: {
            mimeType: p.mimeType,
            data: p.data,
          },
        })),
        { text: promptText },
      ];

      const responseSchema = {
        type: Type.OBJECT,
        properties: {
          supplier: {
            type: Type.OBJECT,
            properties: {
              name: { type: Type.STRING },
              cuit: { type: Type.STRING },
              phone: { type: Type.STRING },
              address: { type: Type.STRING },
              email: { type: Type.STRING },
            },
            required: ["name"],
          },
          receipt: {
            type: Type.OBJECT,
            properties: {
              receiptType: { type: Type.STRING },
              receiptNumber: { type: Type.STRING },
              purchaseDate: { type: Type.STRING },
              paymentCondition: { type: Type.STRING },
              termDays: { type: Type.INTEGER, nullable: true },
              dueDate: { type: Type.STRING },
              notes: { type: Type.STRING },
            },
            required: ["receiptType"],
          },
          items: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                rawDescription: { type: Type.STRING },
                nombre: { type: Type.STRING },
                bodega: { type: Type.STRING },
                varietal: { type: Type.STRING },
                tipo: { type: Type.STRING },
                volumen: { type: Type.STRING },
                codigoBarra: { type: Type.STRING },
                codigoProveedor: { type: Type.STRING },
                entryMode: { type: Type.STRING },
                quantity: { type: Type.NUMBER },
                unitsPerBox: { type: Type.INTEGER },
                priceInputMode: { type: Type.STRING },
                unitPrice: { type: Type.NUMBER },
                discountPercent: { type: Type.NUMBER, nullable: true },
                lineSubtotalNet: { type: Type.NUMBER },
                priceIncludesTax: { type: Type.BOOLEAN },
              },
              required: ["nombre", "quantity"],
            },
          },
          taxes: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                label: { type: Type.STRING },
                kind: { type: Type.STRING },
                rateOrAmount: { type: Type.NUMBER },
                amount: { type: Type.NUMBER },
              },
              required: ["label", "amount"],
            },
          },
          summary: {
            type: Type.OBJECT,
            properties: {
              netSubtotal: { type: Type.NUMBER },
              discountTotal: { type: Type.NUMBER },
              taxTotal: { type: Type.NUMBER },
              printedTotal: { type: Type.NUMBER },
            },
            required: ["printedTotal"],
          },
          warnings: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
        required: ["supplier", "receipt", "items", "taxes", "summary"],
      };

      if (Date.now() < geminiHardCooldownUntil) {
        const waitSec = Math.max(5, Math.ceil((geminiHardCooldownUntil - Date.now()) / 1000));
        res.setHeader("Retry-After", String(waitSec));
        res.status(429).json({
          error:
            "Se alcanzó temporalmente la cuota disponible de Gemini. Esperá unos segundos y reintentá, o activá facturación en Settings > Secrets.",
        });
        return;
      }

      const ai = getAiClient();
      const candidateModels = ["gemini-3.1-flash-lite", "gemini-4-hydrogen"] as const;
      let responseText = "";
      let lastErr: unknown = null;

      for (let i = 0; i < candidateModels.length; i++) {
        const model = candidateModels[i];
        const isHydrogen = model === "gemini-4-hydrogen";
        try {
          await waitForGeminiPacingSlot(550);
          const response = await ai.models.generateContent({
            model,
            contents: { parts },
            config: {
              systemInstruction:
                "Sos un auditor contable y extractor experto de facturas y remitos argentinos (AFIP Factura A/B/C, Remitos, Notas de Crédito). Extraé todos los ítems, cajas/unidades, bonificaciones, IVA, percepciones IIBB/IVA, impuestos internos y totales en JSON estricto sin inventar datos.",
              responseMimeType: "application/json",
              responseSchema,
              mediaResolution: isHydrogen
                ? MediaResolution.MEDIA_RESOLUTION_HIGH
                : MediaResolution.MEDIA_RESOLUTION_MEDIUM,
              abortSignal: AbortSignal.timeout(55000),
              thinkingConfig: {
                thinkingLevel: isHydrogen ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL,
              },
            },
          });
          responseText = (response.text ?? "{}").trim();
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          const info = isQuotaOrModelError(err);
          if (info.isQuota) {
            noteGeminiQuotaError(info);
            if (!info.isRateLimitBurst) {
              break;
            }
            if (i < candidateModels.length - 1) {
              await new Promise((r) =>
                setTimeout(r, Math.min(5000, Math.max(2000, info.retryAfterSeconds * 1000)))
              );
              continue;
            }
            break;
          }
          if (!info.isModelNotFound && !info.isTransient) {
            throw err;
          }
          if (i < candidateModels.length - 1) {
            await new Promise((r) => setTimeout(r, 1500));
          }
        }
      }

      if (lastErr) {
        const info = isQuotaOrModelError(lastErr);
        if (info.isAuthError) {
          res.status(403).json({
            error:
              "La clave de Gemini no es válida o no tiene permisos. Verificala en Settings > Secrets.",
          });
          return;
        }
        if (info.isQuota) {
          res.setHeader("Retry-After", String(info.retryAfterSeconds));
          res.status(429).json({
            error: info.isRateLimitBurst
              ? "Se alcanzó momentáneamente el límite por minuto de Gemini. Intentá nuevamente en unos segundos."
              : "La clave de Gemini alcanzó su cuota disponible en este proyecto. Verificala o activá facturación en Settings > Secrets.",
          });
          return;
        }
        throw lastErr;
      }

      const cleanedJson = responseText
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/i, "")
        .trim();
      const rawParsed = JSON.parse(cleanedJson || "{}") as Record<string, unknown>;

      const rawSup = (rawParsed.supplier || {}) as Record<string, unknown>;
      const rawRec = (rawParsed.receipt || {}) as Record<string, unknown>;
      const rawItems = Array.isArray(rawParsed.items)
        ? (rawParsed.items as Array<Record<string, unknown>>)
        : [];
      const rawTaxes = Array.isArray(rawParsed.taxes)
        ? (rawParsed.taxes as Array<Record<string, unknown>>)
        : [];
      const rawSummary = (rawParsed.summary || {}) as Record<string, unknown>;
      const warnings: string[] = Array.isArray(rawParsed.warnings)
        ? rawParsed.warnings.map((w) => String(w || "").trim()).filter(Boolean).slice(0, 6)
        : [];

      const receiptType = normalizeReceiptType(String(rawRec.receiptType || "Factura A"));
      const purchaseDate = normalizeIsoDate(String(rawRec.purchaseDate || ""));
      const termInfo = inferPaymentTerm(
        String(rawRec.paymentCondition || ""),
        Number(rawRec.termDays),
        purchaseDate,
        normalizeIsoDate(String(rawRec.dueDate || ""))
      );

      const defaultIncludesTax =
        receiptType === "Factura B" ||
        receiptType === "Factura C" ||
        receiptType === "Ticket";

      const items = rawItems
        .map((it) => {
          const rawDesc = String(it.rawDescription || it.nombre || "").trim();
          const nombre = String(it.nombre || rawDesc || "").trim();
          if (!nombre) return null;
          const bodega = String(it.bodega || "").trim();
          const varietal = String(it.varietal || "").trim();
          const tipo = normalizeBeverageCategory(
            String(it.tipo || ""),
            `${nombre} ${bodega} ${varietal} ${rawDesc}`
          );
          let volumen = String(it.volumen || "").trim();
          volumen = volumen.replace(/\b(\d)\.(\d{3})\s*(ml|cc|g|gr)\b/gi, "$1$2 $3");
          if (!volumen) {
            volumen = ["Tinto", "Blanco", "Rosado", "Espumante", "Dulce", "Vermut"].includes(tipo)
              ? "750 ml"
              : "Unidad";
          }

          const bcDigits = String(it.codigoBarra || "").replace(/\D/g, "");
          const codigoBarra = bcDigits.length >= 8 && bcDigits.length <= 14 ? bcDigits : "";
          const codigoProveedor = String(it.codigoProveedor || "").trim().slice(0, 32);

          const rawEntryMode = String(it.entryMode || "").toLowerCase().trim();
          let unitsPerBox = Math.max(1, Math.min(200, Math.round(Number(it.unitsPerBox) || 1)));
          const packHint = `${rawDesc} ${volumen}`.match(
            /\b(?:caja\s*(?:x\s*)?(\d{1,2})|bulto\s*(?:x\s*)?(\d{1,2})|(\d{1,2})\s*[x*×]\s*\d{2,4}\s*(?:ml|cc|g|gr))\b/i
          );
          if (unitsPerBox === 1 && packHint) {
            const detected = Number(packHint[1] || packHint[2] || packHint[3]);
            if (Number.isFinite(detected) && detected >= 2 && detected <= 100) {
              unitsPerBox = detected;
            }
          }

          const entryMode: "box" | "unit" =
            rawEntryMode === "box" || (rawEntryMode !== "unit" && unitsPerBox > 1)
              ? "box"
              : "unit";
          const quantity = Math.max(1, Math.round(parseInvoiceNumber(it.quantity) || 1));

          const rawPriceMode = String(it.priceInputMode || "").toLowerCase().trim();
          const priceInputMode: "box" | "unit" =
            entryMode === "box" && rawPriceMode === "box" ? "box" : "unit";

          const rawUnitPrice = parseInvoiceNumber(it.unitPrice) ?? 0;
          const rawLineSubtotal = parseInvoiceNumber(it.lineSubtotalNet) ?? 0;
          const rawDiscount = parseInvoiceNumber(it.discountPercent);
          const discountPercent =
            rawDiscount !== null && rawDiscount > 0 && rawDiscount < 100 ? rawDiscount : null;

          // Compute effective post-discount price matching quantity and priceInputMode
          const denominator = entryMode === "box" && priceInputMode === "unit"
            ? quantity * unitsPerBox
            : quantity;
          let effectivePrice = rawUnitPrice;
          if (discountPercent !== null && rawUnitPrice > 0) {
            const discounted = Math.round(rawUnitPrice * (1 - discountPercent / 100) * 100) / 100;
            if (rawLineSubtotal > 0 && denominator > 0) {
              const fromSubtotal = Math.round((rawLineSubtotal / denominator) * 100) / 100;
              effectivePrice =
                Math.abs(fromSubtotal - discounted) <= Math.max(2, discounted * 0.03)
                  ? fromSubtotal
                  : discounted;
            } else {
              effectivePrice = discounted;
            }
          } else if (effectivePrice <= 0 && rawLineSubtotal > 0 && denominator > 0) {
            effectivePrice = Math.round((rawLineSubtotal / denominator) * 100) / 100;
          }

          const priceIncludesTax =
            typeof it.priceIncludesTax === "boolean"
              ? it.priceIncludesTax
              : defaultIncludesTax;

          const computedSubtotal =
            rawLineSubtotal > 0
              ? rawLineSubtotal
              : Math.round(effectivePrice * denominator * 100) / 100;

          return {
            rawDescription: rawDesc.slice(0, 220),
            nombre: nombre.slice(0, 180),
            bodega: bodega.slice(0, 120),
            varietal: varietal.slice(0, 100),
            tipo,
            volumen: volumen.slice(0, 40),
            codigoBarra,
            codigoProveedor,
            entryMode,
            quantity,
            unitsPerBox: entryMode === "box" ? unitsPerBox : 1,
            priceInputMode,
            unitPrice: Math.round(effectivePrice * 100) / 100,
            discountPercent,
            priceIncludesTax,
            lineSubtotalNet: Math.round(computedSubtotal * 100) / 100,
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      const itemsNetSum = Math.round(
        items.reduce((acc, it) => acc + it.lineSubtotalNet, 0) * 100
      ) / 100;
      const summaryNet = parseInvoiceNumber(rawSummary.netSubtotal) ?? itemsNetSum;
      const discountTotal = parseInvoiceNumber(rawSummary.discountTotal) ?? 0;

      const mapTaxPresetId = (label: string): string | undefined => {
        const l = label
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .toLowerCase();
        if (/perc.*iva|percepcion\s*iva|rg\s*2408/.test(l)) return "perc_iva";
        if (/iibb|ingresos\s*brutos|arba|agip|sircreb/.test(l)) return "perc_iibb";
        if (/interno/.test(l)) return "imp_internos";
        if (/ganancia/.test(l)) return "perc_ganancias";
        if (/municip|tasa/.test(l)) return "perc_municipal";
        if (/flete|envio|acarreo|seguro/.test(l)) return "flete_otros";
        if (/10[.,]5/.test(l) && /iva/.test(l)) return "iva_105";
        if (/27/.test(l) && /iva/.test(l)) return "iva_27";
        if (/21/.test(l) && /iva/.test(l)) return "iva_21";
        if (/\biva\b/.test(l)) return "iva_21";
        return undefined;
      };

      const taxes = rawTaxes
        .map((tx) => {
          const label = String(tx.label || "").trim().slice(0, 80);
          if (!label) return null;
          const amount = parseInvoiceNumber(tx.amount) ?? 0;
          const rawRate = parseInvoiceNumber(tx.rateOrAmount) ?? 0;
          const rawKind = String(tx.kind || "").toLowerCase().trim() === "fixed" ? "fixed" : "percent";
          const presetId = mapTaxPresetId(label);
          if (amount <= 0 && rawRate <= 0) return null;

          // If percent rate reproduces amount closely on summaryNet, keep percent mode;
          // otherwise use exact fixed dollar amount so the invoice total reconciles cleanly.
          let kind: "percent" | "fixed" = rawKind;
          let rateOrAmount = rawRate;
          if (kind === "percent" && rawRate > 0 && amount > 0 && summaryNet > 0) {
            const expectedFromRate = (summaryNet * rawRate) / 100;
            if (Math.abs(expectedFromRate - amount) > Math.max(8, amount * 0.03)) {
              kind = "fixed";
              rateOrAmount = amount;
            }
          } else if (kind === "percent" && rawRate <= 0 && amount > 0) {
            kind = "fixed";
            rateOrAmount = amount;
          } else if (kind === "fixed" && rateOrAmount <= 0 && amount > 0) {
            rateOrAmount = amount;
          }

          return {
            ...(presetId ? { presetId } : {}),
            label,
            kind,
            rateOrAmount: Math.round(rateOrAmount * 100) / 100,
            amount: Math.round(amount * 100) / 100,
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      const taxSum = Math.round(taxes.reduce((acc, t) => acc + t.amount, 0) * 100) / 100;
      const summaryTax = parseInvoiceNumber(rawSummary.taxTotal) ?? taxSum;
      const printedTotal =
        parseInvoiceNumber(rawSummary.printedTotal) ??
        Math.round((summaryNet + summaryTax) * 100) / 100;

      if (items.length === 0) {
        warnings.push("No se detectaron renglones de productos claros; podés revisarlos o tomar otra foto con mejor luz.");
      }

      const quota = await recordTenantAiUsage(aiCtx, {
        invoicePagesScanned: normalizedPages.length,
      });

      res.json({
        supplier: {
          name: String(rawSup.name || "").trim().slice(0, 140),
          cuit: normalizeCuit(String(rawSup.cuit || "")),
          phone: String(rawSup.phone || "").trim().slice(0, 40),
          address: String(rawSup.address || "").trim().slice(0, 180),
          email: String(rawSup.email || "").trim().slice(0, 120),
        },
        receipt: {
          receiptType,
          receiptNumber: String(rawRec.receiptNumber || "").trim().slice(0, 50),
          purchaseDate,
          paymentTerm: termInfo.paymentTerm,
          termDays: termInfo.termDays,
          dueDate: termInfo.dueDate,
          notes: String(rawRec.notes || "").trim().slice(0, 300),
        },
        items,
        taxes,
        summary: {
          netSubtotal: summaryNet,
          discountTotal,
          taxTotal: summaryTax,
          printedTotal,
        },
        warnings,
        quota,
      });
    } catch (error: unknown) {
      if (handleAiAccessError(res, error)) return;
      console.error("Invoice scan error:", error);
      const info = isQuotaOrModelError(error);
      if (info.isAuthError) {
        res.status(403).json({
          error:
            "La clave de Gemini no es válida o no tiene permisos. Verificala en Settings > Secrets.",
        });
        return;
      }
      if (info.isQuota) {
        res.setHeader("Retry-After", "4");
        res.status(429).json({
          error: info.isRateLimitBurst
            ? "Se alcanzó momentáneamente el límite por minuto de Gemini. Intentá nuevamente en unos segundos."
            : "La clave de Gemini alcanzó su cuota disponible en este proyecto. Verificala en Settings > Secrets.",
        });
        return;
      }
      if (info.isTransient) {
        res.status(503).json({
          error:
            "El servicio de lectura está momentáneamente ocupado. Intentá nuevamente en unos segundos.",
        });
        return;
      }
      const message =
        error instanceof Error
          ? error.message
          : "No se pudo analizar el comprobante de compra.";
      res.status(500).json({ error: message });
    }
  });

  app.post("/api/wine/images", requireAuth, standardRateLimiter, async (req: Request, res: Response) => {
    try {
      await resolveAiServerAccess(req, {
        endpointKind: "images",
        unitsNeeded: 0,
        enforceQuota: false,
      });
      const {
        query = "",
        nombre = "",
        bodega = "",
        varietal = "",
        cosecha = "",
        tipo = "",
        fast = false,
      } = req.body as {
        query?: string;
        nombre?: string;
        bodega?: string;
        varietal?: string;
        cosecha?: string;
        tipo?: string;
        fast?: boolean;
      };

      const explicit = query.trim();
      const baseTokens = dedupeWords(
        [bodega, nombre, varietal].filter(Boolean).join(" ")
      );
      const rawQuery = explicit || dedupeWords([baseTokens, cosecha].filter(Boolean).join(" "));

      if (!rawQuery) {
        res.status(400).json({
          error: "Ingresá el nombre del vino o bodega para buscar imágenes.",
        });
        return;
      }

      const searchMode = resolveImageSearchMode(
        tipo,
        `${rawQuery} ${varietal} ${nombre}`
      );

      const needsWineTerm =
        searchMode === "wine" &&
        !/\b(vino|wine|champagne|espumante|malbec|cabernet|chardonnay|torrontes|pinot|syrah|merlot|blend|bonarda|sauvignon)\b/i.test(
          rawQuery
        );
      const needsBottleTerm =
        searchMode === "spirit" && !/\b(botella|bottle)\b/i.test(rawQuery);
      const primaryQuery = needsWineTerm
        ? `${rawQuery} vino`
        : needsBottleTerm
          ? `${rawQuery} botella`
          : rawQuery;

      const cacheKey = normalizeAsciiLower(`${primaryQuery}|${tipo}|${searchMode}|${Boolean(fast)}`);
      const cached = imageResponseCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        res.json(cached.payload);
        return;
      }

      const images = await searchProductImageOptions(primaryQuery, {
        hasExplicitQuery: Boolean(explicit),
        nombre: nombre.trim(),
        bodega: bodega.trim(),
        varietal: varietal.trim(),
        cosecha: cosecha.trim(),
        tipo: tipo.trim(),
        fast: Boolean(fast),
      });

      const payload = {
        query: primaryQuery,
        images,
      };
      if (images.length > 0) {
        setBoundedCache(imageResponseCache, cacheKey, payload);
      }

      res.json(payload);
    } catch (error: unknown) {
      if (handleAiAccessError(res, error)) return;
      console.error("Image search error:", error);
      const message =
        error instanceof Error ? error.message : "Error al buscar imágenes.";
      res.status(500).json({ error: message });
    }
  });

  app.get("/api/image-proxy", requireAuth, standardRateLimiter, async (req: Request, res: Response) => {
    const rawUrl = String(req.query.url || "");
    if (!rawUrl || !rawUrl.startsWith("http")) {
      res.status(400).json({ error: "URL de imagen inválida." });
      return;
    }

    try {
      await assertSafePublicUrl(rawUrl);
      const parsedTarget = new URL(rawUrl);

      const imgRes = await safePublicFetch(rawUrl, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
          Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
          Referer: `${parsedTarget.origin}/`,
        },
        signal: AbortSignal.timeout(6500),
      });

      if (!imgRes.ok) {
        res.status(404).json({ error: "No se pudo descargar la imagen." });
        return;
      }

      let contentType = (imgRes.headers.get("content-type") || "image/jpeg").toLowerCase();
      const buffer = await readResponseBufferWithLimit(imgRes, 5 * 1024 * 1024);

      if (contentType.includes("octet-stream") || !contentType.includes("/")) {
        if (buffer[0] === 0xff && buffer[1] === 0xd8) contentType = "image/jpeg";
        else if (buffer[0] === 0x89 && buffer[1] === 0x50) contentType = "image/png";
        else if (buffer.slice(0, 4).toString("ascii") === "RIFF") contentType = "image/webp";
      }

      if (!contentType.startsWith("image/") || contentType.includes("svg")) {
        res.status(400).json({ error: "El recurso no es una imagen raster válida." });
        return;
      }

      const base64 = buffer.toString("base64");
      const dataUrl = `data:${contentType.split(";")[0]};base64,${base64}`;
      res.json({ dataUrl });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (msg.includes("permitid") || msg.includes("Privad") || msg.includes("límite")) {
        res.status(403).json({ error: msg });
        return;
      }
      res.status(500).json({ error: "No se pudo obtener la imagen remota." });
    }
  });

  // Multi-provider Short URL generator with custom branded alias (spoo.me, v.gd, da.gd, is.gd, TinyURL)
  type ShortenerProviderId = "auto" | "spoo.me" | "v.gd" | "da.gd" | "is.gd" | "tinyurl.com";

  interface ShortenAttemptResult {
    ok: boolean;
    shortUrl?: string;
    provider: Exclude<ShortenerProviderId, "auto">;
    aliasTaken?: boolean;
    errormessage?: string;
  }

  function sanitizeAliasParam(raw: string): string {
    return raw
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[\s-]+/g, "_")
      .replace(/[^a-z0-9_]/g, "")
      .replace(/_+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 30);
  }

  function isSafePublicTargetUrl(rawUrl: string): boolean {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
      const host = parsed.hostname.toLowerCase();
      if (
        host === "localhost" ||
        host.endsWith(".local") ||
        host.startsWith("127.") ||
        host.startsWith("10.") ||
        host.startsWith("192.168.") ||
        host.startsWith("169.254.") ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
        host === "::1" ||
        host.startsWith("[::1]")
      ) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  async function safeParseJsonBody(res: globalThis.Response): Promise<Record<string, unknown> | null> {
    try {
      const text = (await res.text()).trim();
      if (!text.startsWith("{") && !text.startsWith("[")) return null;
      return JSON.parse(text) as Record<string, unknown>;
    } catch {
      return null;
    }
  }

  async function tryShortenWithSpooMe(
    targetUrl: string,
    alias?: string
  ): Promise<ShortenAttemptResult> {
    if (alias && alias.length > 16) {
      return {
        ok: false,
        provider: "spoo.me",
        errormessage: "spoo.me admite alias personalizados de hasta 16 caracteres.",
      };
    }
    try {
      const body = new URLSearchParams({ url: targetUrl });
      if (alias) body.set("alias", alias);
      const res = await safePublicFetch("https://spoo.me/", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
          "User-Agent": "CavaScan-Catalog/1.0",
        },
        body: body.toString(),
        signal: AbortSignal.timeout(6500),
      });
      const data = await safeParseJsonBody(res);
      if (!data) {
        return {
          ok: false,
          provider: "spoo.me",
          errormessage: `spoo.me devolvió HTTP ${res.status}`,
        };
      }
      const rawShort = typeof data.short_url === "string" ? data.short_url.trim() : "";
      if (rawShort) {
        const httpsUrl = rawShort.replace(/^http:\/\//i, "https://");
        if (/^https:\/\/spoo\.me\/[a-zA-Z0-9_-]+$/.test(httpsUrl)) {
          return { ok: true, shortUrl: httpsUrl, provider: "spoo.me" };
        }
      }
      const aliasErr = typeof data.AliasError === "string" ? data.AliasError : "";
      const urlErr = typeof data.UrlError === "string" ? data.UrlError : "";
      const aliasTaken = /already exists|taken|used|unavailable/i.test(aliasErr);
      return {
        ok: false,
        provider: "spoo.me",
        aliasTaken,
        errormessage: aliasErr || urlErr || "spoo.me no pudo generar el enlace.",
      };
    } catch {
      return {
        ok: false,
        provider: "spoo.me",
        errormessage: "No se pudo conectar con spoo.me.",
      };
    }
  }

  async function tryShortenWithIsGdFamily(
    providerHost: "is.gd" | "v.gd",
    targetUrl: string,
    alias?: string
  ): Promise<ShortenAttemptResult> {
    try {
      const qs = new URLSearchParams({
        format: "json",
        url: targetUrl,
      });
      if (alias) {
        qs.set("shorturl", alias);
      }
      const endpoint = `https://${providerHost}/create.php?${qs.toString()}`;
      const res = await safePublicFetch(endpoint, {
        headers: {
          Accept: "application/json",
          "User-Agent": "Mozilla/5.0 (compatible; CavaScan/1.0)",
        },
        signal: AbortSignal.timeout(6500),
      });
      const data = await safeParseJsonBody(res);
      if (!data) {
        return {
          ok: false,
          provider: providerHost,
          errormessage: `${providerHost} rechazó la solicitud (HTTP ${res.status}).`,
        };
      }
      const shortUrl = typeof data.shorturl === "string" ? data.shorturl.trim() : "";
      if (shortUrl.startsWith("https://")) {
        return { ok: true, shortUrl, provider: providerHost };
      }
      const errorcode = typeof data.errorcode === "number" ? data.errorcode : 0;
      const errormessage =
        typeof data.errormessage === "string" ? data.errormessage : "";
      const aliasTaken =
        errorcode === 2 || /already exists|taken|used/i.test(errormessage);
      return {
        ok: false,
        provider: providerHost,
        aliasTaken,
        errormessage: errormessage || `${providerHost} no pudo generar el enlace corto.`,
      };
    } catch {
      return {
        ok: false,
        provider: providerHost,
        errormessage: `No se pudo conectar con ${providerHost}.`,
      };
    }
  }

  async function tryShortenWithDaGd(
    targetUrl: string,
    alias?: string
  ): Promise<ShortenAttemptResult> {
    if (alias && /[^a-zA-Z0-9]/.test(alias)) {
      return {
        ok: false,
        provider: "da.gd",
        errormessage: "da.gd solo admite letras y números sin guión bajo en alias personalizados.",
      };
    }
    try {
      const qs = new URLSearchParams({ url: targetUrl });
      if (alias) qs.set("shorturl", alias);
      const res = await safePublicFetch(`https://da.gd/s?${qs.toString()}`, {
        headers: { "User-Agent": "CavaScan-Catalog/1.0" },
        signal: AbortSignal.timeout(6500),
      });
      const text = (await res.text()).trim();
      if (res.ok && /^https:\/\/da\.gd\/[a-zA-Z0-9_-]+$/.test(text)) {
        return { ok: true, shortUrl: text, provider: "da.gd" };
      }
      const aliasTaken = /already taken|exists|used/i.test(text);
      return {
        ok: false,
        provider: "da.gd",
        aliasTaken,
        errormessage: text.slice(0, 160) || "da.gd no pudo generar el enlace.",
      };
    } catch {
      return {
        ok: false,
        provider: "da.gd",
        errormessage: "No se pudo conectar con da.gd.",
      };
    }
  }

  async function tryShortenWithTinyUrl(targetUrl: string): Promise<ShortenAttemptResult> {
    try {
      const tinyRes = await safePublicFetch(
        `https://tinyurl.com/api-create.php?url=${encodeURIComponent(targetUrl)}`,
        {
          headers: { "User-Agent": "CavaScan-Catalog/1.0" },
          signal: AbortSignal.timeout(6500),
        }
      );
      const tinyText = (await tinyRes.text()).trim();
      if (tinyRes.ok && /^https:\/\/tinyurl\.com\/[a-zA-Z0-9_-]+$/.test(tinyText)) {
        return { ok: true, shortUrl: tinyText, provider: "tinyurl.com" };
      }
      return {
        ok: false,
        provider: "tinyurl.com",
        errormessage: "TinyURL no devolvió un enlace válido.",
      };
    } catch {
      return {
        ok: false,
        provider: "tinyurl.com",
        errormessage: "No se pudo conectar con TinyURL.",
      };
    }
  }

  app.post("/api/catalog/short-url", requireAuth, standardRateLimiter, async (req: Request, res: Response) => {
    try {
      const {
        targetUrl = "",
        customAlias = "",
        allowRandomFallback = false,
        provider = "auto",
      } = req.body as {
        targetUrl?: string;
        customAlias?: string;
        allowRandomFallback?: boolean;
        provider?: ShortenerProviderId;
      };

      const cleanTarget = String(targetUrl || "").trim();
      if (!isSafePublicTargetUrl(cleanTarget)) {
        res.status(400).json({
          error:
            "La URL pública del catálogo no es válida para acortar. Usá el enlace https:// público.",
        });
        return;
      }
      await assertSafePublicUrl(cleanTarget);

      const rawAlias = String(customAlias || "").trim();
      const alias = sanitizeAliasParam(rawAlias);
      const validProviders: ShortenerProviderId[] = [
        "auto",
        "spoo.me",
        "v.gd",
        "da.gd",
        "is.gd",
        "tinyurl.com",
      ];
      const requestedProvider: ShortenerProviderId = validProviders.includes(provider)
        ? provider
        : "auto";

      if (requestedProvider !== "tinyurl.com" && rawAlias && alias.length < 5) {
        res.status(400).json({
          error:
            "El alias personalizado debe tener al menos 5 caracteres (letras, números o guion bajo _).",
        });
        return;
      }

      const runProvider = (
        p: Exclude<ShortenerProviderId, "auto">,
        withAlias?: string
      ): Promise<ShortenAttemptResult> => {
        if (p === "spoo.me") return tryShortenWithSpooMe(cleanTarget, withAlias);
        if (p === "v.gd") return tryShortenWithIsGdFamily("v.gd", cleanTarget, withAlias);
        if (p === "is.gd") return tryShortenWithIsGdFamily("is.gd", cleanTarget, withAlias);
        if (p === "da.gd") return tryShortenWithDaGd(cleanTarget, withAlias);
        return tryShortenWithTinyUrl(cleanTarget);
      };

      if (requestedProvider === "tinyurl.com") {
        const tinyAttempt = await tryShortenWithTinyUrl(cleanTarget);
        if (tinyAttempt.ok && tinyAttempt.shortUrl) {
          res.json({
            shortUrl: tinyAttempt.shortUrl,
            aliasUsed: "",
            provider: "tinyurl.com",
            isCustomAlias: false,
          });
          return;
        }
        res.status(502).json({
          error: tinyAttempt.errormessage || "No se pudo acortar con TinyURL.",
        });
        return;
      }

      if (alias && !allowRandomFallback) {
        const chain: Array<Exclude<ShortenerProviderId, "auto">> =
          requestedProvider === "auto"
            ? alias.length <= 16
              ? ["spoo.me", "v.gd", "is.gd", "da.gd"]
              : ["v.gd", "is.gd", "da.gd", "spoo.me"]
            : [requestedProvider];

        let anyAliasTaken = false;
        let lastMessage = "";

        for (const p of chain) {
          const attempt = await runProvider(p, alias);
          if (attempt.ok && attempt.shortUrl) {
            const actualAlias = attempt.shortUrl.split("/").pop() || alias;
            res.json({
              shortUrl: attempt.shortUrl,
              aliasUsed: actualAlias,
              provider: attempt.provider,
              isCustomAlias: true,
            });
            return;
          }
          if (attempt.aliasTaken) anyAliasTaken = true;
          if (attempt.errormessage) lastMessage = attempt.errormessage;
        }

        const yearSuffix = String(new Date().getFullYear()).slice(-2);
        const suggestedAlias = alias.endsWith(`_${yearSuffix}`)
          ? `${alias.slice(0, 23)}_ar`
          : `${alias.slice(0, 24)}_${yearSuffix}`;

        res.status(anyAliasTaken ? 409 : 502).json({
          aliasTaken: anyAliasTaken,
          suggestedAlias,
          error: anyAliasTaken
            ? `El alias "${alias}" ya está en uso. Probá con "${suggestedAlias}" u otro acortador.`
            : lastMessage || "No se pudo registrar ese alias personalizado.",
        });
        return;
      }

      // Automatic random short URL chain
      const randomChain: Array<Exclude<ShortenerProviderId, "auto">> =
        requestedProvider === "auto"
          ? ["spoo.me", "tinyurl.com", "v.gd", "da.gd", "is.gd"]
          : [requestedProvider, "spoo.me", "tinyurl.com"];

      for (const p of randomChain) {
        const attempt = await runProvider(p);
        if (attempt.ok && attempt.shortUrl) {
          res.json({
            shortUrl: attempt.shortUrl,
            aliasUsed: "",
            provider: attempt.provider,
            isCustomAlias: false,
          });
          return;
        }
      }

      res.status(502).json({
        error:
          "Ningún servicio acortador respondió correctamente en este momento. Podés compartir igualmente tu enlace directo con el nombre de la empresa.",
      });
    } catch (error: unknown) {
      console.error("Short URL error:", error);
      res.status(500).json({
        error: "Ocurrió un error al generar el enlace corto.",
      });
    }
  });

  // ---------- AFIP / ARCA Independent Fiscal Invoicing Routes ----------
  // Reuses fsProjectId, fsDatabaseId, and extractBearerToken defined above.

  async function resolveArcaServerContext(
    req: Request,
    requestedOwnerUid: string,
    action: "configure" | "issue" | "creditNote"
  ): Promise<{ ownerUid: string; bearerToken: string; callerUid: string; callerEmail: string; isSuperAdmin: boolean }> {
    const authUser = (req as AuthenticatedRequest).authUser;
    const bearerToken = extractBearerToken(req);
    if (!authUser || !bearerToken) {
      throw Object.assign(new Error("Sesión no autenticada."), { statusCode: 401 });
    }
    const cleanOwnerUid = String(requestedOwnerUid || authUser.uid)
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, "");
    if (!cleanOwnerUid) {
      throw Object.assign(new Error("Identificador de comercio inválido."), { statusCode: 400 });
    }
    const isSuperAdmin = Boolean(authUser.isSuperAdmin);

    if (!isSuperAdmin && authUser.uid !== cleanOwnerUid) {
      const empEmail = authUser.email.toLowerCase();
      const empDoc = await firestoreRestGetDoc({
        projectId: fsProjectId,
        databaseId: fsDatabaseId,
        bearerToken,
        collectionPath: "employeeDirectory",
        docId: empEmail,
      });
      const emp = empDoc.data;
      if (!empDoc.exists || !emp || emp.active !== true || emp.cuenta_padre_id !== cleanOwnerUid) {
        throw Object.assign(new Error("No tenés autorización para operar en este comercio."), { statusCode: 403 });
      }
      const gp = (emp.granularPermissions as Record<string, Record<string, unknown>> | undefined)?.arcaFiscal;
      const defaultAllowed = action === "issue";
      const actionAllowed = typeof gp?.[action] === "boolean" ? Boolean(gp[action]) : defaultAllowed;
      if (!actionAllowed) {
        throw Object.assign(new Error("Tu usuario no tiene permiso granular para esta acción fiscal."), { statusCode: 403 });
      }
    }

    const tenantDoc = await firestoreRestGetDoc({
      projectId: fsProjectId,
      databaseId: fsDatabaseId,
      bearerToken,
      collectionPath: "saasTenants",
      docId: cleanOwnerUid,
    });
    const { todayIso } = getArgentinaDateAndMonthKey();
    if (!isSuperAdmin) {
      if (!tenantDoc.exists || !tenantDoc.data) {
        throw Object.assign(new Error("Tu cuenta SaaS no está registrada como activa."), { statusCode: 403 });
      }
      if (tenantDoc.data.status !== "active") {
        throw Object.assign(new Error("Tu cuenta SaaS debe estar activa para operar facturación ARCA."), { statusCode: 403 });
      }
      const exp = String(tenantDoc.data.expiresAt || "").trim();
      if (exp && /^\d{4}-\d{2}-\d{2}$/.test(exp) && exp < todayIso) {
        throw Object.assign(new Error(`Tu licencia SaaS venció el ${exp}. Renová tu plan para facturar.`), { statusCode: 403 });
      }
      const mods = tenantDoc.data.modules as Record<string, unknown> | undefined;
      if (mods && mods.arcaFiscal === false) {
        throw Object.assign(new Error("El módulo Facturación ARCA no está habilitado en tu plan."), { statusCode: 403 });
      }
    }

    return {
      ownerUid: cleanOwnerUid,
      bearerToken,
      callerUid: authUser.uid,
      callerEmail: authUser.email,
      isSuperAdmin,
    };
  }

  function buildArcaSecretFields(params: {
    ownerUid: string;
    environment: ArcaEnvironment;
    existing: Record<string, unknown> | null;
    encryptedKey?: EncryptedEnvelope;
    encryptedApiToken?: EncryptedEnvelope;
    certificatePem?: string;
    certSubject?: string;
    certSerial?: string;
    certValidTo?: string;
    apiProviderId?: ArcaApiProviderId;
    apiProviderEndpoint?: string;
  }) {
    const merged: Record<string, unknown> = {
      ...(params.existing || {}),
      ownerId: params.ownerUid,
      environment: params.environment,
    };
    if (params.encryptedKey) merged.encryptedKey = params.encryptedKey;
    if (params.encryptedApiToken) merged.encryptedApiToken = params.encryptedApiToken;
    if (params.certificatePem !== undefined) merged.certificatePem = params.certificatePem;
    if (params.certSubject !== undefined) merged.certSubject = params.certSubject;
    if (params.certSerial !== undefined) merged.certSerial = params.certSerial;
    if (params.certValidTo !== undefined) merged.certValidTo = params.certValidTo;
    if (params.apiProviderId !== undefined) merged.apiProviderId = params.apiProviderId;
    if (params.apiProviderEndpoint !== undefined) merged.apiProviderEndpoint = params.apiProviderEndpoint;
    delete merged.createdAt;
    delete merged.updatedAt;

    const fields: Record<string, ReturnType<typeof jsToFirestoreValue>> = {};
    for (const [k, v] of Object.entries(merged)) {
      if (v !== undefined) {
        fields[k] = jsToFirestoreValue(v);
      }
    }
    return fields;
  }

  app.post("/api/arca/generate-csr", requireAuth, standardRateLimiter, async (req: Request, res: Response) => {
    try {
      const body = req.body as {
        ownerUid?: string;
        cuit?: string;
        razonSocial?: string;
        cnAlias?: string;
        environment?: ArcaEnvironment;
      };
      const ctx = await resolveArcaServerContext(req, body.ownerUid || "", "configure");
      if (!ctx.isSuperAdmin && ctx.callerUid !== ctx.ownerUid) {
        res.status(403).json({ error: "Solo el titular puede generar claves fiscales ARCA." });
        return;
      }

      const environment: ArcaEnvironment =
        body.environment === "produccion" ? "produccion" : "homologacion";
      const { privateKeyPem, csrPem } = await generateRsaKeyAndCsr({
        cuit: String(body.cuit || ""),
        razonSocial: String(body.razonSocial || ""),
        cnAlias: String(body.cnAlias || "CavaScanPOS"),
      });

      const encryptedKey = await encryptVaultSecret(privateKeyPem);
      const existingSecret = await firestoreRestGetDoc({
        projectId: fsProjectId,
        databaseId: fsDatabaseId,
        bearerToken: ctx.bearerToken,
        collectionPath: "arcaSecrets",
        docId: ctx.ownerUid,
      });

      const fields = buildArcaSecretFields({
        ownerUid: ctx.ownerUid,
        environment,
        existing: existingSecret.data,
        encryptedKey,
      });

      await firestoreRestCommitDoc({
        projectId: fsProjectId,
        databaseId: fsDatabaseId,
        bearerToken: ctx.bearerToken,
        collectionPath: "arcaSecrets",
        docId: ctx.ownerUid,
        fields,
        preserveCreatedAtIso:
          typeof existingSecret.data?.createdAt === "string"
            ? existingSecret.data.createdAt
            : undefined,
      });

      res.json({
        ok: true,
        csrPem,
        hasPrivateKey: true,
        environment,
      });
    } catch (error: unknown) {
      const status =
        error && typeof error === "object" && "statusCode" in error && typeof error.statusCode === "number"
          ? error.statusCode
          : 400;
      const msg = error instanceof Error ? error.message : "No se pudo generar la solicitud CSR.";
      res.status(status).json({ error: msg });
    }
  });

  app.post("/api/arca/credentials/direct", requireAuth, standardRateLimiter, async (req: Request, res: Response) => {
    try {
      const body = req.body as {
        ownerUid?: string;
        environment?: ArcaEnvironment;
        cuit?: string;
        certificatePem?: string;
        privateKeyPem?: string;
      };
      const ctx = await resolveArcaServerContext(req, body.ownerUid || "", "configure");
      if (!ctx.isSuperAdmin && ctx.callerUid !== ctx.ownerUid) {
        res.status(403).json({ error: "Solo el titular puede cargar credenciales ARCA." });
        return;
      }

      const certPem = String(body.certificatePem || "").trim();
      const manualKeyPem = String(body.privateKeyPem || "").trim();
      if (!certPem && !manualKeyPem) {
        res.status(400).json({ error: "Subí al menos el archivo .crt de ARCA o una clave privada .key." });
        return;
      }

      const environment: ArcaEnvironment =
        body.environment === "produccion" ? "produccion" : "homologacion";
      const existingSecret = await firestoreRestGetDoc({
        projectId: fsProjectId,
        databaseId: fsDatabaseId,
        bearerToken: ctx.bearerToken,
        collectionPath: "arcaSecrets",
        docId: ctx.ownerUid,
      });

      let encryptedKey = existingSecret.data?.encryptedKey as EncryptedEnvelope | undefined;
      let keyToVerify = manualKeyPem;
      if (manualKeyPem) {
        if (!manualKeyPem.includes("PRIVATE KEY")) {
          res.status(400).json({ error: "El archivo .key no parece una clave privada PEM válida." });
          return;
        }
        encryptedKey = await encryptVaultSecret(manualKeyPem);
      } else if (encryptedKey?.ciphertext) {
        keyToVerify = await decryptVaultSecret(encryptedKey);
      }

      let certMeta: {
        subject: string;
        serialNumber: string;
        validToIso: string;
        cuitMatched: boolean;
      } | null = null;

      if (certPem) {
        certMeta = inspectX509Certificate({
          certificatePem: certPem,
          privateKeyPem: keyToVerify || undefined,
          expectedCuit: String(body.cuit || ""),
        });
      }

      const fields = buildArcaSecretFields({
        ownerUid: ctx.ownerUid,
        environment,
        existing: existingSecret.data,
        ...(encryptedKey ? { encryptedKey } : {}),
        ...(certPem ? { certificatePem: certPem } : {}),
        ...(certMeta
          ? {
              certSubject: certMeta.subject,
              certSerial: certMeta.serialNumber,
              certValidTo: certMeta.validToIso,
            }
          : {}),
      });

      await firestoreRestCommitDoc({
        projectId: fsProjectId,
        databaseId: fsDatabaseId,
        bearerToken: ctx.bearerToken,
        collectionPath: "arcaSecrets",
        docId: ctx.ownerUid,
        fields,
        preserveCreatedAtIso:
          typeof existingSecret.data?.createdAt === "string"
            ? existingSecret.data.createdAt
            : undefined,
      });

      res.json({
        ok: true,
        hasPrivateKey: Boolean(encryptedKey?.ciphertext),
        hasCertificate: Boolean(certPem || existingSecret.data?.certificatePem),
        certSubject: certMeta?.subject ?? String(existingSecret.data?.certSubject || ""),
        certSerial: certMeta?.serialNumber ?? String(existingSecret.data?.certSerial || ""),
        certValidTo: certMeta?.validToIso ?? String(existingSecret.data?.certValidTo || ""),
        cuitMatched: certMeta ? certMeta.cuitMatched : true,
      });
    } catch (error: unknown) {
      const status =
        error && typeof error === "object" && "statusCode" in error && typeof error.statusCode === "number"
          ? error.statusCode
          : 400;
      const msg = error instanceof Error ? error.message : "No se pudieron guardar las credenciales ARCA.";
      res.status(status).json({ error: msg });
    }
  });

  app.post("/api/arca/credentials/api-provider", requireAuth, standardRateLimiter, async (req: Request, res: Response) => {
    try {
      const body = req.body as {
        ownerUid?: string;
        environment?: ArcaEnvironment;
        providerId?: ArcaApiProviderId;
        endpoint?: string;
        apiToken?: string;
      };
      const ctx = await resolveArcaServerContext(req, body.ownerUid || "", "configure");
      if (!ctx.isSuperAdmin && ctx.callerUid !== ctx.ownerUid) {
        res.status(403).json({ error: "Solo el titular puede configurar credenciales de proveedor API." });
        return;
      }

      const providerId: ArcaApiProviderId =
        body.providerId === "tusfacturas" || body.providerId === "custom_rest"
          ? body.providerId
          : "afipsdk";
      const cleanToken = String(body.apiToken || "").trim();
      const cleanEndpoint = String(body.endpoint || "").trim().slice(0, 300);

      if (!cleanToken) {
        res.status(400).json({ error: "Ingresá el API Token o clave de acceso del proveedor." });
        return;
      }
      if (providerId === "custom_rest") {
        if (!cleanEndpoint) {
          res.status(400).json({ error: "Ingresá la URL HTTPS del endpoint personalizado." });
          return;
        }
        await assertSafePublicUrl(cleanEndpoint);
      }

      const environment: ArcaEnvironment =
        body.environment === "produccion" ? "produccion" : "homologacion";
      const encryptedApiToken = await encryptVaultSecret(cleanToken);
      const existingSecret = await firestoreRestGetDoc({
        projectId: fsProjectId,
        databaseId: fsDatabaseId,
        bearerToken: ctx.bearerToken,
        collectionPath: "arcaSecrets",
        docId: ctx.ownerUid,
      });

      const fields = buildArcaSecretFields({
        ownerUid: ctx.ownerUid,
        environment,
        existing: existingSecret.data,
        encryptedApiToken,
        apiProviderId: providerId,
        apiProviderEndpoint: cleanEndpoint,
      });

      await firestoreRestCommitDoc({
        projectId: fsProjectId,
        databaseId: fsDatabaseId,
        bearerToken: ctx.bearerToken,
        collectionPath: "arcaSecrets",
        docId: ctx.ownerUid,
        fields,
        preserveCreatedAtIso:
          typeof existingSecret.data?.createdAt === "string"
            ? existingSecret.data.createdAt
            : undefined,
      });

      res.json({ ok: true, hasApiToken: true, providerId });
    } catch (error: unknown) {
      const status =
        error && typeof error === "object" && "statusCode" in error && typeof error.statusCode === "number"
          ? error.statusCode
          : 400;
      const msg = error instanceof Error ? error.message : "No se pudo guardar el token del proveedor API.";
      res.status(status).json({ error: msg });
    }
  });

  app.post("/api/arca/test-connection", requireAuth, standardRateLimiter, async (req: Request, res: Response) => {
    try {
      const body = req.body as { ownerUid?: string };
      const ctx = await resolveArcaServerContext(req, body.ownerUid || "", "configure");

      const [cfgDoc, secDoc] = await Promise.all([
        firestoreRestGetDoc({
          projectId: fsProjectId,
          databaseId: fsDatabaseId,
          bearerToken: ctx.bearerToken,
          collectionPath: "arcaConfigs",
          docId: ctx.ownerUid,
        }),
        firestoreRestGetDoc({
          projectId: fsProjectId,
          databaseId: fsDatabaseId,
          bearerToken: ctx.bearerToken,
          collectionPath: "arcaSecrets",
          docId: ctx.ownerUid,
        }),
      ]);

      if (!cfgDoc.exists || !cfgDoc.data) {
        res.status(400).json({ error: "Primero guardá los datos fiscales del Paso 1 (CUIT y Punto de Venta)." });
        return;
      }

      const cfg = cfgDoc.data;
      const connectionMode = cfg.connectionMode === "api_provider" ? "api_provider" : "direct_cert";
      const environment: ArcaEnvironment = cfg.environment === "produccion" ? "produccion" : "homologacion";
      const cuit = cleanCuitDigits(String(cfg.cuit || ""));

      if (!validateArgentineCuitServer(cuit)) {
        res.status(400).json({ error: "El CUIT guardado no es válido." });
        return;
      }

      if (connectionMode === "api_provider") {
        const encTok = secDoc.data?.encryptedApiToken as EncryptedEnvelope | undefined;
        if (!encTok?.ciphertext) {
          res.status(400).json({ error: "Falta cargar y guardar el API Token del proveedor externo." });
          return;
        }
        await decryptVaultSecret(encTok);
        const endpoint =
          cfg.apiProviderId === "tusfacturas"
            ? "https://www.tusfacturas.app"
            : cfg.apiProviderId === "custom_rest"
              ? String(cfg.apiProviderEndpoint || "")
              : "https://app.afipsdk.com";
        if (endpoint) {
          await assertSafePublicUrl(endpoint);
        }
        res.json({
          ok: true,
          message: `Token encriptado verificado y listo para proveedor ${String(cfg.apiProviderId || "afipsdk")} (${environment}).`,
          lastCbteAuthorized: null,
          pointsOfSale: [Number(cfg.pointOfSale || 1)],
        });
        return;
      }

      const certPem = String(secDoc.data?.certificatePem || "").trim();
      const encKey = secDoc.data?.encryptedKey as EncryptedEnvelope | undefined;
      if (!certPem || !encKey?.ciphertext) {
        res.status(400).json({
          error: "Faltan la clave privada (.key) o el certificado (.crt) de ARCA. Completá los Pasos 2 y 3.",
        });
        return;
      }

      const privateKeyPem = await decryptVaultSecret(encKey);
      const result = await testDirectWsfeConnection({
        ownerUid: ctx.ownerUid,
        environment,
        cuit,
        pointOfSale: Number(cfg.pointOfSale || 1),
        emitterCondition: (cfg.ivaCondition as ArcaEmitterIvaCondition) || "monotributo",
        certificatePem: certPem,
        privateKeyPem,
      });
      res.json(result);
    } catch (error: unknown) {
      const status =
        error && typeof error === "object" && "statusCode" in error && typeof error.statusCode === "number"
          ? error.statusCode
          : 502;
      const msg = error instanceof Error ? error.message : "No se pudo verificar la conexión con ARCA.";
      res.status(status).json({ error: msg });
    }
  });

  app.post("/api/arca/emit", requireAuth, standardRateLimiter, async (req: Request, res: Response) => {
    try {
      const body = req.body as {
        ownerUid?: string;
        idempotencyKey?: string;
        customerName?: string;
        docTipo?: ArcaDocTipo;
        docNro?: string;
        condicionIvaReceptorId?: ArcaReceiverIvaId;
        items?: Array<{
          wineId?: string;
          nombre?: string;
          qty?: number;
          unitPrice?: number;
          lineTotal?: number;
          vatRate?: number;
        }>;
        adjustmentAmount?: number;
        total?: number;
        isCreditNote?: boolean;
        associatedInvoice?: {
          id?: string;
          cbteTipo?: ArcaCbteTipo;
          pointOfSale?: number;
          cbteNumero?: number;
          cbteFch?: string;
          cbteFormatted?: string;
        };
      };

      const isCreditNote = Boolean(body.isCreditNote);
      const ctx = await resolveArcaServerContext(
        req,
        body.ownerUid || "",
        isCreditNote ? "creditNote" : "issue"
      );

      const idempotencyKey = String(body.idempotencyKey || "").trim().slice(0, 128);
      if (!idempotencyKey) {
        res.status(400).json({ error: "Falta clave de idempotencia fiscal." });
        return;
      }

      // Check idempotency before requesting CAE from ARCA so double-clicks never double-invoice
      const existingInv = await firestoreRestFindInvoiceByIdempotencyKey({
        projectId: fsProjectId,
        databaseId: fsDatabaseId,
        bearerToken: ctx.bearerToken,
        ownerUid: ctx.ownerUid,
        idempotencyKey,
      });
      if (existingInv && existingInv.cae) {
        res.json({
          ok: true,
          duplicate: true,
          existingInvoice: existingInv,
        });
        return;
      }

      const [cfgDoc, secDoc] = await Promise.all([
        firestoreRestGetDoc({
          projectId: fsProjectId,
          databaseId: fsDatabaseId,
          bearerToken: ctx.bearerToken,
          collectionPath: "arcaConfigs",
          docId: ctx.ownerUid,
        }),
        firestoreRestGetDoc({
          projectId: fsProjectId,
          databaseId: fsDatabaseId,
          bearerToken: ctx.bearerToken,
          collectionPath: "arcaSecrets",
          docId: ctx.ownerUid,
        }),
      ]);

      if (!cfgDoc.exists || !cfgDoc.data) {
        res.status(400).json({
          error: "Configurá primero tus datos fiscales en la pestaña Facturación ARCA antes de emitir.",
        });
        return;
      }

      const cfg = cfgDoc.data;
      const cuit = cleanCuitDigits(String(cfg.cuit || ""));
      const environment: ArcaEnvironment = cfg.environment === "produccion" ? "produccion" : "homologacion";
      const connectionMode = cfg.connectionMode === "api_provider" ? "api_provider" : "direct_cert";
      const emitterCondition: ArcaEmitterIvaCondition =
        cfg.ivaCondition === "responsable_inscripto" || cfg.ivaCondition === "exento"
          ? cfg.ivaCondition
          : "monotributo";
      const pointOfSale = Math.max(1, Math.round(Number(cfg.pointOfSale || 1)));
      const concepto = cfg.concepto === 2 || cfg.concepto === 3 ? cfg.concepto : 1;

      const rawItems = Array.isArray(body.items) ? body.items : [];
      if (rawItems.length === 0) {
        res.status(400).json({ error: "No hay ítems para facturar." });
        return;
      }

      const docTipo: ArcaDocTipo = body.docTipo === 80 || body.docTipo === 96 ? body.docTipo : 99;
      const condIva: ArcaReceiverIvaId =
        body.condicionIvaReceptorId === 1 ||
        body.condicionIvaReceptorId === 4 ||
        body.condicionIvaReceptorId === 6
          ? body.condicionIvaReceptorId
          : 5;

      const emitInput = {
        ownerUid: ctx.ownerUid,
        idempotencyKey,
        customerName: String(body.customerName || "Consumidor Final").slice(0, 150),
        docTipo,
        docNro: String(body.docNro || "0"),
        condicionIvaReceptorId: condIva,
        items: rawItems.map((it) => ({
          wineId: String(it.wineId || ""),
          nombre: String(it.nombre || "Producto").slice(0, 200),
          qty: Math.max(1, Math.round(Number(it.qty) || 1)),
          unitPrice: Math.max(0, Number(it.unitPrice) || 0),
          lineTotal: Math.max(0, Number(it.lineTotal) || 0),
          vatRate: Number.isFinite(Number(it.vatRate)) ? Number(it.vatRate) : 21,
        })),
        adjustmentAmount: Number(body.adjustmentAmount) || 0,
        total: Math.max(0, Number(body.total) || 0),
        isCreditNote,
        associatedInvoice: body.associatedInvoice?.cbteNumero
          ? {
              id: String(body.associatedInvoice.id || ""),
              cbteTipo: (body.associatedInvoice.cbteTipo || 11) as ArcaCbteTipo,
              pointOfSale: Number(body.associatedInvoice.pointOfSale || pointOfSale),
              cbteNumero: Number(body.associatedInvoice.cbteNumero),
              cbteFch: String(body.associatedInvoice.cbteFch || ""),
              cbteFormatted: String(body.associatedInvoice.cbteFormatted || ""),
            }
          : undefined,
      };

      if (connectionMode === "api_provider") {
        const encTok = secDoc.data?.encryptedApiToken as EncryptedEnvelope | undefined;
        if (!encTok?.ciphertext) {
          res.status(400).json({ error: "Falta configurar el API Token del proveedor en Conexión ARCA." });
          return;
        }
        const apiToken = await decryptVaultSecret(encTok);
        const authorized = await emitViaApiProvider({
          providerId: (cfg.apiProviderId as ArcaApiProviderId) || "afipsdk",
          endpoint: String(cfg.apiProviderEndpoint || ""),
          apiToken,
          environment,
          cuit,
          pointOfSale,
          emitterCondition,
          concepto,
          input: emitInput,
        });
        res.json({ ok: true, duplicate: false, authorized });
        return;
      }

      const certPem = String(secDoc.data?.certificatePem || "").trim();
      const encKey = secDoc.data?.encryptedKey as EncryptedEnvelope | undefined;
      if (!certPem || !encKey?.ciphertext) {
        res.status(400).json({
          error: "Faltan el certificado (.crt) o la clave privada (.key) en Conexión ARCA.",
        });
        return;
      }

      const privateKeyPem = await decryptVaultSecret(encKey);
      const authorized = await emitDirectWsfeInvoice({
        ownerUid: ctx.ownerUid,
        environment,
        cuit,
        pointOfSale,
        emitterCondition,
        concepto,
        certificatePem: certPem,
        privateKeyPem,
        input: emitInput,
      });

      res.json({ ok: true, duplicate: false, authorized });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : "No se pudo emitir el comprobante en ARCA.";
      let status =
        error && typeof error === "object" && "statusCode" in error && typeof error.statusCode === "number"
          ? error.statusCode
          : 502;
      if (status === 502) {
        const lower = msg.toLowerCase();
        const isDeterministicValidationOrRejection =
          lower.includes("no es válido") ||
          lower.includes("debe tener") ||
          lower.includes("debés asociar") ||
          lower.includes("arca rechazó el comprobante") ||
          lower.includes("arca devolvió error") ||
          lower.includes("arca wsaa rechazó la autenticación") ||
          lower.includes("no corresponde a la clave privada") ||
          lower.includes("faltan el certificado") ||
          lower.includes("falta configurar") ||
          lower.includes("certificado venció");
        if (isDeterministicValidationOrRejection) {
          status = 422;
        }
      }
      res.status(status).json({ error: msg });
    }
  });

  // Dynamic OpenGraph / WhatsApp Link Preview for public storefront catalog routes
  const catalogMetaCache = new Map<
    string,
    { storeName: string; itemCount: number; expiresAt: number }
  >();

  async function fetchPublicCatalogSeoMeta(catalogId = "hermelinda"): Promise<{
    storeName: string;
    itemCount: number;
  }> {
    const safeId = catalogId.replace(/[^a-zA-Z0-9_-]/g, "") || "hermelinda";
    const cached = catalogMetaCache.get(safeId);
    if (cached && cached.expiresAt > Date.now()) {
      return { storeName: cached.storeName, itemCount: cached.itemCount };
    }

    const fallback = {
      storeName: "Hermelinda – Almacén de vinos",
      itemCount: 0,
    };

    try {
      const projectId = firebaseAppletConfig.projectId;
      const databaseId = firebaseAppletConfig.firestoreDatabaseId || "(default)";
      if (!projectId) return fallback;

      const restUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        projectId
      )}/databases/${encodeURIComponent(
        databaseId
      )}/documents/publicCatalogs/${encodeURIComponent(safeId)}`;

      const res = await fetch(restUrl, { signal: AbortSignal.timeout(1500) });
      if (!res.ok) return fallback;
      const docJson = (await res.json()) as {
        fields?: {
          storeName?: { stringValue?: string };
          itemCount?: { integerValue?: string };
          published?: { booleanValue?: boolean };
        };
      };
      const storeName =
        docJson.fields?.storeName?.stringValue?.trim() || fallback.storeName;
      const itemCount = Number(docJson.fields?.itemCount?.integerValue || 0);
      catalogMetaCache.set(safeId, {
        storeName,
        itemCount,
        expiresAt: Date.now() + 25_000,
      });
      return { storeName, itemCount };
    } catch {
      return fallback;
    }
  }

  function escapeHtmlAttr(val: string): string {
    return val
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  function injectCatalogSeoMeta(
    html: string,
    meta: { storeName: string; itemCount: number }
  ): string {
    const title = `${meta.storeName} — Catálogo online`;
    const description =
      meta.itemCount > 0
        ? `Explorá ${meta.itemCount} productos disponibles en ${meta.storeName} y hacé tu pedido online por WhatsApp.`
        : `Explorá el catálogo de productos de ${meta.storeName} y hacé tu pedido online por WhatsApp.`;

    const safeTitle = escapeHtmlAttr(title);
    const safeDesc = escapeHtmlAttr(description);
    const safeStore = escapeHtmlAttr(meta.storeName);

    let out = html
      .replace(/<title>[\s\S]*?<\/title>/i, `<title>${safeTitle}</title>`)
      .replace(
        /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
        `<meta name="description" content="${safeDesc}" />`
      )
      .replace(
        /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i,
        `<meta property="og:title" content="${safeTitle}" />`
      )
      .replace(
        /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i,
        `<meta property="og:description" content="${safeDesc}" />`
      )
      .replace(
        /<meta\s+name="apple-mobile-web-app-title"\s+content="[^"]*"\s*\/?>/i,
        `<meta name="apple-mobile-web-app-title" content="${safeStore}" />`
      );

    if (!/property="og:site_name"/i.test(out)) {
      out = out.replace(
        /<meta\s+property="og:type"/i,
        `<meta property="og:site_name" content="${safeStore}" />\n    <meta property="og:type"`
      );
    }
    return out;
  }

  function isPublicCatalogRequestPath(reqPath: string): boolean {
    if (!reqPath || reqPath === "/" || reqPath === "/index.html") return false;
    if (
      reqPath.startsWith("/api/") ||
      reqPath.startsWith("/assets/") ||
      reqPath.startsWith("/@") ||
      reqPath.startsWith("/src/") ||
      reqPath.startsWith("/node_modules/")
    ) {
      return false;
    }
    const lastSeg = reqPath.split("/").filter(Boolean).pop() || "";
    if (lastSeg.includes(".")) return false;
    return true;
  }

  app.get("/manifest.json", (_req: Request, res: Response) => {
    res.redirect(302, "/manifest.webmanifest");
  });

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: "spa",
    });

    app.get("/@vite/client", async (_req: Request, res: Response, next) => {
      try {
        const result = await vite.transformRequest("/@vite/client");
        if (!result?.code) {
          next();
          return;
        }
        let safeCode = result.code.replace(
          /const transport = normalizeModuleRunnerTransport\(\(\(\) => \{[\s\S]*?\}\)\(\)\);/,
          "const transport = normalizeModuleRunnerTransport({ connect() {}, disconnect() {}, send() {} });"
        );
        if (safeCode === result.code) {
          // Fallback if Vite's client bundle structure differs across patch versions
          safeCode = result.code.replace(
            /createWebSocketModuleRunnerTransport\(\{[\s\S]*?\}\)/g,
            "({ connect() {}, disconnect() {}, send() {} })"
          );
        }
        res.type("application/javascript").send(safeCode);
      } catch {
        next();
      }
    });

    app.use(async (req: Request, res: Response, next) => {
      if (
        req.method === "GET" &&
        req.headers.accept?.includes("text/html") &&
        isPublicCatalogRequestPath(req.path)
      ) {
        try {
          const catalogId =
            typeof req.query.c === "string" && req.query.c.trim()
              ? req.query.c.trim()
              : "hermelinda";
          const [rawHtml, meta] = await Promise.all([
            fs.readFile(path.join(__dirname, "index.html"), "utf-8"),
            fetchPublicCatalogSeoMeta(catalogId),
          ]);
          const seoHtml = injectCatalogSeoMeta(rawHtml, meta);
          const transformed = await vite.transformIndexHtml(req.originalUrl, seoHtml);
          res.status(200).set({ "Content-Type": "text/html" }).end(transformed);
          return;
        } catch {
          // Fall through to Vite middleware
        }
      }
      next();
    });

    app.use((req: Request, res: Response, next) => {
      if (
        req.method === "GET" &&
        !req.path.startsWith("/node_modules/") &&
        !req.path.startsWith("/api/")
      ) {
        res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
      }
      next();
    });

    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, "dist");
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          const base = path.basename(filePath);
          if (
            base === "index.html" ||
            base === "sw.js" ||
            base.startsWith("workbox-") ||
            base === "manifest.webmanifest"
          ) {
            res.setHeader(
              "Cache-Control",
              "no-cache, no-store, must-revalidate"
            );
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader(
              "Cache-Control",
              "public, max-age=31536000, immutable"
            );
          }
        },
      })
    );
    app.get("*", async (req: Request, res: Response) => {
      const indexPath = path.join(distPath, "index.html");
      res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
      if (isPublicCatalogRequestPath(req.path)) {
        try {
          const catalogId =
            typeof req.query.c === "string" && req.query.c.trim()
              ? req.query.c.trim()
              : "hermelinda";
          const [rawHtml, meta] = await Promise.all([
            fs.readFile(indexPath, "utf-8"),
            fetchPublicCatalogSeoMeta(catalogId),
          ]);
          res
            .status(200)
            .set({ "Content-Type": "text/html" })
            .end(injectCatalogSeoMeta(rawHtml, meta));
          return;
        } catch {
          // Fallback to static index.html
        }
      }
      res.sendFile(indexPath);
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`CavaScan servidor escuchando en http://0.0.0.0:${PORT}`);
  });
}

createAppServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
