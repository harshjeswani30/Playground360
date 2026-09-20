'use server';

import {
  AppError,
  createAiRuleSchema,
  createId,
  resolveAiAlertSchema,
  aiSummarySchema,
  type ActivityEvent,
} from '@playground/shared';
import { requirePlaygroundAccess, supabase } from '@playground/db';
import { createAiProvider, type ActivityWindow } from '@playground/ai';
import { requireUserId } from '@/lib/auth';
import { emitActivity, notify } from '@/lib/activity';
import { enforceRateLimit } from '@/lib/rate-limit';
import { runAction, type ActionResult } from '@/lib/api';

/**
 * AI supervision actions (§32–§37).
 *
 * The AI layer is an *assistant*: it interprets rules, watches activity and
 * surfaces patterns with evidence — a human (host/admin) decides what they
 * mean (§35). Every path here reflects that split:
 *
 *   • `createRule` interprets the teacher's instruction; an uninterpretable
 *     rule stays disabled with its error recorded, never silently active.
 *   • `analyzeAssignment` runs the provider over a subject's activity window
 *     and writes an alert — phrased as an observation, never a verdict.
 *   • `resolveAlert` records the *teacher's* judgement, which is the only
 *     outcome field an alert ever gets.
 */

const MAX_EVENTS_PER_ANALYSIS = Number(process.env.AI_MAX_EVENTS_PER_ANALYSIS ?? 400);

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

export async function createAiRuleAction(
  input: unknown,
): Promise<ActionResult<{ ruleId: string; interpreted: boolean }>> {
  return runAction(async () => {
    const userId = await requireUserId();
    await enforceRateLimit('ai', userId);

    const parsed = createAiRuleSchema.parse(input);
    const { access } = await requirePlaygroundAccess(userId, parsed.playgroundId);

    if (!access.capabilities.has('ai:configure')) {
      throw AppError.forbidden('Only the host can configure AI supervision.');
    }

    const provider = createAiProvider();
    const criteria = await provider.interpretRule(parsed.instruction);

    const ruleId = createId('aiRule');

    await supabase.from('ai_rules').insert({
      id: ruleId,
      playgroundId: parsed.playgroundId,
      assignmentId: parsed.assignmentId ?? null,
      instruction: parsed.instruction,
      criteria: (criteria ?? { signals: [], thresholds: { LOW: 0.3, MEDIUM: 0.5, HIGH: 0.7 } }) as never,
      interpretedBy: criteria ? provider.name : null,
      interpretedAt: new Date().toISOString(),
      interpretationError: criteria
        ? null
        : 'The instruction could not be turned into monitoring criteria. Rephrase what to watch for — e.g. mention importing, pasting, or building from scratch.',
      enabled: Boolean(criteria) && parsed.enabled,
      createdById: userId,
    });

    await emitActivity({
      type: 'AI_RULE_CREATED',
      organizationId: access.organizationId,
      workspaceId: access.workspaceId,
      playgroundId: parsed.playgroundId,
      actor: await actorOf(userId),
      target: { type: 'ai_rule', id: ruleId, label: null },
      metadata: { interpreted: Boolean(criteria) },
    }).catch(() => undefined);

    return { ruleId, interpreted: Boolean(criteria) };
  });
}

