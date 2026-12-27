import { builtinEnvironments, type Environment, type EnvironmentReturn } from "vitest/runtime";

// Vitest 5.1.2 can't read jsdom 31.3 Blob bytes for object URLs or multipart requests.
// Keep Node's matching upload APIs alongside its URL and fetch implementations.
const environment: Environment = {
  name: "jsdom",
  viteEnvironment: "client",
  async setup(
    global: typeof globalThis,
    options: Record<string, unknown>,
  ): Promise<EnvironmentReturn> {
    const { Blob, File, FormData } = Object.getOwnPropertyDescriptors(global);
    const result = await builtinEnvironments.jsdom.setup(global, options);
    Object.defineProperties(global, { Blob, File, FormData });
    return result;
  },
};

export default environment;
