// Strips active content from an EPUB: scripts, event handlers, forms,
// embedded objects and anything that would load a remote resource. What is
// left is text, pictures and local styles.
import render from "dom-serializer";
import { decodeHTML } from "entities";
import { Element, Text, type ChildNode, type ParentNode } from "domhandler";
import { parseDocument } from "htmlparser2";
import type { FileLimits } from "./index";
import { readZip, writeZip, type ZipEntry } from "./zip";

export function sanitizeEpub(bytes: Uint8Array, limits: FileLimits): Uint8Array {
  const entries = readZip(bytes, limits);
  const kept: ZipEntry[] = [];
  for (const entry of entries) {
    const extension = /\.([^./]+)$/.exec(entry.name.toLowerCase())?.[1] ?? "";
    if (SCRIPT_EXTENSIONS.has(extension)) continue;
    kept.push({ name: entry.name, data: sanitizeEntry(entry, extension) });
  }
  // EPUB requires "mimetype" first.
  kept.sort((a, b) => Number(b.name === "mimetype") - Number(a.name === "mimetype"));
  return writeZip(kept);
}

const SCRIPT_EXTENSIONS = new Set(["js", "mjs", "cjs", "vbs"]);
const HTML_EXTENSIONS = new Set(["html", "htm"]);
const XML_EXTENSIONS = new Set(["xhtml", "xht", "svg", "xml", "opf", "ncx", "smil"]);

function sanitizeEntry(entry: ZipEntry, extension: string): Uint8Array {
  if (entry.name === "mimetype") return entry.data;
  const text = decodeUtf8(entry.data);
  if (text === undefined) return entry.data; // binary: pictures, fonts
  if (extension === "css") return encode(sanitizeCss(text));
  if (HTML_EXTENSIONS.has(extension)) return encode(sanitizeMarkup(text, false));
  // Anything else that is markup is treated as XHTML, whatever its name says.
  if (XML_EXTENSIONS.has(extension) || /^﻿?\s*</.test(text)) return encode(sanitizeMarkup(text, true));
  return entry.data;
}

// ---- Markup ----

/** Elements removed with everything inside them. */
const REMOVED = new Set([
  "script", "iframe", "frame", "frameset", "object", "embed", "applet", "param", "portal",
  "base", "meta", "input", "button", "select", "textarea", "keygen", "datalist", "output",
]);
/** Elements replaced by their contents. */
const UNWRAPPED = new Set(["form", "fieldset"]);
/** Attributes that make the reader fetch something. */
const RESOURCE_ATTRIBUTES = new Set([
  "src", "href", "srcset", "poster", "data", "background", "action", "formaction",
  "codebase", "archive", "longdesc", "lowsrc", "dynsrc", "manifest", "ping", "cite", "usemap",
]);

function sanitizeMarkup(text: string, xmlMode: boolean): string {
  // Text and attributes are kept exactly as written (entities and all) and decoded only to be checked.
  const document = parseDocument(text, { xmlMode, decodeEntities: false });
  sanitizeChildren(document, xmlMode);
  return render(document, { xmlMode, decodeEntities: false });
}

function sanitizeChildren(parent: ParentNode, xmlMode: boolean): void {
  for (const node of [...parent.children]) sanitizeNode(node, xmlMode);
}

function sanitizeNode(node: ChildNode, xmlMode: boolean): void {
  if (!(node instanceof Element)) return;
  const name = localName(node.name);

  if (REMOVED.has(name) || isHrefAnimation(node, name)) return remove(node);
  if (name === "link" && !isLocal(node.attribs.href ?? "")) return remove(node);

  for (const [attribute, raw] of Object.entries(node.attribs)) {
    const value = decodeHTML(raw);
    const lower = attribute.toLowerCase();
    const plain = localName(lower);
    if (plain.startsWith("on")) delete node.attribs[attribute];
    else if (lower === "style") node.attribs[attribute] = escapeAttribute(sanitizeCss(value));
    else if (isDangerousUrl(value)) delete node.attribs[attribute];
    else if (RESOURCE_ATTRIBUTES.has(plain)) {
      const isLink = (name === "a" || name === "area") && plain === "href";
      if (!isLink && !value.split(",").every((candidate) => isLocal(candidate.trim().split(/\s+/)[0] ?? ""))) {
        delete node.attribs[attribute];
      }
    }
  }

  if (name === "style") {
    // In XHTML a style sheet's character references are decoded before it is read; in HTML they are not.
    for (const child of node.children) {
      if (child instanceof Text) {
        child.data = xmlMode ? escapeText(sanitizeCss(decodeHTML(child.data))) : sanitizeCss(child.data);
      }
    }
  }
  sanitizeChildren(node, xmlMode);
  if (UNWRAPPED.has(name)) unwrap(node);
}

/** SVG animations that rewrite a link can smuggle in a script URL. */
function isHrefAnimation(node: Element, name: string): boolean {
  const target = node.attribs.attributeName ?? node.attribs.attributename ?? "";
  return (name === "set" || name.startsWith("animate")) && /href/i.test(target);
}

/** A name without its namespace prefix: "svg:script" is a script. */
function localName(name: string): string {
  return name.toLowerCase().replace(/^[^:]*:(?=.)/, "");
}

function remove(node: ChildNode): void {
  const siblings = node.parent?.children;
  if (siblings) siblings.splice(siblings.indexOf(node), 1);
  node.parent = null;
}

function unwrap(node: Element): void {
  const siblings = node.parent?.children;
  if (!siblings) return;
  for (const child of node.children) child.parent = node.parent;
  siblings.splice(siblings.indexOf(node), 1, ...node.children);
  // Re-link sibling pointers so the serializer and later walks see a consistent tree.
  siblings.forEach((child, i) => {
    child.prev = siblings[i - 1] ?? null;
    child.next = siblings[i + 1] ?? null;
  });
}

function escapeText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;");
}

function escapeAttribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

// ---- URLs ----

/** Script URLs, wherever they appear. */
function isDangerousUrl(value: string): boolean {
  const compact = value.replace(/[\s\u0000-\u001f]/g, "").toLowerCase();
  return /^(javascript|vbscript|livescript):/.test(compact) || /^data:(text\/html|application\/xhtml|image\/svg)/.test(compact);
}

/** A CSS url() or @import target that stays inside the EPUB; CSS escapes could hide a scheme. */
function isSafeCssTarget(target: string): boolean {
  return !target.includes("\\") && isLocal(target) && !isDangerousUrl(target);
}

/** A URL inside the EPUB: relative, a fragment, or an inline raster image. */
function isLocal(value: string): boolean {
  const compact = value.replace(/[\s\u0000-\u001f]/g, "").toLowerCase();
  if (compact.startsWith("//") || compact.startsWith("\\\\")) return false;
  if (/^data:image\/(png|jpeg|gif|webp|avif)[;,]/.test(compact)) return true;
  return !/^[a-z][a-z0-9+.-]*:/.test(compact);
}

// ---- CSS ----

function sanitizeCss(css: string): string {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/@import\s+(?:url\(\s*)?(["']?)([^"')\s;]*)\1\s*\)?[^;]*;?/gi, (rule, _q, target: string) =>
      isSafeCssTarget(target) ? rule : "",
    )
    .replace(/url\(\s*(["']?)(.*?)\1\s*\)/gi, (whole, _q, target: string) =>
      isSafeCssTarget(target) ? whole : "none",
    )
    .replace(/expression\s*\(|-moz-binding|behavior\s*:/gi, "");
}

// ---- Text ----

function decodeUtf8(bytes: Uint8Array): string | undefined {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

function encode(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}
