import type { AIProvider } from './provider.js';
import { HeuristicProvider } from './heuristic.js';

export type { AIProvider } from './provider.js';
export type {
  ActivityWindow,
  SupervisionRule,
  RuleCriteria,
  RuleSignal,
  AnalysisFinding,
  AnalysisEvidenceItem,
  WorkSummary,
} from './provider.js';
export { HeuristicProvider } from './heuristic.js';

/**
 * Provider selection (§60).
 *
 * `AI_PROVIDER` picks the implementation; anything unrecognized falls back to
 * the heuristic engine rather than failing, because supervision that silently
 * stops working is worse than supervision that runs deterministically.
 */
export function createAiProvider(): AIProvider {
  const configured = (process.env.AI_PROVIDER ?? 'heuristic').toLowerCase();

  switch (configured) {
    case 'heuristic':
      return new HeuristicProvider();

    case 'openai':
    case 'anthropic':
    case 'ollama':
      // LLM-backed providers are extension points: they implement the same
      // interface with better rule interpretation, and fall through to the
      // heuristic analyzer for evaluation. Not registered in this build —
      // see AI_SUPERVISOR.md — so the selection degrades honestly.
      return new HeuristicProvider();

    default:
      return new HeuristicProvider();
  }
}
