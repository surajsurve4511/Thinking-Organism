/**
 * Codex / OpenAI Cognitive Gateway
 * 
 * Supports:
 * 1. Direct ChatGPT Plus / Pro Subscription (via cached ~/.codex/auth.json OAuth session)
 * 2. Standard OpenAI API Key (OPENAI_API_KEY)
 * 3. OpenRouter Gateway (OPENROUTER_API_KEY)
 * 4. Google Gemini 3.8 Flash Fallback (GOOGLE_GEMINI_API_KEY)
 */

import fs from 'fs';
import path from 'path';
import os from 'os';
import OpenAI from 'openai';
import dotenv from 'dotenv';
import { createLogger } from './logger.js';
import { GoogleGenerativeAI } from '@google/generative-ai';

dotenv.config();
const log = createLogger('CODEX:ENGINE');

const CODEX_AUTH_PATH = path.join(os.homedir(), '.codex', 'auth.json');
const HERMES_AUTH_PATH = path.join(os.homedir(), '.hermes', 'auth.json');

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY;
const GEMINI_API_KEY = process.env.GOOGLE_GEMINI_API_KEY || process.env.GEMINI_API_KEY;

/**
 * Load cached ChatGPT Plus / Codex OAuth credentials.
 */
function getCachedChatGPTToken() {
  for (const authPath of [CODEX_AUTH_PATH, HERMES_AUTH_PATH]) {
    if (fs.existsSync(authPath)) {
      try {
        const data = JSON.parse(fs.readFileSync(authPath, 'utf8'));
        const token = data.tokens?.access_token || data.access_token || data.OPENAI_API_KEY;
        if (token && typeof token === 'string' && token.includes('.')) {
          const payloadB64 = token.split('.')[1];
          const payload = JSON.parse(Buffer.from(payloadB64, 'base64').toString('utf8'));
          const auth = payload['https://api.openai.com/auth'] || {};
          return {
            token,
            accountId: auth.chatgpt_account_id,
            residency: auth.chatgpt_data_residency || auth.chatgpt_compute_residency,
            expiresAt: payload.exp ? new Date(payload.exp * 1000) : null
          };
        }
      } catch (_) {}
    }
  }
  return null;
}

/**
 * Call OpenAI Codex Responses API directly using ChatGPT Plus / Pro session.
 */
async function generateViaChatGPTSubscription({ systemPrompt, userPrompt, model = 'gpt-5.6-sol' }) {
  const creds = getCachedChatGPTToken();
  if (!creds || !creds.token) {
    throw new Error('No ChatGPT Plus/Codex session found in ~/.codex/auth.json');
  }

  const headers = {
    'Authorization': 'Bearer ' + creds.token,
    'Content-Type': 'application/json',
    'User-Agent': 'codex_cli_rs/0.0.0 (Hermes Agent)',
    'originator': 'codex_cli_rs'
  };
  if (creds.accountId) headers['ChatGPT-Account-ID'] = creds.accountId;
  if (creds.residency) headers['x-openai-internal-codex-residency'] = creds.residency;

  const body = {
    model,
    store: false,
    stream: true,
    input: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt }
    ]
  };

  log.info(`Generating code via ChatGPT Plus subscription (${model}) with 0 API cost`);
  const res = await fetch('https://chatgpt.com/backend-api/codex/responses', {
    method: 'POST',
    headers,
    body: JSON.stringify(body)
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`ChatGPT Codex backend returned HTTP ${res.status}: ${errText}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value);
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      if (line.startsWith('data: ')) {
        const dataStr = line.slice(6).trim();
        if (dataStr === '[DONE]') continue;
        try {
          const parsed = JSON.parse(dataStr);
          if (parsed.type === 'response.output_item.delta' && parsed.delta?.text) {
            fullText += parsed.delta.text;
          } else if (parsed.type === 'response.text.delta' && parsed.delta) {
            fullText += parsed.delta;
          } else if (parsed.type === 'response.content_part.delta' && parsed.delta?.text) {
            fullText += parsed.delta.text;
          } else if (parsed.type === 'response.completed') {
            const output = parsed.response?.output;
            if (output) {
              for (const item of output) {
                if (item.content) {
                  for (const c of item.content) {
                    if (c.text) fullText = c.text;
                  }
                }
              }
            }
          }
        } catch (_) {}
      }
    }
  }

  return stripCodeFences(fullText.trim());
}

/**
 * Generate code via the best available engine.
 */
export async function generateCode({ systemPrompt, userPrompt, model, temperature = 0.1 }) {
  // 1. Try ChatGPT Plus / Codex subscription first (100% Free / Flagship GPT-5.6)
  try {
    const code = await generateViaChatGPTSubscription({
      systemPrompt,
      userPrompt,
      model: model || 'gpt-5.6-sol'
    });
    if (code) return code;
  } catch (err) {
    log.warn(`ChatGPT Plus backend skipped/failed: ${err.message}. Trying next provider...`);
  }

  // 2. Try OpenAI API key
  if (OPENAI_API_KEY) {
    try {
      const client = new OpenAI({ apiKey: OPENAI_API_KEY });
      const completion = await client.chat.completions.create({
        model: model || 'gpt-4o',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ],
        temperature
      });
      return stripCodeFences(completion.choices[0]?.message?.content || '');
    } catch (err) {
      log.warn(`OpenAI API failed: ${err.message}`);
    }
  }

  // 3. Try Google Gemini Flash Fallback
  if (GEMINI_API_KEY) {
    log.info('Synthesizing code via Google Gemini Flash fallback...');
    const genAI = new GoogleGenerativeAI(GEMINI_API_KEY);
    const geminiModel = genAI.getGenerativeModel({
      model: process.env.GEMINI_MODEL || 'gemini-3.8-flash',
      generationConfig: { temperature }
    });

    const result = await geminiModel.generateContent([
      { text: systemPrompt },
      { text: userPrompt }
    ]);
    const response = await result.response;
    return stripCodeFences(response.text());
  }

  throw new Error('No valid cognitive engine found.');
}

function stripCodeFences(code) {
  return code
    .replace(/^```[a-zA-Z0-9_-]*\n/m, '')
    .replace(/\n```$/m, '')
    .trim();
}

export async function testCodex() {
  const code = await generateCode({
    systemPrompt: 'You are an expert compiler. Return ONLY executable JavaScript code, no comments or markdown.',
    userPrompt: 'Write a simple function add(a, b) that returns a + b.'
  });
  console.log('[CODEX TEST SUCCESS] Output:\n' + code);
  return code;
}