export async function updateAiRuleAction(
  ruleId: string,
  patch: { enabled?: boolean; instruction?: string },
): Promise<ActionResult<null>> {
  return runAction(async () => {
    const userId = await requireUserId();

    const { data: rule } = await supabase
      .from('ai_rules')
      .select('id, playgroundId, instruction')
      .eq('id', ruleId)
      .is('deletedAt', null)
      .maybeSingle();
    if (!rule) throw AppError.notFound('That rule could not be found.');

    const { access } = await requirePlaygroundAccess(userId, rule.playgroundId);
    if (!access.capabilities.has('ai:configure')) {
      throw AppError.forbidden('Only the host can configure AI supervision.');
    }

    if (patch.instruction && patch.instruction !== rule.instruction) {
      const provider = createAiProvider();
      const criteria = await provider.interpretRule(patch.instruction);

      await supabase
        .from('ai_rules')
        .update({
          instruction: patch.instruction,
          criteria: (criteria ?? { signals: [], thresholds: { LOW: 0.3, MEDIUM: 0.5, HIGH: 0.7 } }) as never,
          interpretedBy: criteria ? provider.name : null,
          interpretedAt: new Date().toISOString(),
          interpretationError: criteria
            ? null
            : 'The rephrased instruction could not be interpreted. The rule stays as it was until it can be.',
          enabled: criteria ? (patch.enabled ?? true) : false,
        })
        .eq('id', ruleId);
    } else if (patch.enabled !== undefined) {
      await supabase.from('ai_rules').update({ enabled: patch.enabled }).eq('id', ruleId);
    }

    await emitActivity({
      type: 'AI_RULE_UPDATED',
      organizationId: access.organizationId,
      workspaceId: access.workspaceId,
      playgroundId: rule.playgroundId,
      actor: await actorOf(userId),
      target: { type: 'ai_rule', id: ruleId, label: null },
    }).catch(() => undefined);

    return null;
  });
}

// ---------------------------------------------------------------------------
// Analysis
// ---------------------------------------------------------------------------

/**
 * Runs the supervisor over one subject's activity for an assignment.
 *
 * Triggered on submission (and manually from the alert review UI). Findings
 * below the alert threshold produce nothing — noise destroys trust in the
 * system faster than misses do.
 */
export async function analyzeAssignmentAction(
  playgroundId: string,
  subjectId: string,
  assignmentId: string,
): Promise<ActionResult<{ alertsCreated: number }>> {
  return runAction(async () => {
    const userId = await requireUserId();
    await enforceRateLimit('ai', userId);

    const { access } = await requirePlaygroundAccess(userId, playgroundId);
    if (!access.capabilities.has('ai:alert:read') && !access.capabilities.has('ai:configure')) {
      throw AppError.forbidden('You cannot run AI analysis here.');
    }

    const [pgRes, asgRes, rulesRes, subjectRes] = await Promise.all([
      supabase
        .from('playgrounds')
        .select('organizationId, workspaceId, aiSupervisionEnabled')
        .eq('id', playgroundId)
        .maybeSingle(),
      supabase
        .from('assignments')
        .select('id, title, aiMonitoringEnabled')
        .eq('id', assignmentId)
        .eq('playgroundId', playgroundId)
        .is('deletedAt', null)
        .maybeSingle(),
      supabase
        .from('ai_rules')
        .select('id, instruction, criteria, interpretedBy')
        .eq('playgroundId', playgroundId)
        .eq('enabled', true)
        .is('deletedAt', null),
      supabase.from('users').select('id, name').eq('id', subjectId).maybeSingle(),
    ]);

    const playground = pgRes.data;
    const assignment = asgRes.data;
    const rules = rulesRes.data ?? [];
    const subject = subjectRes.data;

    if (!playground || !assignment || !subject) throw AppError.notFound();
    if (!playground.aiSupervisionEnabled || !assignment.aiMonitoringEnabled) {
      return { alertsCreated: 0 };
    }
    if (rules.length === 0) return { alertsCreated: 0 };

    const window = await buildActivityWindow({
      subjectId,
      subjectName: subject.name,
      playgroundId,
      assignmentId,
    });

    const provider = createAiProvider();
    let alertsCreated = 0;

    for (const ruleRow of rules) {
      const rule = {
        id: ruleRow.id,
        instruction: ruleRow.instruction,
        criteria: ruleRow.criteria as never,
        interpretedBy: ruleRow.interpretedBy ?? 'heuristic',
      };

      const finding = await provider.analyze(window, rule);
      if (!finding) continue;

      // Threshold gating per the rule's own settings (§36).
      const thresholdRank = { ALL: 0, MEDIUM_AND_ABOVE: 1, HIGH_ONLY: 2 } as const;
      const { data: thresholdRow } = await supabase
        .from('assignments')
        .select('aiAlertThreshold')
        .eq('id', assignmentId)
        .maybeSingle();
      const assignmentThreshold =
        thresholdRank[thresholdRow?.aiAlertThreshold as keyof typeof thresholdRank] ?? 1;

      const confidenceRank = { LOW: 0, MEDIUM: 1, HIGH: 2 }[finding.confidence];
      if (confidenceRank < assignmentThreshold) continue;

      const alertId = createId('aiAlert');

      await supabase.from('ai_alerts').insert({
        id: alertId,
        playgroundId,
        ruleId: rule.id,
        assignmentId,
        subjectId,
        title: finding.title,
        reason: finding.reason,
        confidence: finding.confidence,
        score: finding.score,
        status: 'OPEN',
        provider: finding.provider,
        model: null,
        evidence: finding.evidence as never,
      });

      // Mark the backing events so the evidence view can highlight them (§34).
      await supabase
        .from('activity_events')
        .update({ aiFlagged: true, aiProcessedAt: new Date().toISOString() })
        .in('id', finding.evidence.map((item) => item.eventId));

      await emitActivity({
        type: 'AI_ALERT_CREATED',
        organizationId: playground.organizationId,
        workspaceId: playground.workspaceId,
        playgroundId,
        actor: null,
        target: { type: 'user', id: subjectId, label: subject.name },
        metadata: { alertId, confidence: finding.confidence, ruleId: rule.id },
      }).catch(() => undefined);

      await notify({
        userIds: await hostIdsOf(playgroundId),
        kind: 'ai_alert',
        title: 'Possible assignment violation detected',
        body: `${subject.name} — ${assignment.title}. Review the evidence before deciding.`,
        href: `/p/${playgroundId}/admin?alert=${alertId}`,
        severity: 'warning',
        playgroundId,
        metadata: { alertId },
      });

      alertsCreated += 1;
    }

    return { alertsCreated };
  });
}

