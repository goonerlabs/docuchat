import type { Response } from "express";

// The response envelope (week 2 day 4, lesson 4.1). EACH endpoint answers in this shape,
// so the frontend always finds the data and the error in the same place:
//   success: { success: true,  data: ..., meta?: { page, limit, total } }
//   error:   { success: false, error: { code, message, details? } }

export type PageMeta = { page: number; limit: number; total: number; totalPages: number };

export function sendData<T>(res: Response, data: T, status = 200, meta?: PageMeta) {
  res.status(status).json(meta ? { success: true, data, meta } : { success: true, data });
}

export function pageMeta(page: number, limit: number, total: number): PageMeta {
  return { page, limit, total, totalPages: Math.ceil(total / limit) };
}
