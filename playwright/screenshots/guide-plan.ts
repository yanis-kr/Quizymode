import { screenshotRoot } from "../../scripts/user-guide-capture-report.js";
import { readGuidePlan, writeGuidePlan } from "../../scripts/user-guide-plan.js";

export type PlannedStep =
  | { status: "unavailable"; reason: string }
  | {
      status: "planned";
      route: string;
      leafPath: string;
      questionIds: string[];
      question?: string;
      expectedChild?: string;
    };

export type GuidePlan = {
  coverageOrder: string;
  popularityFallback: string | null;
  steps: Record<string, PlannedStep>;
};

export function writeSharedGuidePlan(plan: GuidePlan) {
  writeGuidePlan(screenshotRoot(), plan);
}

export function readSharedGuidePlan(): GuidePlan {
  return readGuidePlan(screenshotRoot()) as GuidePlan;
}