// ---------------------------------------------------------------------------
// Alerts
// ---------------------------------------------------------------------------

export async function resolveAiAlertAction(
  alertId: string,
  input: unknown,
): Promise<ActionResult<null>> {
  return runAction(async () => {
    const userId = await requireUserId();

    const parsed = resolveAiAlertSchema.parse(input);

    const { data: alert } = await supabase
      .from('ai_alerts')
      .select('id, playgroundId, subjectId, status')
      .eq('id', alertId)
      .maybeSingle();
    if (!alert) throw AppError.notFound('That alert could not be found.');

    const { access } = await requirePlaygroundAccess(userId, alert.playgroundId);
    if (!access.capabilities.has('ai:alert:resolve')) {
      throw AppError.forbidden('Only a host can resolve AI alerts.');
    }

    await supabase
      .from('ai_alerts')
      .update({
        status: 'RESOLVED',
        outcome: parsed.outcome,
        resolutionNote: parsed.note ?? null,
        resolvedById: userId,
        resolvedAt: new Date().toISOString(),
      })
      .eq('id', alertId);

    await emitActivity({
      type: 'AI_ALERT_RESOLVED',
      organizationId: access.organizationId,
      workspaceId: access.workspaceId,
      playgroundId: alert.playgroundId,
      actor: await actorOf(userId),
      target: { type: 'user', id: alert.subjectId, label: null },
      metadata: { alertId, outcome: parsed.outcome },
    }).catch(() => undefined);

    return null;
  });
}

// ---------------------------------------------------------------------------
// Summaries (§37)
// ---------------------------------------------------------------------------

