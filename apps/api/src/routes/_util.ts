import type { FastifyRequest } from "fastify";
import { z } from "zod";

export const idParam = z.object({ id: z.string().min(1) });
export const parse = <T extends z.ZodType>(schema: T, data: unknown): z.infer<T> => schema.parse(data ?? {});
export const uid = (req: FastifyRequest) => req.user?.id;
export const isoDate = z.string().datetime({ offset: true }).or(z.string().datetime());
export const optionalNullableString = z.string().trim().max(5000).nullable().optional();
