import { isAxiosError, type AxiosError } from "axios";
import { readApiError } from "@/features/studyGuide/studyGuideApiErrors";
import type { BlockedContent } from "@/types/api";

/** RFC 7807 / ASP.NET Problem Details shape from the API */
interface ProblemDetails {
  title?: string;
  detail?: string;
  status?: number;
  type?: string;
}

/**
 * The server's refusal text (ProblemDetails `detail` or first validation message) with no status prefix, else `fallback`.
 * Anything that is not a server response (network error, thrown code) gives `fallback`.
 */
export function getServerErrorMessage(error: unknown, fallback: string): string {
  return isAxiosError(error) ? readApiError(error, fallback).message : fallback;
}

/**
 * The fields a save was refused for because of blocked language (`blockedContent` of the ProblemDetails body), or an
 * empty list for any other error.
 */
export function getBlockedContent(error: unknown): BlockedContent[] {
  if (!isAxiosError<{ blockedContent?: unknown }>(error)) return [];
  const entries = error.response?.data?.blockedContent;
  return Array.isArray(entries) ? (entries as BlockedContent[]) : [];
}

/**
 * Extract a short, user-facing message from an API/axios error for debugging.
 * Use in ErrorMessage or console.
 */
export function getApiErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    const ax = error as AxiosError<ProblemDetails>;
    const data = ax.response?.data;
    const status = ax.response?.status;
    if (data?.detail) return `[${status ?? "?"}] ${data.detail}`;
    if (data?.title) return `[${status ?? "?"}] ${data.title}`;
    if (status) return `HTTP ${status}: ${error.message}`;
    return error.message;
  }
  return String(error);
}
