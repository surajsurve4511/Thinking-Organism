import axios from 'axios';
import { createLogger } from '../shared/logger.js';

const log = createLogger('STRATEGIST:LLM');

// We will read env variables lazily inside the functions to avoid ESM hoisting issues where dotenv config happens after import.

// Use completely free Llama 3.3 70B (OpenRouter) as primary
const PRIMARY_MODEL = 'meta-llama/llama-3.3-70b-instruct:free';
// Use local model as fallback
const FALLBACK_MODEL = 'local-model';

async function tryEndpoint(endpoint, modelName, prompt, headers, timeout, options, isFallback = false) {
  const temperature = options.temperature ?? 0.3;
  const backoffMs = [10000, 30000];
  let lastError;

  for (let attempt = 0; attempt <= backoffMs.length; attempt++) {
    try {
      log.info(`Calling LLM endpoint (${isFallback ? 'Local Fallback' : 'OpenRouter Primary'})...`);
      const response = await axios.post(
        endpoint,
        {
          model: modelName,
          messages: [{ role: 'user', content: prompt }],
          temperature,
          response_format: { type: 'json_object' }
        },
        {
          headers,
          timeout
        }
      );

      const responseText = response.data.choices[0].message.content;
      if (!responseText || responseText.trim() === '') {
        throw new Error('Empty LLM response');
      }

      let parsed;
      try {
        parsed = JSON.parse(responseText);
      } catch {
        const jsonMatch = responseText.match(/```json\s*([\s\S]*?)```/) ||
                          responseText.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          parsed = JSON.parse(jsonMatch[1] || jsonMatch[0]);
        } else {
          throw new Error('LLM response is not valid JSON');
        }
      }

      return parsed;
    } catch (err) {
      lastError = err;
      const isRetryable = err.response?.status === 429 || err.response?.status >= 500 || err.code === 'ECONNABORTED';

      if (isRetryable && attempt < backoffMs.length) {
        const delay = backoffMs[attempt];
        log.warn(`LLM rate limited/error (${err.message}). Backing off ${delay / 1000}s...`);
        await new Promise(resolve => setTimeout(resolve, delay));
        continue;
      }
      
      // If it's a parsing error on attempt 0, append a JSON reminder
      if (err.message?.includes('not valid JSON') && attempt === 0) {
        log.warn('LLM returned invalid JSON, retrying with correction');
        prompt += '\n\nCRITICAL: Your previous response was not valid JSON. Return ONLY a raw JSON object. No markdown, no code blocks, no explanation.';
        continue;
      }

      break; // Exit loop if not retryable or out of retries
    }
  }
  
  throw lastError; // Throw if all retries failed
}

export async function callGemini(prompt, options = {}) {
  const LOCAL_LLM_URL = process.env.LOCAL_LLM_URL;
  const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY;

  if (!LOCAL_LLM_URL && !OPENROUTER_API_KEY) {
    throw new Error('LOCAL_LLM_URL or OPENROUTER_API_KEY must be set in .env');
  }

  let primaryError = null;

  // 1. Try Primary (OpenRouter) if configured
  if (OPENROUTER_API_KEY) {
    const endpoint = 'https://openrouter.ai/api/v1/chat/completions';
    const headers = {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
      'HTTP-Referer': 'http://localhost:3000',
      'X-Title': 'Thinking Organism'
    };
    
    try {
      return await tryEndpoint(endpoint, PRIMARY_MODEL, prompt, headers, 60000, options, false);
    } catch (err) {
      primaryError = err;
      log.error(`OpenRouter completely failed: ${err.message}. ${LOCAL_LLM_URL ? 'Attempting fallback...' : ''}`);
    }
  }

  // 2. Try Fallback (Local llama.cpp) if configured
  if (LOCAL_LLM_URL) {
    const headers = { 'Content-Type': 'application/json' };
    try {
      return await tryEndpoint(LOCAL_LLM_URL, FALLBACK_MODEL, prompt, headers, 120000, options, true);
    } catch (err) {
      log.error(`Local fallback also failed: ${err.message}`);
      throw err; // Throw the fallback error
    }
  }

  // If we reach here, primary failed and no fallback is configured
  throw primaryError || new Error('No LLM endpoints configured correctly.');
}

export async function checkHealth() {
  const LOCAL_LLM_URL = process.env.LOCAL_LLM_URL;
  const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY;

  if (!LOCAL_LLM_URL && !OPENROUTER_API_KEY) {
    return { healthy: false, reason: 'LOCAL_LLM_URL or OPENROUTER_API_KEY not set' };
  }
  return { 
    healthy: true, 
    primary: OPENROUTER_API_KEY ? 'OpenRouter' : 'None',
    fallback: LOCAL_LLM_URL ? 'Local' : 'None'
  };
}

export default { callGemini, checkHealth };
