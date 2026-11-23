import { readEnv } from "./env.ts";
import { createLiveServer } from "./live/server.ts";
import { createRuntime } from "./main.ts";

/** Entry point of the realtime service (live quizzes): same image as the API. */
const runtime = createRuntime(readEnv());
const live = createLiveServer(runtime, { corsOrigin: runtime.env.DEV_APP_ORIGIN });
live.http.listen(runtime.env.PORT, "0.0.0.0", () =>
  runtime.logger.info({ port: runtime.env.PORT }, "realtime listening"),
);

async function shutdown(signal: string) {
  runtime.logger.info({ signal }, "realtime stopping");
  await live.close();
  await runtime.close();
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
