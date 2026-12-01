/**
 * Thinking Organism 2.0 — Retina: Observation, Sensory Transduction & Feature Extraction
 * 
 * Neuroscience Metaphor:
 * In the visual pathway, the Retina is not merely a passive sensor; it is an active
 * outpost of the central nervous system. Photoreceptors transduce electromagnetic waves
 * into graded potentials; horizontal and amacrine cells establish lateral inhibition for
 * contrast enhancement; and retinal ganglion cells perform edge detection, motion parsing,
 * and spatial frequency decomposition before projecting through the optic nerve to the
 * Thalamus (LGN) and Superior Colliculus. In AgentOS, the Retina parses unstructured
 * raw signals (web pages, API responses, terminal logs, and files) into clean, structured
 * representations for cognitive deliberation.
 * 
 * Research Basis:
 * - Sensory Transduction & Multimodal Feature Extraction
 * - DOM Semantic Tree Heuristics (Readability algorithms)
 * - Named Entity Recognition (NER) via Token Boundary Heuristics
 * - ANSI / POSIX Terminal Telemetry Classification
 * - Zod Runtime Schema Validation
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import axios from 'axios';
import * as cheerio from 'cheerio';
import { z } from 'zod';
import { createLogger } from '../../src/shared/logger.js';

const log = createLogger('RETINA:OBSERVER');

/**
 * Validation Schemas for Retina Observations
 */
export const WebObservationSchema = z.object({
  url: z.string().url(),
  title: z.string(),
  description: z.string().optional(),
  headings: z.object({
    h1: z.array(z.string()),
    h2: z.array(z.string()),
    h3: z.array(z.string())
  }),
  mainText: z.string(),
  wordCount: z.number(),
  readingTimeMin: z.number(),
  links: z.array(z.object({
    text: z.string(),
    href: z.string(),
    isExternal: z.boolean()
  })),
  images: z.array(z.object({
    src: z.string(),
    alt: z.string()
  })),
  metadata: z.record(z.string(), z.any()),
  observedAt: z.string()
});

export const TerminalObservationSchema = z.object({
  isSuccess: z.boolean(),
  exitCode: z.number(),
  errors: z.array(z.string()),
  warnings: z.array(z.string()),
  summary: z.string(),
  linesCount: z.number(),
  stackTrace: z.string().nullable(),
  observedAt: z.string()
});

export const EntityExtractionSchema = z.object({
  emails: z.array(z.string()),
  phoneNumbers: z.array(z.string()),
  urls: z.array(z.string()),
  dates: z.array(z.string()),
  companies: z.array(z.string()),
  people: z.array(z.string()),
  locations: z.array(z.string()),
  counts: z.record(z.string(), z.number())
});

export const ContentClassificationSchema = z.object({
  primaryType: z.enum(['error', 'success', 'data', 'instruction', 'question']),
  confidence: z.number(),
  scores: z.object({
    error: z.number(),
    success: z.number(),
    data: z.number(),
    instruction: z.number(),
    question: z.number()
  }),
  reasoning: z.string()
});

/**
 * Observer Class
 * High-performance sensory parser for web, API, terminal, filesystem, and text.
 */
export class Observer {
  /**
   * @param {Object} [options]
   * @param {number} [options.requestTimeoutMs=15000] - Web request timeout
   * @param {string} [options.userAgent] - Custom HTTP User-Agent
   */
  constructor(options = {}) {
    this.requestTimeoutMs = options.requestTimeoutMs || 15000;
    this.userAgent = options.userAgent || 'ThinkingOrganism/2.0 (AgentOS Sensory Transduction Bot)';
    log.info('Retina Observer initialized.');
  }

