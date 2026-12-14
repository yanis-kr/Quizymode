import { Link } from "react-router-dom";
import { useStarterQuiz } from "../hooks/useStarterQuiz";
import { starterReadiness } from "../starterQuizSlots";

/** The highlighted first card of the Admin Dashboard: readiness of the five starter questions (#1083). */
export function StarterQuizCard() {
  const { data, isError } = useStarterQuiz();
  const readiness = data ? starterReadiness(data) : null;

  return (
    <Link
      to="/admin/starter-quiz"
      className="mb-6 block rounded-lg border-2 border-indigo-500 bg-surface p-6 shadow hover:shadow-lg transition-shadow"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-gray-900">Starter Quiz</h2>
        {readiness ? (
          <span
            className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
              readiness.attention === 0 ? "bg-green-100 text-green-800" : "bg-amber-100 text-amber-900"
            }`}
          >
            {readiness.label}
          </span>
        ) : (
          <span className="text-xs text-gray-500">{isError ? "Readiness unavailable" : "Checking readiness..."}</span>
        )}
      </div>
      <p className="mt-2 text-sm text-gray-500">The five questions a first-time visitor plays on /start</p>
    </Link>
  );
}
