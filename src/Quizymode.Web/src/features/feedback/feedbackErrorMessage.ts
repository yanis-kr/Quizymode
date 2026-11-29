import axios from "axios";

/** Message for a failed `POST /feedback`, from the server answer when it gives one. */
export function getFeedbackErrorMessage(error: unknown): string {
  if (axios.isAxiosError(error)) {
    if (error.response?.status === 429) {
      return (
        error.response.data?.detail ??
        "Too many submissions from this user or IP. Please wait a few minutes and try again."
      );
    }

    if (typeof error.response?.data?.detail === "string") {
      return error.response.data.detail;
    }

    if (Array.isArray(error.response?.data) && error.response.data.length > 0) {
      const firstError = error.response.data[0];
      if (typeof firstError?.errorMessage === "string") {
        return firstError.errorMessage;
      }
      if (typeof firstError?.message === "string") {
        return firstError.message;
      }
    }
  }

  return "We could not submit your feedback. Please try again.";
}
