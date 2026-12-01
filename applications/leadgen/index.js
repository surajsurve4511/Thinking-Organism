/** Practical lead research workflow. Source-backed inputs, deterministic drafts,
 * durable checkpoints and explicit operator review. No automatic outbound sends.
 */
import { z } from 'zod';
import { TaskRuntime, fingerprint } from '../../kernel/runtime/index.js';
import { searchLiveBusinesses } from '../../src/oracle/osm-discovery.js';
import { detectPromptInjection } from '../../src/security/taint.js';
import { createWhatsAppDirectLink, createMailtoLink } from '../../src/state-controller/send-engine.js';

const sourceUrl = z.string().max(2000).url().refine(s => /^https?:\/\//i.test(s), 'Use an HTTP(S) source URL');
const timestamp = z.string().datetime({ offset: true });
export const EvidenceSchema = z.object({
  text: z.string().trim().min(1).max(5000), sourceUrl, observedAt: timestamp,
}).strict();
export const LeadSchema = z.object({
  businessName: z.string().trim().min(1).max(200),
  city: z.string().trim().max(100).default(''),
  placeId: z.string().max(200).optional(),
  phone: z.string().regex(/^\+[1-9]\d{7,14}$/).nullable().default(null),
  email: z.string().email().max(254).nullable().default(null),
  website: sourceUrl.nullable().default(null),
  sourceUrl, observedAt: timestamp,
  evidence: z.array(EvidenceSchema).max(20).default([]),
}).strict();
export const DiscoverySchema = z.object({
  query: z.string().trim().min(1).max(100).default('Restaurants'),
  city: z.string().trim().min(1).max(100).default('Pune'),
  limit: z.number().int().min(1).max(10).default(3),
}).strict();

export function assessLead(rawLead) {
  const lead = LeadSchema.parse(rawLead);
  const screening = detectPromptInjection(JSON.stringify(lead));
  if (screening.isSuspicious) return { state: 'QUARANTINED', qualified: false,
    reason: 'Suspicious source content requires correction before drafting.', angle: null, evidence: [] };
  if (!lead.phone && !lead.email) return { state: 'NEEDS_CONTACT', qualified: false,
    reason: 'No sourced, valid contact is available. Add one from a cited source.', angle: null, evidence: [] };
  const relevant = lead.evidence.filter(e => /\b(slow|wait|waiting|delayed|billing|wrong|mix-ups|overcharged)\b/i.test(e.text));
  const text = relevant.map(e => e.text).join(' ');
  const angle = /\b(billing|wrong|mix-ups|overcharged)\b/i.test(text) ? 'ORDER_ACCURACY' :
    /\b(slow|wait|waiting|delayed)\b/i.test(text) ? 'SPEED_REDUCTION' : 'GENERAL_INQUIRY';
  return { state: relevant.length ? 'EVIDENCE_AVAILABLE' : 'NEEDS_RESEARCH',
    qualified: false, // Source availability is not proof of purchase intent.
    reason: relevant.length ? 'Sourced feedback available; verify relevance and accuracy during review.' :
      'No sourced pain-point evidence. Only a neutral inquiry can be drafted.',
    angle, evidence: relevant, method: 'keyword_rules_v1', confidence: null };
}

export function draftLead(lead, assessment) {
  if (!assessment.angle) return { lead, assessment, draft: null };
  const topic = assessment.angle === 'ORDER_ACCURACY' ? 'order accuracy and kitchen coordination' :
    assessment.angle === 'SPEED_REDUCTION' ? 'QR ordering and wait-time management' : 'your current ordering workflow';
  // No unverified claims about the business, our product or promised improvements.
  return { lead, assessment, draft: {
    subject: `Question for ${lead.businessName}`,
    body: `Hello team at ${lead.businessName}, would you be open to a short conversation about ${topic}? If this is not relevant, please let me know and I will not follow up.`,
    evidence: assessment.evidence,
  } };
}

export function presentTask(task) {
  const result = { ...task, links: null };
  if (task.kind === 'lead-review' && task.status === 'APPROVED' && task.result?.draft) {
    const { lead, draft } = task.result;
    result.links = { whatsapp: createWhatsAppDirectLink(lead.phone, draft.body),
      email: createMailtoLink(lead.email, draft.subject, draft.body) };
  }
  return result;
}

export class LeadGenOrganism {
  constructor({ runtime = new TaskRuntime(), discover = searchLiveBusinesses } = {}) {
    this.runtime = runtime;
    this.runtime.register({ kind: 'lead-review', version: 1, inputSchema: LeadSchema,
      requiresReview: result => Boolean(result.draft),
      steps: [
        { id: 'assess', run: ({ input }) => assessLead(input) },
        { id: 'draft', run: ({ input, state }) => draftLead(input, state.assess) },
      ],
    });
    this.runtime.register({ kind: 'lead-discovery', version: 1, inputSchema: DiscoverySchema,
      steps: [
        { id: 'discover', run: async ({ input, signal }) => {
          const leads = await discover(input.query, input.city, input.limit, { signal });
          return z.array(LeadSchema).max(10).parse(leads);
        } },
        { id: 'queue', run: async ({ taskId, state }) => {
          const ids = [];
          for (const lead of state.discover) {
            const task = await this.runtime.create('lead-review', lead,
              { idempotencyKey: `${taskId}:${fingerprint(lead)}` });
            if (!ids.includes(task.id)) ids.push(task.id);
          }
          return ids;
        } },
      ],
    });
  }

  async initialize() { await this.runtime.initialize(); return { success: true }; }

  async submitLead(input, options) {
    const task = await this.runtime.create('lead-review', input, options);
    return presentTask(await this.runtime.run(task.id));
  }

  async runCycle(options = {}, { idempotencyKey } = {}) {
    const task = await this.runtime.create('lead-discovery', options, { idempotencyKey });
    return this.resume(task.id);
  }

  async resume(id) {
    const task = await this.runtime.run(id);
    if (task.kind === 'lead-discovery' && task.status === 'COMPLETED') {
      const leads = [];
      for (const childId of task.result) leads.push(presentTask(await this.runtime.run(childId)));
      return { task, leads, totalDiscovered: leads.length };
    }
    return presentTask(task);
  }
}

export function createLeadGenOrganism(options) { return new LeadGenOrganism(options); }
export default LeadGenOrganism;
