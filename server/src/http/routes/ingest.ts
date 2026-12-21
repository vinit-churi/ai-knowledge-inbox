import { Router } from "express";
import type { IngestService } from "../../ingestion/ingestService.js";
import { presentItem } from "../presenters.js";
import { ingestSchema, parseWith } from "../schemas.js";

export function ingestRoutes(ingest: IngestService): Router {
  const router = Router();

  /**
   * 202 Accepted: the item is stored as `pending` and processed after the response.
   * 200 OK: this exact note or URL was already saved, so the existing item is returned
   * (which makes the endpoint safe to call twice).
   */
  router.post("/ingest", (req, res) => {
    const input = parseWith(ingestSchema, req.body);
    const { item, duplicate } = ingest.submit(input, req.id);
    req.log.info({ event: "ingest_accepted", item_id: item.id, type: item.type, duplicate });

    if (!duplicate) res.status(202).location(`/items/${item.id}`);
    res.json({ item: presentItem(item), duplicate });
  });

  return router;
}
