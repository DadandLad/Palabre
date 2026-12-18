/** @file What the composer sends to start a session, and its validation. Pure: no `vscode` import, so tests can load it. */
import type { SessionMode } from "./types";

/** A Send click in the composer. Which fields matter depends on `mode`. */
export interface RunRequest {
  mode: SessionMode;
  topic: string;
  /** Debate: first agent. Chat: the agent to talk to. */
  agentA?: string;
  /** Debate: second agent. */
  agentB?: string;
  /** Ask: the agents asked independently. */
  askAgents?: string[];
  turns?: number;
  /** Roles (advanced). Empty string = agent's configured role. */
  roleA?: string;
  roleB?: string;
  askRole?: string;
}

export const MIN_TURNS = 1;
export const MAX_TURNS = 20;

/** Returns a message saying what is missing, or null when the request can run. */
export function validateRunRequest(request: RunRequest): string | null {
  if (!request.topic || !request.topic.trim()) return "Write a subject first.";
  switch (request.mode) {
    case "debate":
      if (!request.agentA || !request.agentB) return "Pick two agents for the debate.";
      if (request.agentA === request.agentB) return "Pick two different agents for the debate.";
      if (
        request.turns === undefined ||
        !Number.isInteger(request.turns) ||
        request.turns < MIN_TURNS ||
        request.turns > MAX_TURNS
      ) {
        return `Turns must be a whole number from ${MIN_TURNS} to ${MAX_TURNS}.`;
      }
      return null;
    case "ask":
      if (!request.askAgents || request.askAgents.length === 0) return "Pick at least one agent to ask.";
      return null;
    case "chat":
      if (!request.agentA) return "Pick an agent to chat with.";
      return null;
    default:
      return "Unknown mode.";
  }
}
