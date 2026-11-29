import { apiClient } from "./client";
import type {
  CreateCollectionReportRequest,
  CreateFeedbackSubmissionRequest,
  FeedbackSubmissionResponse,
} from "@/types/api";

export const feedbackApi = {
  create: async (
    data: CreateFeedbackSubmissionRequest
  ): Promise<FeedbackSubmissionResponse> => {
    const response = await apiClient.post<FeedbackSubmissionResponse>("/feedback", data);
    return response.data;
  },
  reportCollection: async (data: CreateCollectionReportRequest): Promise<void> => {
    await apiClient.post("/feedback", data);
  },
};
