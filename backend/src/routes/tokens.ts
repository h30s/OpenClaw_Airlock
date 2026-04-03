import { Router, type Response, type NextFunction } from "express";
import { prisma } from "../db.js";

export const tokensRouter = Router();

tokensRouter.get("/recent", async (_req, res: Response, next: NextFunction) => {
  try {
    const rows = await prisma.auditEntry.findMany({
      where: {
        eventType: { in: ["TOKEN_EXCHANGED", "TOKEN_USED", "TOKEN_CLEARED", "TOKEN_DENIED"] },
      },
      orderBy: { timestamp: "desc" },
      take: 100,
    });
    res.json(rows);
  } catch (e) {
    next(e);
  }
});