export async function summarizeWorkAction(input: unknown): Promise<ActionResult<{
  body: string;
  sufficientEvidence: boolean;
  stats: Record<string, number>;
}>> {
  return runAction(async () => {
    const userId = await requireUserId();
    await enforceRateLimit('ai', userId);

    const parsed = aiSummarySchema.parse(input);
    const { access } = await requirePlaygroundAccess(userId, parsed.playgroundId);

    if (!access.capabilities.has('ai:summary:request')) {
      throw AppError.forbidden('Only hosts can request AI summaries.');
    }

    const { data: subject } = await supabase
      .from('users')
      .select('id, name')
      .eq('id', parsed.userId)
      .maybeSingle();
    if (!subject) throw AppError.notFound('That member could not be found.');

    const window = await buildActivityWindow({
      subjectId: subject.id,
      subjectName: subject.name,
      playgroundId: parsed.playgroundId,
      assignmentId: parsed.assignmentId ?? null,
      since: parsed.since ? new Date(parsed.since) : undefined,
    });

    const provider = createAiProvider();
    const summary = await provider.summarize(window);

    await supabase.from('ai_summaries').insert({
      id: createId('aiSummary'),
      playgroundId: parsed.playgroundId,
      assignmentId: parsed.assignmentId ?? null,
      subjectId: subject.id,
      requestedById: userId,
      fromAt: window.fromAt.toISOString(),
      toAt: window.toAt.toISOString(),
      body: summary.body,
      stats: summary.stats as never,
      eventCount: window.events.length,
      provider: summary.provider,
    });

    await emitActivity({
      type: 'AI_SUMMARY_GENERATED',
      organizationId: access.organizationId,
      workspaceId: access.workspaceId,
      playgroundId: parsed.playgroundId,
      actor: await actorOf(userId),
      target: { type: 'user', id: subject.id, label: subject.name },
    }).catch(() => undefined);

    return {
      body: summary.body,
      sufficientEvidence: summary.sufficientEvidence,
      stats: summary.stats as unknown as Record<string, number>,
    };
  });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function buildActivityWindow(options: {
  subjectId: string;
  subjectName: string;
  playgroundId: string;
  assignmentId: string | null;
  since?: Date;
}): Promise<ActivityWindow> {
  const toAt = new Date();
  const fromAt = options.since ?? new Date(toAt.getTime() - 24 * 60 * 60 * 1000);

  const { data: rows } = await supabase
    .from('activity_events')
    .select(
      'id, type, category, severity, source, actorId, targetType, targetId, targetLabel, metadata, occurredAt',
    )
    .eq('playgroundId', options.playgroundId)
    .eq('actorId', options.subjectId)
    .gte('occurredAt', fromAt.toISOString())
    .lte('occurredAt', toAt.toISOString())
    .order('occurredAt', { ascending: true })
    .limit(MAX_EVENTS_PER_ANALYSIS);

  const { count: totalEvents } = await supabase
    .from('activity_events')
    .select('id', { count: 'exact', head: true })
    .eq('playgroundId', options.playgroundId)
    .eq('actorId', options.subjectId)
    .gte('occurredAt', fromAt.toISOString())
    .lte('occurredAt', toAt.toISOString());

  const events: ActivityEvent[] = (rows ?? []).map((row) => ({
    id: row.id,
    type: row.type as ActivityEvent['type'],
    category: row.category as ActivityEvent['category'],
    severity: row.severity as ActivityEvent['severity'],
    source: row.source as ActivityEvent['source'],
    organizationId: '',
    workspaceId: '',
    playgroundId: options.playgroundId,
    actor: { id: options.subjectId, name: options.subjectName },
    target: row.targetType
      ? { type: row.targetType as never, id: row.targetId, label: row.targetLabel }
      : null,
    metadata: (row.metadata ?? {}) as Record<string, unknown>,
    occurredAt: new Date(row.occurredAt as string).toISOString(),
  }));

  return {
    subjectId: options.subjectId,
    subjectName: options.subjectName,
    playgroundId: options.playgroundId,
    assignmentId: options.assignmentId,
    fromAt,
    toAt,
    events,
    totalEvents: totalEvents ?? 0,
  };
}

async function hostIdsOf(playgroundId: string): Promise<string[]> {
  const { data: members } = await supabase
    .from('playground_members')
    .select('userId')
    .eq('playgroundId', playgroundId)
    .in('role', ['HOST', 'CO_HOST'])
    .is('suspendedAt', null);
  return (members ?? []).map((member) => member.userId as string);
}

async function actorOf(userId: string) {
  const { data: user } = await supabase
    .from('users')
    .select('id, name, avatar_url, color')
    .eq('id', userId)
    .maybeSingle();
  return user
    ? {
        id: user.id as string,
        name: user.name as string,
        avatarUrl: (user.avatar_url as string | null) ?? null,
        color: user.color as string,
      }
    : { id: userId, name: 'Someone', avatarUrl: null, color: null };
}

export type { ActivityEvent };
