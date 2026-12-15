export const DAILY_QUIZ_QUERY_KEY = ["daily-quiz"] as const;
/** #1111: the signed-in quiz streak (GET /daily-questions/streak); invalidated after any completion is saved. */
export const DAILY_STREAK_QUERY_KEY = ["daily-questions", "streak"] as const;
