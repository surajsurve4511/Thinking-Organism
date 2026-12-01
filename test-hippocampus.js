/**
 * Test Suite for Hippocampus Tiered Memory System
 */

import {
  Hippocampus,
  WorkingMemory,
  EpisodicMemory,
  SemanticMemory,
  ProceduralMemory
} from './kernel/hippocampus/index.js';

async function runTests() {
  console.log('==============================================');
  console.log('🧪 RUNNING HIPPOCAMPUS TEST SUITE');
  console.log('==============================================\n');

  let passed = 0;
  let failed = 0;

  function assert(condition, testName) {
    if (condition) {
      console.log(`  ✅ PASS: ${testName}`);
      passed++;
    } else {
      console.error(`  ❌ FAIL: ${testName}`);
      failed++;
    }
  }

  // ==========================================
  // TEST 1: Working Memory
  // ==========================================
  console.log('--- 1. Testing WorkingMemory ---');
  const wm = new WorkingMemory({ maxItems: 4, maxTokenEstimate: 100 });

  const item1 = await wm.add('Goal: Find leads in Austin', 10, 'goal');
  assert(item1.success && item1.item.priority === 10, 'Add item to WorkingMemory');

  const item2 = await wm.add('Observation: Scraped Yelp page for dental clinics', 5, 'observation');
  const item3 = await wm.add('Note: Clinic 1 lacks valid phone', 3, 'observation');
  const item4 = await wm.add('Note: Clinic 2 has active Facebook ad', 7, 'observation');

  assert(wm.items.size === 4, 'WorkingMemory at max capacity (4 items)');

  // Test category filtering
  const obsItems = await wm.get('observation');
  assert(obsItems.success && obsItems.count === 3, 'WorkingMemory get with category filter');

  // Adding 5th item triggers priority eviction (item3 with priority 3 should be evicted)
  const item5 = await wm.add('Goal: Qualify Clinic 2', 9, 'goal');
  assert(item5.success && item5.evicted.length > 0, 'Capacity eviction triggers on add');
  assert(item5.evicted[0].priority === 3, 'Lowest priority item evicted first');

  // Test LRU eviction
  const lruEvict = await wm.evict('lru', 1);
  assert(lruEvict.success && lruEvict.evicted.length === 1, 'LRU eviction succeeds');

  // Test snapshot and restore
  const snapRes = await wm.snapshot();
  assert(snapRes.success && snapRes.snapshot.itemCount === wm.items.size, 'Snapshot captured');

  const restoredWm = new WorkingMemory({ maxItems: 10 });
  const restoreRes = await restoredWm.restore(snapRes.snapshot);
  assert(restoreRes.success && restoreRes.restoredCount === snapRes.snapshot.itemCount, 'Restore from snapshot');

  // Test summarization
  const sumRes = await wm.summarize();
  assert(sumRes.success && typeof sumRes.summary === 'string', 'WorkingMemory summarize succeeds');

  // ==========================================
  // TEST 2: Episodic Memory
  // ==========================================
  console.log('\n--- 2. Testing EpisodicMemory ---');
  const em = new EpisodicMemory({ agentId: 'TEST_RESEARCHER' });
  const emInit = await em.initSchema();
  assert(emInit.success, 'EpisodicMemory schema initialization');

  // Record events
  const ev1 = await em.recordEvent({
    agentId: 'ORACLE',
    action: 'DISCOVER_LEAD',
    input: { query: 'plumbing contractors dallas' },
    output: { count: 12, topLead: 'QuickFix Plumbing' },
    outcome: 'SUCCESS',
    tags: ['oracle', 'discovery'],
    metadata: { source: 'google_maps' }
  });
  assert(ev1.success && typeof ev1.eventId === 'number', 'Record SUCCESS event');

  const ev2 = await em.recordEvent({
    agentId: 'RESEARCHER',
    action: 'AUDIT_WEBSITE',
    input: { url: 'https://broken-plumbing.xyz' },
    output: { error: 'ECONNREFUSED' },
    outcome: 'FAILURE',
    tags: ['researcher', 'audit'],
    metadata: { attempt: 3 }
  });
  assert(ev2.success && typeof ev2.eventId === 'number', 'Record FAILURE event');

  // Test recall
  const recallRes = await em.recall('plumbing audit failure', { limit: 5 });
  assert(recallRes.success && recallRes.events.length > 0, 'Semantic hybrid recall');
  assert(recallRes.events[0].relevanceScore > 0, 'Relevance score computed');

  // Test ExpeL pattern extraction
  const patternRes = await em.extractPatterns(10);
  assert(patternRes.success, 'ExpeL pattern extraction');

  // Test timeline
  const timelineRes = await em.getTimeline('ORACLE');
  assert(timelineRes.success && timelineRes.timeline.length > 0, 'Episodic timeline retrieval');

  // Test stats
  const statsRes = await em.getStatistics();
  assert(statsRes.success && statsRes.stats.totalEvents >= 2, 'Episodic statistics');

  // Test consolidation
  const consolidateRes = await em.consolidate(new Date(Date.now() + 1000));
  assert(consolidateRes.success, 'Episodic consolidation');

  // ==========================================
  // TEST 3: Semantic Memory
  // ==========================================
  console.log('\n--- 3. Testing SemanticMemory ---');
  const sm = new SemanticMemory();
  const smInit = await sm.initSchema();
  assert(smInit.success, 'SemanticMemory schema initialization');

  // Add facts
  const fact1 = await sm.addFact('Lead:AcmeCorp', 'operating_industry', 'SaaS', 0.95, 'crawler');
  assert(fact1.success && typeof fact1.factId === 'number', 'Add semantic fact 1');

  const fact2 = await sm.addFact('Lead:AcmeCorp', 'uses_technology', 'Stripe', 0.9, 'tech_audit');
  assert(fact2.success, 'Add semantic fact 2');

  const fact3 = await sm.addFact('Stripe', 'category', 'PaymentGateway', 0.99, 'ontology');
  assert(fact3.success, 'Add semantic fact 3');

  // Query facts pattern matching
  const queryRes = await sm.queryFacts('Lead:AcmeCorp');
  assert(queryRes.success && queryRes.facts.length >= 2, 'Query facts by subject (?s, ?p, ?o)');

  // Test multi-hop graph traversal (spreading activation)
  const relatedRes = await sm.findRelated('Lead:AcmeCorp', 2);
  assert(relatedRes.success && relatedRes.nodes.length >= 2, 'Knowledge graph 2-hop traversal');
  const foundPaymentGateway = relatedRes.nodes.some(n => n.entity.toLowerCase() === 'paymentgateway');
  assert(foundPaymentGateway, 'Found multi-hop connection (AcmeCorp -> Stripe -> PaymentGateway)');

  // Test confidence update
  const confRes = await sm.updateConfidence(fact1.factId, 0.99, 'Verified on LinkedIn');
  assert(confRes.success && confRes.newConfidence === 0.99, 'Update belief confidence');

  // Test contradiction resolution
  const factA = { subject: 'AcmeCorp', predicate: 'preferred_channel', object: 'WhatsApp', confidence: 0.9, evidence: [1, 2, 3] };
  const factB = { subject: 'AcmeCorp', predicate: 'preferred_channel', object: 'Email', confidence: 0.4, evidence: [1] };
  const resContradiction = await sm.resolveContradiction(factA, factB);
  assert(resContradiction.success && resContradiction.resolution === 'auto_resolved', 'Auto-resolve contradiction');
  assert(resContradiction.winner.object === 'WhatsApp', 'Higher confidence fact wins contradiction');

  // ==========================================
  // TEST 4: Procedural Memory
  // ==========================================
  console.log('\n--- 4. Testing ProceduralMemory ---');
  const pm = new ProceduralMemory();
  const pmInit = await pm.initSchema();
  assert(pmInit.success, 'ProceduralMemory schema initialization');

  // Index tools
  const tool1 = await pm.indexTool(
    'scrape_yelp_lead',
    'Scrapes business name, address, phone number, and reviews from Yelp pages',
    ['scraper', 'leads', 'yelp']
  );
  assert(tool1.success && tool1.keywords.length > 0, 'Index tool with TF-IDF keywords');

  const tool2 = await pm.indexTool(
    'send_whatsapp_template',
    'Sends personalized template outreach message to verified phone numbers via WhatsApp API',
    ['outreach', 'messaging', 'whatsapp']
  );
  assert(tool2.success, 'Index second tool');

  // Find tool for natural language task
  const toolMatch = await pm.findToolForTask('I need to extract phone numbers and ratings from a Yelp listing');
  assert(toolMatch.success && toolMatch.topTool && toolMatch.topTool.toolName === 'scrape_yelp_lead', 'Find tool for task via TF-IDF matching');

  // Record usage telemetry
  const usageRes = await pm.recordUsage('scrape_yelp_lead', { url: 'yelp.com/biz/123' }, { ok: true }, true, 142);
  assert(usageRes.success && usageRes.updatedStats.executionCount >= 1, 'Record tool execution telemetry');

  // Get recommendations
  const recRes = await pm.getRecommendations('Outreach messaging for qualified leads on whatsapp');
  assert(recRes.success && recRes.recommendations.length > 0, 'Get tool recommendations for context');
  assert(recRes.recommendations[0].toolName === 'send_whatsapp_template', 'Correct tool recommended for WhatsApp task');

  // Statistics
  const toolStats = await pm.getStatistics();
  assert(toolStats.success && toolStats.stats.totalTools >= 2, 'Procedural statistics');

  // ==========================================
  // TEST 5: Unified Hippocampus Facade
  // ==========================================
  console.log('\n--- 5. Testing Unified Hippocampus Facade ---');
  const hippo = new Hippocampus();
  const hippoInit = await hippo.initialize();
  assert(hippoInit.success && hippoInit.initialized, 'Unified Hippocampus initialization');

  // Remember an experience
  const remRes = await hippo.remember({
    agentId: 'SNIPER',
    action: 'SEND_COLD_PITCH',
    input: { recipient: 'john@acme.com', angle: 'pain_point_cost' },
    output: { status: 'sent', messageId: 'msg_99' },
    outcome: 'SUCCESS',
    tags: ['sniper', 'email'],
    facts: [
      { subject: 'john@acme.com', predicate: 'contact_status', object: 'PITCHED', confidence: 1.0 }
    ],
    toolUsage: { toolName: 'send_whatsapp_template', latencyMs: 85 }
  });
  assert(remRes.success && remRes.eventId && remRes.factsAdded === 1, 'Unified Hippocampus remember');

  // Recall across tiers
  const recallCtx = await hippo.recall('john@acme.com pitch email');
  assert(recallCtx.success && recallCtx.context, 'Unified Hippocampus cross-tier recall');
  assert(recallCtx.context.activeWorkingMemory.length > 0, 'Recall included Working Memory');
  assert(recallCtx.context.relevantEpisodicMemories.length > 0, 'Recall included Episodic Memory');

  // Consolidation cycle
  const consRes = await hippo.consolidate();
  assert(consRes.success && consRes.consolidation, 'Unified Hippocampus sleep consolidation cycle');

  // Overall stats
  const overallStats = await hippo.stats();
  assert(overallStats.success && overallStats.stats.workingMemory && overallStats.stats.episodicMemory, 'Overall Hippocampus stats');

  console.log('\n==============================================');
  console.log(`🏁 TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
  console.log('==============================================');

  process.exit(failed === 0 ? 0 : 1);
}

runTests().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
