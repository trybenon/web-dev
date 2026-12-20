import { z } from "zod";
import { defineMessage, PeerIdSchema } from "./common.js";

/** Номер запроса: по нему воркер узнает ответ на свой запрос. */
export const RequestIdSchema = z.string().min(1).max(64);

// клиент -> сервер
export const MediaTokenRequestSchema = defineMessage(
  "media:token_request",
  z.object({ requestId: RequestIdSchema }),
);

// сервер -> запросившему клиенту
export const MediaTokenSchema = defineMessage(
  "media:token",
  z.object({
    requestId: RequestIdSchema,
    serverUrl: z.string().min(1).max(512),
    token: z.string().min(1).max(8192), // JWT
    expiresAt: z.number().int().nonnegative(), // мс Unix epoch
    roomName: z.string().min(1).max(128), // выбирает сервер, не клиент
    peerId: PeerIdSchema, // identity в LiveKit
  }),
);

export type MediaToken = z.infer<typeof MediaTokenSchema>["payload"];

/** Для ошибки в ответ на message: тот же номер запроса, если он есть. */
export function replyTo(message: { payload: object }): { requestId?: string } {
  const { payload } = message;
  return "requestId" in payload && typeof payload.requestId === "string"
    ? { requestId: payload.requestId }
    : {};
}