  /**
   * Fetch and parse a web page into structured semantic entities.
   * 
   * @param {string} url - Target URL to observe
   * @param {Object} [options]
   * @returns {Promise<z.infer<typeof WebObservationSchema>>}
   */
  async observeWebPage(url, options = {}) {
    log.info(`Observing web page: ${url}`);

    try {
      const response = await axios.get(url, {
        timeout: options.timeout || this.requestTimeoutMs,
        headers: {
          'User-Agent': this.userAgent,
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          ...(options.headers || {})
        },
        maxRedirects: 5,
        validateStatus: status => status < 400
      });

      const html = response.data;
      const $ = cheerio.load(typeof html === 'string' ? html : String(html));

      // Remove noise elements (scripts, styles, noscript, svg, navigation bars)
      $('script, style, noscript, svg, nav, footer, header, iframe, link[rel="stylesheet"]').remove();

      // Extract Title
      const title = (
        $('meta[property="og:title"]').attr('content') ||
        $('meta[name="twitter:title"]').attr('content') ||
        $('title').text() ||
        $('h1').first().text() ||
        'Untitled Page'
      ).trim();

      // Extract Description
      const description = (
        $('meta[property="og:description"]').attr('content') ||
        $('meta[name="description"]').attr('content') ||
        $('meta[name="twitter:description"]').attr('content') ||
        ''
      ).trim();

      // Extract Headings
      const h1 = [];
      const h2 = [];
      const h3 = [];
      $('h1').each((_, el) => { const t = $(el).text().trim(); if (t) h1.push(t); });
      $('h2').each((_, el) => { const t = $(el).text().trim(); if (t) h2.push(t); });
      $('h3').each((_, el) => { const t = $(el).text().trim(); if (t) h3.push(t); });

      // Extract Main Text
      // Prefer semantic tags: article, main, or fall back to body
      const contentRoot = $('article').length > 0 ? $('article') : ($('main').length > 0 ? $('main') : $('body'));
      const rawText = contentRoot.text() || '';
      // Clean whitespace
      const mainText = rawText.replace(/\s+/g, ' ').trim();
      const words = mainText ? mainText.split(/\s+/).length : 0;
      const readingTimeMin = Math.ceil(words / 200);

      // Extract Links
      const parsedBaseUrl = new URL(url);
      const links = [];
      $('a[href]').each((_, el) => {
        const href = $(el).attr('href');
        const text = $(el).text().trim();
        if (!href || href.startsWith('#') || href.startsWith('javascript:')) return;

        try {
          const resolved = new URL(href, url);
          const isExternal = resolved.hostname !== parsedBaseUrl.hostname;
          if (text || resolved.href) {
            links.push({
              text: text || resolved.pathname,
              href: resolved.href,
              isExternal
            });
          }
        } catch (_) {}
      });

      // Extract Images
      const images = [];
      $('img[src]').each((_, el) => {
        const src = $(el).attr('src');
        const alt = $(el).attr('alt') || '';
        if (src) {
          try {
            const resolved = new URL(src, url).href;
            images.push({ src: resolved, alt: alt.trim() });
          } catch (_) {
            images.push({ src, alt: alt.trim() });
          }
        }
      });

      // Metadata collection
      const metadata = {};
      $('meta').each((_, el) => {
        const name = $(el).attr('name') || $(el).attr('property');
        const content = $(el).attr('content');
        if (name && content) {
          metadata[name] = content;
        }
      });

      const observation = {
        url,
        title,
        description,
        headings: {
          h1: h1.slice(0, 10),
          h2: h2.slice(0, 20),
          h3: h3.slice(0, 30)
        },
        mainText: mainText.slice(0, 50000), // Cap at 50k chars for memory safety
        wordCount: words,
        readingTimeMin,
        links: links.slice(0, 100),
        images: images.slice(0, 30),
        metadata,
        observedAt: new Date().toISOString()
      };

      return WebObservationSchema.parse(observation);
    } catch (err) {
      log.error(`Failed to observe web page "${url}": ${err.message}`);
      return {
        url,
        title: 'Error observing page',
        description: err.message,
        headings: { h1: [], h2: [], h3: [] },
        mainText: '',
        wordCount: 0,
        readingTimeMin: 0,
        links: [],
        images: [],
        metadata: { error: err.message },
        observedAt: new Date().toISOString()
      };
    }
  }

