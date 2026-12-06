import { ApiError } from "../sync/auth.js";

// Two different reasons a screen that needs the server cannot use it:
//   "offline": the browser says it has no connection (navigator.onLine false): the "Connect to the internet to ..." sentences.
//   "unreachable": the browser is online but the request got no answer (a network error or a timeout).
// A 4xx or 5xx answer is neither: the server did answer, so each screen keeps its own message for it.

// True when a request failed without any answer from the server (fetch threw; no ApiError was made).
export function gotNoAnswer(error) {
  return !(error instanceof ApiError);
}

// online: useOnline(). noAnswer: the last request failed with no answer.
export function reachProblem(online, noAnswer = false) {
  if (!online) return "offline";
  return noAnswer ? "unreachable" : "";
}
