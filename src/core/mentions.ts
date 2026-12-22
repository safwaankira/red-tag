import type { Step, TracedIssue } from './types';

export const MAX_SUSPECTS = 50;

export const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-[1-9][0-9]*$/;

export function normaliseKey(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const key = value.trim().toUpperCase();
  return key.length <= 100 && ISSUE_KEY.test(key) ? key : null;
}

/** True when the exact key appears. SHOP-1 does not match SHOP-12, XSHOP-1 or SHOP-1A. */
export function mentionsKey(text: string, key: string): boolean {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'iu').test(text);
}

interface AdfNode {
  type?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: Array<{ attrs?: Record<string, unknown> }>;
  content?: AdfNode[];
}

const BLOCK = /^(paragraph|heading|listItem|tableCell|tableHeader|codeBlock|blockquote|panel|hardBreak|rule|blockCard|embedCard)$/;

/** Flattens Atlassian Document Format to text, keeping link targets and smart-link URLs. */
export function adfToText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return '';
  const node = value as AdfNode;
  let out = node.text ?? '';
  for (const mark of node.marks ?? []) {
    if (typeof mark.attrs?.href === 'string') out += ` ${mark.attrs.href} `;
  }
  if (typeof node.attrs?.url === 'string') out += ` ${node.attrs.url} `;
  for (const child of node.content ?? []) out += adfToText(child);
  return node.type && BLOCK.test(node.type) ? `${out}\n` : out;
}

export interface MentionCandidate {
  id: string;
  key: string;
  parts: Array<{ where: 'title' | 'description' | 'comments'; text: string }>;
}

/**
 * Confirms text-search hits. Each suspect is explained by the closest traced key it mentions.
 * `anchors` must be the source (depth 0) followed by the tagged tickets.
 */
export function findSuspects(anchors: TracedIssue[], candidates: MentionCandidate[], exclude: ReadonlySet<string>): TracedIssue[] {
  const ordered = [...anchors].sort((a, b) => a.depth - b.depth);
  const known = new Set([...exclude, ...anchors.map((a) => a.key)]);
  const out: TracedIssue[] = [];
  for (const candidate of candidates) {
    if (known.has(candidate.key)) continue;
    for (const anchor of ordered) {
      const part = candidate.parts.find((p) => mentionsKey(p.text, anchor.key));
      if (!part) continue;
      known.add(candidate.key);
      const step: Step = { id: candidate.id, key: candidate.key, phrase: `is mentioned in the ${part.where} of` };
      out.push({ id: candidate.id, key: candidate.key, depth: anchor.depth + 1, path: [...anchor.path, step] });
      break;
    }
  }
  return out;
}
