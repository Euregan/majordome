import { defineConfig, scalar } from "enodia";

export default defineConfig({
  schema: "../schema.graphql",
  server: {
    path: "./src/graphql.ts",
  },
  scalars: {
    Date: scalar<Date, string>({
      encode: (value) => value.toISOString(),
      decode: (value) => new globalThis.Date(value),
    }),
  },
});
