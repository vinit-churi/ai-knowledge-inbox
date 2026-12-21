import { Router } from "express";
import type { AnswerService } from "../../generation/answerService.js";
import { presentAnswer } from "../presenters.js";
import { parseWith, querySchema } from "../schemas.js";

export function queryRoutes(answers: AnswerService, defaultTopK: number): Router {
  const router = Router();

  /**
   * Always 200 when the question was processed: "nothing relevant" (no_answer) and "the model
   * was down but here are the passages" (sources_only) are outcomes, not errors. Errors are
   * reserved for a bad request (4xx) or retrieval itself failing (502).
   */
  router.post("/query", async (req, res) => {
    const { question, top_k: topK } = parseWith(querySchema, req.body);
    // The question text is not logged, only its length.
    req.log.info({ event: "query_received", question_chars: question.length, top_k: topK ?? defaultTopK });

    const result = await answers.answer(question, topK ?? defaultTopK, req.log);
    req.log.info({ event: "query_completed", status: result.status, sources: result.sources.length, duration_ms: result.latencyMs });
    res.json(presentAnswer(result, req.id));
  });

  return router;
}
