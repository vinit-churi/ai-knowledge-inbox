import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { QueryResponse, Source } from "../api/types";
import { AnswerView } from "./AnswerView";

const source: Source = {
  marker: 1,
  cited: true,
  item_id: "item-1",
  chunk_id: 10,
  title: "Cat facts",
  source_type: "note",
  source_url: null,
  snippet: "Cats sleep 16 hours a day.",
  score: 0.8123,
  saved_at: "2026-12-01T10:00:00.000Z",
};

const baseResponse: QueryResponse = {
  status: "answered",
  answer: null,
  message: null,
  warnings: [],
  sources: [],
  meta: {
    request_id: "req_1",
    retrieval_mode: "hybrid",
    chat_model: "chat-model",
    embedding_model: "embed-model",
    latency_ms: 420,
  },
};

describe("AnswerView", () => {
  it("renders an answered response with a citation button and the cited source", () => {
    render(
      <AnswerView
        response={{ ...baseResponse, answer: "Cats sleep a lot [1].", sources: [source], warnings: ["uncited"] }}
      />,
    );

    expect(screen.getByRole("heading", { name: "Answer" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Go to source 1" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Sources cited" })).toBeInTheDocument();
    expect(screen.getByText("Cats sleep 16 hours a day.")).toBeInTheDocument();
    expect(screen.getByText("This answer cites no saved source — treat it as unverified.")).toBeInTheDocument();
    expect(screen.getByText(/score 0\.81/)).toBeInTheDocument();
  });

  it("renders no_answer as a neutral message with the closest matches and no answer text", () => {
    render(
      <AnswerView
        response={{
          ...baseResponse,
          status: "no_answer",
          message: "Nothing in your inbox answers that.",
          sources: [{ ...source, cited: false }],
        }}
      />,
    );

    expect(screen.getByRole("heading", { name: "No answer found" })).toBeInTheDocument();
    expect(screen.getByText("Nothing in your inbox answers that.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Closest matches in your inbox" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Answer" })).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("renders sources_only with its own heading and all passages", () => {
    render(
      <AnswerView
        response={{
          ...baseResponse,
          status: "sources_only",
          message: "The AI model is unavailable; here are the relevant passages.",
          sources: [{ ...source, cited: false }],
        }}
      />,
    );

    expect(screen.getByRole("heading", { name: "Sources only" })).toBeInTheDocument();
    expect(screen.getByText("The AI model is unavailable; here are the relevant passages.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Relevant passages" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "No answer found" })).not.toBeInTheDocument();
  });
});