  /**
   * Parse an API response, detect errors, extract payload structure and latency.
   * 
   * @param {any} response - Axios response, fetch Response, or plain object/string
   * @returns {{ isSuccess: boolean, statusCode: number, data: any, dataType: string, error: string|null, keys: string[], itemCount?: number }}
   */
  observeAPIResponse(response) {
    let statusCode = 200;
    let data = response;
    let headers = {};

    if (response && typeof response === 'object' && ('status' in response || 'data' in response)) {
      statusCode = response.status || 200;
      data = response.data !== undefined ? response.data : response;
      headers = response.headers || {};
    }

    const isHttpError = statusCode >= 400;
    let hasPayloadError = false;
    let errorMessage = null;

    if (typeof data === 'object' && data !== null) {
      if (data.error) {
        hasPayloadError = true;
        errorMessage = typeof data.error === 'object' ? JSON.stringify(data.error) : String(data.error);
      } else if (data.errors && Array.isArray(data.errors) && data.errors.length > 0) {
        hasPayloadError = true;
        errorMessage = data.errors.map(e => (typeof e === 'object' ? JSON.stringify(e) : String(e))).join('; ');
      } else if (data.success === false) {
        hasPayloadError = true;
        errorMessage = data.message || 'API reported success: false';
      }
    } else if (typeof data === 'string' && /^{.*}$/.test(data.trim())) {
      try {
        const parsed = JSON.parse(data);
        return this.observeAPIResponse({ status: statusCode, data: parsed, headers });
      } catch (_) {}
    }

    const isSuccess = !isHttpError && !hasPayloadError;
    const dataType = Array.isArray(data) ? 'array' : (data === null ? 'null' : typeof data);
    const keys = (dataType === 'object' && data !== null) ? Object.keys(data) : [];
    const itemCount = Array.isArray(data) ? data.length : (dataType === 'object' && data !== null ? keys.length : undefined);

    log.info(`API Response observed: status=${statusCode}, isSuccess=${isSuccess}, type=${dataType}`);

    return {
      isSuccess,
      statusCode,
      data,
      dataType,
      error: isSuccess ? null : (errorMessage || `HTTP Status Error ${statusCode}`),
      keys,
      itemCount,
      observedAt: new Date().toISOString()
    };
  }

  /**
   * Parse terminal/shell output, detect ANSI escapes, errors, warnings, and command success.
   * 
   * @param {string|Object} output - Raw terminal string or { stdout, stderr, exitCode }
   * @param {number} [exitCode=0]
   * @returns {z.infer<typeof TerminalObservationSchema>}
   */
  observeTerminalOutput(output, exitCode = 0) {
    let rawText = '';
    let code = exitCode;

    if (output && typeof output === 'object') {
      const stdout = output.stdout || '';
      const stderr = output.stderr || '';
      code = output.exitCode !== undefined ? output.exitCode : (output.code !== undefined ? output.code : exitCode);
      rawText = `${stdout}\n${stderr}`.trim();
    } else {
      rawText = String(output || '');
    }

    // Strip ANSI escape codes
    const cleanText = rawText.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '').trim();
    const lines = cleanText.split('\n');

    const errors = [];
    const warnings = [];
    let stackTrace = null;

    // Detection patterns
    const errorPatterns = [
      /\b(?:error|fatal|fail|failed|failure|syntaxerror|typeerror|referenceerror)\b/i,
      /\bcommand not found\b/i,
      /npm ERR!/i,
      /\bno such file or directory\b/i,
      /\bpermission denied\b/i,
      /\bconnection refused\b/i,
      /\bsegfault\b/i,
      /\buncaught exception\b/i
    ];

    const warningPatterns = [
      /\b(?:warn|warning|deprecated)\b/i,
      /npm warn/i,
      /\bexperimental feature\b/i
    ];

    const stackTraceMarker = /^\s*at\s+[\w.<>$]+(?:\s+\(.*?\))?/;

    let inStack = false;
    const stackLines = [];

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      // Check stack trace line
      if (stackTraceMarker.test(trimmed)) {
        inStack = true;
        stackLines.push(trimmed);
        continue;
      } else if (inStack && /^[A-Z]\w+Error:/.test(trimmed)) {
        stackLines.push(trimmed);
      } else {
        inStack = false;
      }

