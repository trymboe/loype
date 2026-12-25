import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { CoachProvidersFailed } from "./service";

/** What the chat says when the coach couldn't answer. */
const BILLING = { anthropic: "platform.claude.com/settings/billing", openai: "platform.openai.com/settings/organization/billing" } as const;
const NAME = { anthropic: "Anthropic (Claude)", openai: "OpenAI" } as const;

/** Both providers say the account has no money left, in their own words. */
export function outOfCredit(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /credit balance is too low|no credits remaining|insufficient_quota|exceeded your current quota|purchase credits|add credits/i.test(msg);
}

export function friendly(err: unknown): string {
  if (err instanceof CoachProvidersFailed) {
    const broke = err.failures.filter((f) => outOfCredit(f.error));
    if (broke.length === err.failures.length)
      return `The coach couldn't answer because both AI accounts are out of credit. Top up ${broke.map((f) => `${NAME[f.provider]} at ${BILLING[f.provider]}`).join(" or ")}, then try again.`;
    if (broke.length) return `${broke.map((f) => NAME[f.provider]).join(" and ")} is out of credit (top up at ${broke.map((f) => BILLING[f.provider]).join(", ")}), and the fallback failed too: ${friendly(err.failures.find((f) => !outOfCredit(f.error))!.error)}`;
    return friendly(err.failures.at(-1)!.error);
  }
  if (outOfCredit(err)) {
    const p = err instanceof OpenAI.APIError ? "openai" : "anthropic";
    return `The coach's ${NAME[p]} account is out of credit. Top up at ${BILLING[p]}, then try again.`;
  }
  // Claude errors only reach here when there's no OpenAI fallback (or it failed too)
  if (err instanceof Anthropic.AuthenticationError) return "The Anthropic API key was rejected. Check ANTHROPIC_API_KEY in Vercel.";
  if (err instanceof Anthropic.RateLimitError) return "The coach is rate-limited or out of API credit right now. Check your Anthropic billing, or try again in a minute.";
  if (err instanceof Anthropic.APIConnectionError) return "Couldn't reach the Anthropic API. Try again.";
  if (err instanceof Anthropic.APIError) return `The Anthropic API returned an error (${err.status ?? "unknown"}). Try again.`;
  if (err instanceof OpenAI.AuthenticationError) return "The OpenAI API key was rejected. Check OPENAI_API_KEY in Vercel.";
  if (err instanceof OpenAI.RateLimitError) return "The coach is rate-limited or out of API credit right now. Check your OpenAI billing, or try again in a minute.";
  if (err instanceof OpenAI.APIConnectionError) return "Couldn't reach the OpenAI API. Try again.";
  if (err instanceof OpenAI.APIError) return `The OpenAI API returned an error (${err.status ?? "unknown"}). Try again.`;
  return "Something went wrong while the coach was answering. Try again.";
}
