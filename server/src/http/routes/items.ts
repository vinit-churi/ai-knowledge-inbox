import { Router } from "express";
import type { ItemsService } from "../../items/itemsService.js";
import { presentItem } from "../presenters.js";
import { decodeCursor, encodeCursor, listQuerySchema, parseWith } from "../schemas.js";

export function itemsRoutes(items: ItemsService): Router {
  const router = Router();

  router.get("/items", (req, res) => {
    const { limit, cursor } = parseWith(listQuerySchema, req.query);
    const page = items.list(limit, cursor ? decodeCursor(cursor) : undefined);
    res.json({ items: page.items.map(presentItem), next_cursor: page.next ? encodeCursor(page.next) : null });
  });

  /** The status resource a client can poll after a 202 from POST /ingest. */
  router.get("/items/:id", (req, res) => {
    res.json({ item: presentItem(items.get(req.params.id)) });
  });

  router.delete("/items/:id", (req, res) => {
    items.delete(req.params.id);
    req.log.info({ event: "item_deleted", item_id: req.params.id });
    res.status(204).end();
  });

  return router;
}
