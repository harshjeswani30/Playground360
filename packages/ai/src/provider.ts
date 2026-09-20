import type { ActivityEvent } from '@playground/shared';

/**
 * The AI provider abstraction (§60).
 *
 * The product must not be coupled to one AI vendor. Everything downstream of
 * this file talks to the `AIProvider` interface only; `heuristic` is the
 * default implementation and needs no API key, so the supervision features work
 * (deterministically) even with zero external dependencies. An LLM-backed
 * provider implements the same interface and can be swapped in by environment.
 */

// ---------------------------------------------------------------------------
// Inputs and outputs
// ---------------------------------------------------------------------------

/** One participant's slice of activity for a window of interest. */
export interface ActivityWindow {
  /** The person whose work is being analysed. */
  subjectId: string;
  subjectName: string;
  /** The playground the activity belongs to. */
  playgroundId: string;
  /** The assignment the analysis is scoped to, if any. */
  assignmentId: string | null;
  /** Window bounds. */
  fromAt: Date;
  toAt: Date;
  /** The events in the window, oldest first. */
  events: ActivityEvent[];
  /** Total events that existed for the window (may exceed what was fetched). */
  totalEvents: number;
}

/** A teacher's natural-language instruction plus the rules derived from it. */
export interface SupervisionRule {
  id: string;
  /** The original instruction, kept verbatim so the teacher can see what they asked. */
  instruction: string;
  /**
   * Machine-readable criteria. The heuristic interpreter derives these from the
   * instruction; an LLM provider would do the same with better coverage.
   */
  criteria: RuleCriteria;
  /** Which provider interpreted it, for reproducibility. */
  interpretedBy: string;
}

/** Deterministic signals the analyzer knows how to evaluate. */
export interface RuleCriteria {
  signals: RuleSignal[];
  thresholds: { LOW: number; MEDIUM: number; HIGH: number };
}

export interface RuleSignal {
  id: string;
  kind:
    | 'file_import'        // a file was imported
    | 'bulk_import'        // an import produced many objects at once
    | 'bulk_insert'        // a large single code/text insertion
    | 'low_construction'   // little incremental editing before submitting
    | 'fast_submit'        // submitted shortly after starting
    | 'restricted_keyword' // metadata matched a restricted term
    | 'offhours_activity'; // activity far outside the assignment window
  /** Signal-specific parameters, e.g. minObjectsAdded. */
  params: Record<string, number | string | string[]>;
  /** Contribution to the total score when the signal fires (0..1). */
  weight: number;
}

/** What the analyzer found, before any alert is written. */
export interface AnalysisFinding {
  ruleId: string;
  subjectId: string;
  /** Honest, non-accusatory headline (§34). */
  title: string;
  reason: string;
  /** 0..1 — provider-reported confidence in the pattern, not guilt. */
  score: number;
  confidence: 'LOW' | 'MEDIUM' | 'HIGH';
  /** The events that triggered each signal, with human notes. */
  evidence: AnalysisEvidenceItem[];
  provider: string;
}

export interface AnalysisEvidenceItem {
  eventId: string;
  at: string;
  note: string;
  signalId: string;
}

export interface WorkSummary {
  subjectId: string;
  /** Plain prose the teacher can read as-is (§37). */
  body: string;
  /** Structured figures backing the prose. */
  stats: {
    activeMinutes: number;
    eventsAnalysed: number;
    objectCreations: number;
    codeEdits: number;
    documentsEdited: number;
    filesImported: number;
    commentsPosted: number;
    questionsAsked: number;
    runsExecuted: number;
    submissions: number;
  };
  /** Honest about thin evidence: "not enough data" beats confident nonsense. */
  sufficientEvidence: boolean;
  provider: string;
}

// ---------------------------------------------------------------------------
// The interface
// ---------------------------------------------------------------------------

export interface AIProvider {
  readonly name: string;

  /**
   * Converts a natural-language instruction into monitoring criteria (§32).
   *
   * Returns null when the instruction cannot be interpreted — the rule stays
   * disabled rather than silently monitoring the wrong thing.
   */
  interpretRule(instruction: string): Promise<RuleCriteria | null>;

  /**
   * Analyses one subject's activity against one rule (§33).
   *
   * Returns a finding when the evidence crosses the rule's thresholds, or null
   * when the activity looks consistent with the instructions.
   */
  analyze(window: ActivityWindow, rule: SupervisionRule): Promise<AnalysisFinding | null>;

  /**
   * Summarises one subject's work (§37).
   *
   * Never fabricates: the provider receives the stats and must flag thin
   * evidence rather than inventing detail.
   */
  summarize(window: ActivityWindow): Promise<WorkSummary>;
}
