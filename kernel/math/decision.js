import { z } from 'zod';
import { betaQuantile } from './bandit.js';
const probability = z.number().min(0).max(1);
const amount = z.number().finite().min(0).max(1e12);
const estimate = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('observations'), successes: z.number().int().min(0).max(1e7),
    failures: z.number().int().min(0).max(1e7), source: z.string().min(1).max(2000),
    priorAlpha: z.number().positive().max(1000).default(1), priorBeta: z.number().positive().max(1000).default(1) }).strict(),
  z.object({ kind: z.literal('assumption'), probability, lower: probability, upper: probability,
    rationale: z.string().min(1).max(2000) }).strict().refine(v => v.lower <= v.probability && v.probability <= v.upper,
    'Assumption must satisfy lower <= probability <= upper'),
]);
export const DecisionSchema = z.object({
  question: z.string().min(1).max(2000), unit: z.string().min(1).max(40),
  budget: amount, maxLoss: amount,
  actions: z.array(z.object({ name: z.string().min(1).max(100), cost: amount,
    benefitIfSuccess: amount, lossIfFailure: amount, estimate }).strict()).min(1).max(20),
}).strict().refine(v => new Set(v.actions.map(a => a.name)).size === v.actions.length, 'Action names must be unique');

export function assessDecision(raw) {
  const input = DecisionSchema.parse(raw);
  const rows = input.actions.map(action => {
    const e = action.estimate;
    const a = e.kind === 'observations' ? e.priorAlpha + e.successes : null;
    const b = e.kind === 'observations' ? e.priorBeta + e.failures : null;
    const p = a === null ? e.probability : a / (a + b);
    const lower = a === null ? e.lower : betaQuantile(a, b, 0.025);
    const upper = a === null ? e.upper : betaQuantile(a, b, 0.975);
    const utility = q => q * action.benefitIfSuccess - (1 - q) * action.lossIfFailure - action.cost;
    const worstCaseLoss = action.cost + action.lossIfFailure;
    const feasible = action.cost <= input.budget && worstCaseLoss <= input.maxLoss;
    return { name: action.name, probability: p, interval: [lower, upper],
      intervalMeaning: a === null ? 'user/model sensitivity range; not a credible interval' : '95% Beta posterior credible interval conditional on IID Bernoulli assumptions',
      origin: e.kind, sampleSize: a === null ? 0 : e.successes + e.failures,
      expectedUtility: utility(p), conservativeUtility: utility(lower), optimisticUtility: utility(upper),
      breakEvenProbability: action.benefitIfSuccess + action.lossIfFailure === 0 ? null :
        (action.cost + action.lossIfFailure) / (action.benefitIfSuccess + action.lossIfFailure),
      worstCaseLoss, feasible,
      probabilityEntropyBits: p === 0 || p === 1 ? 0 : -p * Math.log2(p) - (1 - p) * Math.log2(1 - p),
    };
  });
  const eligible = rows.filter(r => r.feasible && r.conservativeUtility > 0).sort((a, b) => b.conservativeUtility - a.conservativeUtility);
  const best = eligible[0];
  return { question: input.question, unit: input.unit, policy: 'maximize_positive_lower_bound_utility_v1',
    recommendation: best?.name || 'ABSTAIN', status: !best ? 'GATHER_EVIDENCE_OR_CHANGE_CONSTRAINTS' :
      best.origin === 'assumption' ? 'CONDITIONAL_ON_ASSUMPTIONS' : 'CONDITIONAL_ON_OBSERVATIONS',
    actions: rows, warnings: [
      'Mathematics is conditional on supplied data, payoffs, priors and assumptions; source strings are not verification.',
      'Correlated trials, selection bias and changing conditions can invalidate the posterior.',
      'Probability entropy is event uncertainty, not hidden LLM entropy. No action is executed by this tool.',
    ] };
}

export const CalibrationSchema = z.object({ predictions: z.array(z.object({ probability,
  actual: z.union([z.literal(0), z.literal(1)]) }).strict()).max(10000) }).strict();
export function calibration(raw) {
  const { predictions } = CalibrationSchema.parse(raw);
  if (!predictions.length) return { count: 0, brierScore: null, logLoss: null, expectedCalibrationError: null, bins: [], status: 'NO_RESOLVED_OUTCOMES' };
  const bins = Array.from({ length: 10 }, (_, i) => ({ lower: i / 10, upper: (i + 1) / 10, count: 0, sumP: 0, sumY: 0 }));
  let brier = 0, loss = 0;
  for (const { probability: p, actual } of predictions) {
    brier += (p - actual) ** 2;
    const clipped = Math.max(1e-15, Math.min(1 - 1e-15, p));
    loss -= actual * Math.log(clipped) + (1 - actual) * Math.log(1 - clipped);
    const bin = bins[Math.min(9, Math.floor(p * 10))]; bin.count++; bin.sumP += p; bin.sumY += actual;
  }
  const nonempty = bins.filter(b => b.count).map(b => ({ lower: b.lower, upper: b.upper, count: b.count,
    meanPrediction: b.sumP / b.count, observedFrequency: b.sumY / b.count }));
  return { count: predictions.length, brierScore: brier / predictions.length, logLoss: loss / predictions.length,
    expectedCalibrationError: nonempty.reduce((s, b) => s + b.count * Math.abs(b.meanPrediction - b.observedFrequency), 0) / predictions.length,
    bins: nonempty, status: predictions.length < 30 ? 'INSUFFICIENT_FOR_RELIABLE_CALIBRATION' : 'DESCRIPTIVE_ONLY',
    warning: 'Use prospective, independently resolved outcomes from comparable tasks. These scores do not calibrate a model automatically.' };
}

export const QuoteSchema = z.object({ materialGrams: amount, materialPricePerKg: amount,
  machineHours: amount, machineCostPerHour: amount, laborCost: amount,
  wasteFraction: z.number().min(0).max(1).default(0), targetGrossMargin: z.number().min(0).max(0.95),
  quantity: z.number().int().positive().max(100000), currency: z.string().min(1).max(10).default('INR') }).strict();
export function calculateQuote(raw) {
  const p = QuoteSchema.parse(raw);
  const material = p.materialGrams / 1000 * p.materialPricePerKg * (1 + p.wasteFraction);
  const unitCost = material + p.machineHours * p.machineCostPerHour + p.laborCost;
  const unitPrice = Math.ceil(unitCost / (1 - p.targetGrossMargin) * 100) / 100;
  return { currency: p.currency, unitCost, unitPrice, quantity: p.quantity,
    totalPrice: Math.round(unitPrice * p.quantity * 100) / 100,
    achievedGrossMargin: unitPrice === 0 ? null : (unitPrice - unitCost) / unitPrice,
    formula: 'unit price = unit cost / (1 - target gross margin)',
    assumptions: 'Inputs are per unit. Taxes, shipping, discounts and minimum order fees are excluded unless included in supplied costs.' };
}
