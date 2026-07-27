import type { FastifyReply, FastifyRequest } from "fastify";
import { ZodError } from "zod";

export class AppError extends Error {
  constructor(
    public statusCode: number,
    public code: string,
    message: string
  ) {
    super(message);
  }
}

export function errorHandler(error: Error & { statusCode?: number; code?: string }, _request: FastifyRequest, reply: FastifyReply) {
  if (error instanceof ZodError) {
    return reply.code(400).send({
      error: { code: "VALIDATION_ERROR", message: "请求参数无效", details: error.flatten() }
    });
  }

  if (error instanceof AppError) {
    return reply.code(error.statusCode).send({
      error: { code: error.code, message: error.message }
    });
  }

  const statusCode = error.statusCode && error.statusCode >= 400 ? error.statusCode : 500;
  if (statusCode >= 500) {
    _request.log.error(error);
  }
  return reply.code(statusCode).send({
    error: {
      code: statusCode === 500 ? "INTERNAL_ERROR" : (error.code ?? "REQUEST_ERROR"),
      message: statusCode === 500 ? "服务器内部错误" : error.message
    }
  });
}
