import { Router, type Response, type NextFunction } from "express";
import { prisma } from "../db.js";

export const auditRouter = Router();

auditRouter.get("/", async (req, res: Response, next: NextFunction) => {
  try {
    const from = typeof req.query.from === "string" ? new Date(req.query.from) : undefined;
    const to = typeof req.query.to === "string" ? new Date(req.query.to) : undefined;
    const service = typeof req.query.service === "string" ? req.query.service : undefined;
    const rows = await prisma.auditEntry.findMany({
      where: {
        ...(service ? { service } : {}),
        ...(from || to
          ? {
              timestamp: {
                ...(from ? { gte: from } : {}),
                ...(to ? { lte: to } : {}),
              },
            }
          : {}),
      },
      orderBy: { timestamp: "desc" },
      take: 500,
    });
    res.json(rows);
  } catch (e) {
    next(e);
  }
});

auditRouter.get("/export.json", async (req, res: Response, next: NextFunction) => {
  try {
    const from = typeof req.query.from === "string" ? new Date(req.query.from) : undefined;
    const to = typeof req.query.to === "string" ? new Date(req.query.to) : undefined;
    const service = typeof req.query.service === "string" ? req.query.service : undefined;
    const rows = await prisma.auditEntry.findMany({
      where: {
        ...(service ? { service } : {}),
        ...(from || to
          ? {
              timestamp: {
                ...(from ? { gte: from } : {}),
                ...(to ? { lte: to } : {}),
              },
            }
          : {}),
      },
      orderBy: { timestamp: "asc" },
      take: 10000,
    });
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="airlock-audit.json"');
    res.send(JSON.stringify(rows, null, 2));
  } catch (e) {
    next(e);
  }
});