      // Check error patterns
      if (errorPatterns.some(p => p.test(trimmed))) {
        errors.push(trimmed);
      }
      // Check warning patterns
      else if (warningPatterns.some(p => p.test(trimmed))) {
        warnings.push(trimmed);
      }
    }

    if (stackLines.length > 0) {
      stackTrace = stackLines.join('\n');
    }

    const isSuccess = code === 0 && errors.length === 0;
    const summary = isSuccess
      ? `Command executed successfully (${lines.length} lines output).`
      : `Command failed with exitCode ${code} (${errors.length} errors, ${warnings.length} warnings).`;

    log.info(`Observed terminal output: isSuccess=${isSuccess}, exitCode=${code}, errors=${errors.length}`);

    const result = {
      isSuccess,
      exitCode: code,
      errors: errors.slice(0, 20),
      warnings: warnings.slice(0, 20),
      summary,
      linesCount: lines.length,
      stackTrace,
      observedAt: new Date().toISOString()
    };

    return TerminalObservationSchema.parse(result);
  }

  /**
   * Inspect and analyze a file on the filesystem.
   * 
   * @param {string} filePath - Absolute or relative file path
   * @returns {Promise<Object>}
   */
  async observeFile(filePath) {
    const resolvedPath = path.resolve(filePath);
    log.info(`Observing file: ${resolvedPath}`);

    try {
      const stats = await fs.promises.stat(resolvedPath);
      const ext = path.extname(resolvedPath).toLowerCase();

      // Check if binary by checking known extensions or reading first 512 bytes
      const binaryExts = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.zip', '.tar', '.gz', '.wasm', '.bin', '.exe'];
      let isBinary = binaryExts.includes(ext);

      let lineCount = 0;
      let sha256 = '';
      let contentPreview = '';

      if (!isBinary) {
        const buffer = await fs.promises.readFile(resolvedPath);
        // Check for null bytes indicating binary
        if (buffer.slice(0, 512).includes(0)) {
          isBinary = true;
        } else {
          const text = buffer.toString('utf8');
          const lines = text.split('\n');
          lineCount = lines.length;
          contentPreview = text.slice(0, 2000);
        }
        sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
      } else {
        const head = await fs.promises.readFile(resolvedPath);
        sha256 = crypto.createHash('sha256').update(head).digest('hex');
      }

      return {
        path: resolvedPath,
        exists: true,
        sizeBytes: stats.size,
        extension: ext,
        isBinary,
        lineCount,
        sha256,
        lastModified: stats.mtime.toISOString(),
        contentPreview: isBinary ? '[Binary File]' : contentPreview,
        observedAt: new Date().toISOString()
      };
    } catch (err) {
      log.warn(`File observation failed for ${resolvedPath}: ${err.message}`);
      return {
        path: resolvedPath,
        exists: false,
        error: err.message,
        observedAt: new Date().toISOString()
      };
    }
  }

  /**
   * Extract named entities (companies, people, locations, dates, contacts) from text.
   * 
   * @param {string} text 
   * @returns {z.infer<typeof EntityExtractionSchema>}
   */
  extractEntities(text) {
    if (typeof text !== 'string') {
      return {
        emails: [],
        phoneNumbers: [],
        urls: [],
        dates: [],
        companies: [],
        people: [],
        locations: [],
        counts: { emails: 0, phoneNumbers: 0, urls: 0, dates: 0, companies: 0, people: 0, locations: 0 }
      };
    }

    // 1. Emails
    const emailMatches = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
    const emails = Array.from(new Set(emailMatches));

    // 2. Phone Numbers (US/International standard formats)
    const phoneMatches = text.match(/(?:\+?\d{1,3}[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/g) || [];
    const phoneNumbers = Array.from(new Set(phoneMatches));

    // 3. URLs
    const urlMatches = text.match(/https?:\/\/[^\s"'<>]+/gi) || [];
    const urls = Array.from(new Set(urlMatches));

    // 4. Dates (ISO, slash formats, and written month dates)
    const dateMatches = text.match(
      /\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4})\b/gi
    ) || [];
    const dates = Array.from(new Set(dateMatches));

    // 5. Companies (Named entities with corporate suffixes or tech identifiers)
    const companyMatches = text.match(
      /\b[A-Z][a-zA-Z0-9&'.-]+(?:\s+[A-Z][a-zA-Z0-9&'.-]+)*\s+(?:Inc\.?|LLC|Ltd\.?|Corp\.?|Corporation|Enterprises|Technologies|Solutions|Systems|Labs|Ventures|Group|Software|AI)\b/g
    ) || [];
    const companies = Array.from(new Set(companyMatches));

    // 6. People (Honorifics followed by capitalized names)
    const peopleMatches = text.match(
      /\b(?:Mr\.|Mrs\.|Ms\.|Dr\.|Prof\.)\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)+\b/g
    ) || [];
    const people = Array.from(new Set(peopleMatches));

    // 7. Locations (Cities, States, Street suffixes, ZIP codes)
    const locationMatches = text.match(
      /\b(?:\d+\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*\s+(?:Street|St\.?|Avenue|Ave\.?|Boulevard|Blvd\.?|Road|Rd\.?|Lane|Ln\.?|Drive|Dr\.?|Court|Ct\.?|Way)|[A-Z][a-z]+,\s+[A-Z]{2}\s+\d{5})\b/g
    ) || [];
    const locations = Array.from(new Set(locationMatches));

    const result = {
      emails,
      phoneNumbers,
      urls,
      dates,
      companies,
      people,
      locations,
      counts: {
        emails: emails.length,
        phoneNumbers: phoneNumbers.length,
        urls: urls.length,
        dates: dates.length,
        companies: companies.length,
        people: people.length,
        locations: locations.length,
      }
    };

    return EntityExtractionSchema.parse(result);
  }

  /**
   * Classify text content type across 5 primary categories:
   * 'error' | 'success' | 'data' | 'instruction' | 'question'
   * 
   * @param {string} text 
   * @returns {z.infer<typeof ContentClassificationSchema>}
   */
  classifyContent(text) {
    if (typeof text !== 'string') {
      return {
        primaryType: 'data',
        confidence: 1.0,
        scores: { error: 0, success: 0, data: 1, instruction: 0, question: 0 },
        reasoning: 'Input was not text.'
      };
    }

    const t = text.toLowerCase();

    // Scoring weights
    let errorScore = 0;
    let successScore = 0;
    let dataScore = 0;
    let instructionScore = 0;
    let questionScore = 0;

    // Error markers
    if (/\b(error|exception|fail|failed|failure|crash|fatal|uncaught|reject)\b/.test(t)) errorScore += 3;
    if (/\b(stack trace|line \d+|errno|syntaxerror|typeerror)\b/.test(t)) errorScore += 4;
    if (t.includes('exit code 1') || t.includes('exit code 255')) errorScore += 5;

    // Success markers
    if (/\b(success|succeeded|passed|verified|completed|ok|done|finished)\b/.test(t)) successScore += 3;
    if (/\b(all tests passed|compiled successfully|ready|zero errors)\b/.test(t)) successScore += 5;

    // Data markers
    if (/^[\s\r\n]*(\{|\[)/.test(text.trim()) && /(\}|\])[\s\r\n]*$/.test(text.trim())) dataScore += 6; // Valid JSON structure
    if (/\b(rows|columns|records|dataset|csv|metrics|database|schema)\b/.test(t)) dataScore += 3;
    if (t.includes(':') && (t.match(/:/g) || []).length > 3) dataScore += 2;

    // Instruction markers
    if (/\b(please|ensure|must|should|execute|run|implement|create|update|delete|follow these steps)\b/.test(t)) instructionScore += 3;
    if (/^\s*(?:1\.|2\.|-\s+|\*\s+)/m.test(text)) instructionScore += 3; // numbered or bulleted list

    // Question markers
    if (text.includes('?')) questionScore += (text.match(/\?/g) || []).length * 2.5;
    if (/\b(what|why|how|when|where|who|which|can you|could you|is it|are there)\b/.test(t)) questionScore += 3;

    const scores = {
      error: Math.max(0, errorScore),
      success: Math.max(0, successScore),
      data: Math.max(0, dataScore),
      instruction: Math.max(0, instructionScore),
      question: Math.max(0, questionScore),
    };

    const maxScoreKey = Object.keys(scores).reduce((a, b) => (scores[a] >= scores[b] ? a : b));
    const highestScore = scores[maxScoreKey];
    const totalScore = Object.values(scores).reduce((a, b) => a + b, 0);

    const confidence = totalScore > 0 ? Math.min(1.0, Number((highestScore / totalScore).toFixed(2))) : 0.5;

    const reasoning = `Classified as ${maxScoreKey} based on weighted linguistic markers (score: ${highestScore}/${totalScore}).`;

    const result = {
      primaryType: maxScoreKey,
      confidence,
      scores,
      reasoning
    };

    return ContentClassificationSchema.parse(result);
  }
}
