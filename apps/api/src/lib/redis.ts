import { Redis } from "ioredis";
import { env } from "../config/env.js";

export function createRedis(): Redis {
  return new Redis(env.REDIS_URL, { maxRetriesPerRequest: null, enableReadyCheck: true });
}

let shared: Redis | null = null;
export function redis(): Redis {
  if (!shared) shared = createRedis();
  return shared;
}
